"""PersoAI — AI service (FastAPI): /qa calls the rag/ core with the prod config.

The app runs a single variant: config/prod.yaml (hybrid + re-rank). A/B comparison runs separately via experiments/run_ab.py
on the same rag/ core. Set PERSOAI_CONFIG to point to a different config file when needed.

Run: python -m uvicorn main:app --port 5000 --loop loop:new_event_loop   (why the --loop: see loop.py)
"""

from __future__ import annotations

import base64
import asyncio
import binascii
import hashlib
import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from llm import TASK_MODELS, BudgetExceeded, BudgetTracker, LLMJSONError, LLMRefusal, provider_for
import time

from rag import PROD_CONFIG, ROOT, RagPipeline, load_config, qa_llm
from rag.bm25 import BM25Index
from rag.corpus import corpus_hash
from rag.dense import VectorIndex
from rag.pipeline import Retrieval
from rag.rerank import rerank
from rag.text import content_tokens
from access import refusal, shared_key
from base_corpus import base_documents
from rag.pages import PageStore
from study import quiz as quiz_gen
from study import docscan, doctext, evidence, ocr, smalltalk, teach
from study.course import clean_course_name, provider_for_course
from study.focus import FocusFinder, PageTexts, add_focus, find_page
from study.jsoncall import complete_json
from study.followup import MAX_TURNS, merge_usage, standalone_question
from study.beyond import FAILED as BEYOND_FAILED, explain_beyond
from study.glossary import english_terms, is_database_course, terms_in, unnamed_terms
from study.language import SEARCH_FAILED, english_answer, has_foreign_document, has_vietnamese, in_language
from study.requery import english_question, lacks_accents, vietnamese_question
from study.spelling import one_spelling
from study.support import check_answer, needs_reading
from rag.ingest import MAX_FILE_BYTES, ChunkStore, IngestError, IngestService, NoTextError, UnsupportedFormat, build_rows, extract, load_bge_counter, tokenizer_counter

logging.basicConfig(level=logging.INFO)


def load_env_file(path: Path) -> None:
    """Read ai-service/.env (KEY=VALUE) into os.environ; variables already set and empty values are left unchanged."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip().strip("'\"")
        if value:
            os.environ.setdefault(key.strip(), value)


load_env_file(Path(__file__).resolve().parent / ".env")
CONFIG_PATH = Path(os.environ.get("PERSOAI_CONFIG", PROD_CONFIG))
UPLOADS_PATH = Path(os.environ.get("PERSOAI_UPLOADS", ROOT / "data" / "corpus" / "uploads.jsonl"))
PAGES = PageStore(Path(os.environ.get("PERSOAI_UPLOAD_FILES", ROOT / "data" / "uploads" / "files")), ROOT / "data" / "raw")
PAGE_TEXTS = PageTexts()
OCR_QUOTA = docscan.Quota()
KEY_FILE = ROOT / "data" / "ai-service.key"
# Best re-rank score the search in English needs. Higher than the threshold of the first search (0.01, chosen for Vietnamese
# questions): English questions score higher on English slides, and below 0.1 "cursor", "OOP inheritance" and "MongoDB" got through (0.02–0.09).
ENGLISH_MIN_SCORE = 0.1
ENCODE_STEP = 4  # passages encoded at a time while a document is added; other requests are answered between two steps
state: Dict[str, Any] = {}


class AppRagPipeline(RagPipeline):
    """The app's pipeline: the base corpus (cfg.corpus, the slides in data/raw/) is shared by every student of its course.

    The chunks of the base corpus were built with owner u-tung (the experiments ask as that owner). In the app every
    account sees them in the built-in course, next to its own uploads; uploads stay visible only to their owner (RAG-01).
    The experiments (experiments/run_ab.py) use RagPipeline directly, so this policy does not change RQ1, and rag/*.py
    (locked by sha256 in experiments/locked-config.json) is left untouched. Same steps as RagPipeline.retrieve,
    only the candidate filter differs.

    Vectors are kept per passage, so a new document only encodes its own passages. RagPipeline encodes the whole store again
    after every change, which held the only torch thread for seconds and left every other student waiting.
    """

    def __init__(self, cfg):
        self.vectors: Dict[str, Any] = {}  # sha256 of a passage's text → its vector
        super().__init__(cfg)
        self.shared_ids = {c.id for c in self.chunks}  # loaded from cfg.corpus before any upload is merged in

    @staticmethod
    def _key(text: str) -> str:
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    def _build_indexes(self) -> None:
        saved = None
        if self.encoder is not None:
            saved = self.cfg.path("data/corpus/.cache") / f"{self.cfg.dense.model.replace('/', '__')}_{corpus_hash(self.chunks)}.npy"  # as in RagPipeline
        if not self.vectors or saved is None or saved.exists():
            super()._build_indexes()  # startup, or a store seen before: same file cache as the experiments, so the base corpus has the same vectors
        else:
            import numpy as np

            self.corpus_hash = corpus_hash(self.chunks)
            self.bm25 = BM25Index(self.chunks)
            keys = [self._key(c.text) for c in self.chunks]
            missing = {k: c.text for k, c in zip(keys, self.chunks) if k not in self.vectors}
            if missing:
                self.vectors.update(zip(missing, self.encoder.encode(list(missing.values()))))
            self.index = VectorIndex(np.stack([self.vectors[k] for k in keys]))
            saved.parent.mkdir(parents=True, exist_ok=True)
            np.save(saved, self.index.vectors)  # the next start reads it instead of encoding
        if self.index is not None:
            self.vectors = {self._key(c.text): v for c, v in zip(self.chunks, self.index.vectors)}  # passages no longer stored are dropped

    async def encode_ahead(self, texts: List[str]) -> Dict[str, Any]:
        """Vectors of new passages, a few at a time on the main thread (torch), so other requests are answered in between."""
        out: Dict[str, Any] = {}
        todo = {k: t for k, t in ((self._key(t), t) for t in texts) if k not in self.vectors}
        if self.encoder is None:
            return out
        items = list(todo.items())
        for s in range(0, len(items), ENCODE_STEP):
            part = items[s : s + ENCODE_STEP]
            out.update(zip((k for k, _ in part), self.encoder.encode([t for _, t in part])))
            await asyncio.sleep(0.02)  # long enough for a waiting request to be read and answered
        return out

    def retrieve(self, question: str, owner: str, course: str) -> Retrieval:
        t0 = time.perf_counter()
        q = content_tokens(question)
        ids = [i for i, c in enumerate(self.chunks) if c.course == course and c.kind != "own_work" and (c.owner == owner or c.id in self.shared_ids)]  # the student's own work is never evidence, so it takes no place in the Top-5
        candidates = self._first_stage(question, q, ids) if ids else []
        t1 = time.perf_counter()
        if self.cfg.rerank.enabled and candidates:
            scores = rerank(self.cfg.rerank.method, q, [self.chunks[i] for i, _ in candidates], [s for _, s in candidates], question=question, bge=self.bge)
            ranked = sorted(zip((i for i, _ in candidates), scores), key=lambda x: (-x[1], self.chunks[x[0]].id))
        else:
            ranked = list(candidates)
        t2 = time.perf_counter()
        return Retrieval(q, candidates, ranked, ranked[: self.cfg.answer.top_k], {"first_stage": (t1 - t0) * 1000, "rerank": (t2 - t1) * 1000})


class AppIngestService(IngestService):
    """Adds a document without holding up the other requests; same passages and same store as IngestService."""

    def __init__(self, pipeline, store, counter):
        self.turn = asyncio.Lock()  # one document at a time: the store file is read and written as a whole
        super().__init__(pipeline, store, counter)

    async def add(self, owner: str, course: str, filename: str, data: bytes, kind: str = "course") -> Dict[str, Any]:
        async with self.turn:
            # On the main thread: neither PyMuPDF nor the tokenizer shared with the encoder may run in two threads at once.
            segments, warnings = extract(filename, data)
            await asyncio.sleep(0.02)
            rows = build_rows(filename, owner, course, kind, segments, self.counter)
            texts = [" ".join(x for x in (r["before"], r["quote"], r["after"]) if x) for r in rows]  # as rag/corpus.py joins them
            ready = await self.pipeline.encode_ahead(texts)
            self.store.replace_document(owner, course, Path(filename).name, rows)
            self.pipeline.vectors.update(ready)
            self.refresh()
        return {"doc": Path(filename).name, "chunks": len(rows), "warnings": warnings}


# Seconds to wait for Claude, tried twice at most. The library waits 10 minutes, three times, which left a student looking at a
# spinner; a question is normally answered in 2–6 s, and writing or reading a whole page of questions takes the longest.
CLAUDE_TIMEOUT = {"qa": 30, "json": 40, "feedback": 40, "quiz": 120}


def _providers(tracker: BudgetTracker) -> Dict[str, Any]:
    """One provider per task; "json" is the model of "qa" with more time, for plans and reports (/llm/json)."""
    import anthropic

    client = lambda name: anthropic.Anthropic(timeout=CLAUDE_TIMEOUT[name], max_retries=1)
    return {**{t: provider_for(t, tracker, client=client(t)) for t in TASK_MODELS}, "json": provider_for("qa", tracker, client=client("json"))}


@asynccontextmanager
async def lifespan(_: FastAPI):
    if sys.platform == "win32" and not isinstance(asyncio.get_running_loop(), asyncio.SelectorEventLoop):
        logging.getLogger("main").warning("Start uvicorn with --loop loop:new_event_loop, otherwise a dropped connection can close the port (see loop.py)")
    # Load the model and encode the corpus once at startup; on error, stop outright instead of silently running a different config.
    rag = AppRagPipeline(load_config(CONFIG_PATH))
    state["rag"] = rag
    counter = tokenizer_counter(rag.encoder.tokenizer) if rag.encoder else load_bge_counter()
    state["ingest"] = AppIngestService(rag, ChunkStore(UPLOADS_PATH), counter)  # merge the base corpus + uploaded documents
    state["focus"] = FocusFinder(rag.encoder.encode) if rag.encoder else None
    # Claude (L1). Without ANTHROPIC_API_KEY the app still runs and /qa falls back to extractive answers.
    state["llm_cache"] = {}
    if os.environ.get("ANTHROPIC_API_KEY") and os.environ.get("PERSOAI_LLM", "on") != "off":
        tracker = BudgetTracker()  # one tracker for every task so the cost cap is shared
        state["llm"] = _providers(tracker)
    else:
        state["llm"] = None
        logging.getLogger("main").warning("ANTHROPIC_API_KEY is not set: /qa uses extractive answers, /llm/json is disabled")
    yield
    state.clear()


app = FastAPI(title="PersoAI ai-service", version="3.0.0", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class ChatTurn(BaseModel):
    question: str = Field(..., max_length=500)
    answer: str = Field(..., max_length=4000)


class AskRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=500)
    owner: str = "u-tung"
    course: str = "csdl"
    course_name: str = Field("", max_length=120)  # shown to the LLM for courses other than the built-in one
    task_id: Optional[str] = None
    task_context: str = Field("không có", max_length=300)
    learning_style: Literal["read", "examples", "practice", "mixed"] = "mixed"
    explain_language: Literal["vi", "en", "mixed"] = "vi"
    # CHAT-09: follow-up on the same Top-5 as the answer to `question`. Needs the LLM (no extractive version).
    # "beyond": general knowledge from outside the documents (study/beyond.py), on request and without sources.
    mode: Literal["answer", "expand", "example", "beyond"] = "answer"
    searched_as: str = Field("", max_length=500)  # follow-up: `searchedAs` of that answer, so the same passages are found again
    lang: Literal["vi", "en"] = "vi"  # the app's VI | EN switch: language of everything the model writes
    # Last turns of the same conversation, oldest first; used only to resolve a follow-up question (mode "answer").
    history: List[ChatTurn] = Field(default_factory=list, max_length=MAX_TURNS)


@app.get("/health")
def health() -> Dict:
    rag = state["rag"]
    return {
        "status": "ok",
        "service": "ai-service",
        "config": rag.cfg.name,
        "chunks": len(rag.chunks),
        "dense": rag.encoder.device if rag.encoder else None,
        "llm": bool(state.get("llm")),
    }


# async def: runs on the main uvicorn thread. Calling BGE-M3 from a worker thread (FastAPI's threadpool when using def)
# makes torch 2.14 on Python 3.15 segfault; each question only occupies the thread for ~20–90 ms, which is acceptable.
@app.post("/qa")
async def qa(req: AskRequest) -> Dict:
    rag = state["rag"]
    llm = state.get("llm")
    if req.mode != "answer" and not llm:
        raise HTTPException(status_code=503, detail="Giải thích thêm cần trợ lý AI, hiện chưa bật.")
    req = req.model_copy(update={"question": one_spelling(req.question)})  # "khoá" and "khóa" must find the same passages
    original, rewrite = req.question, None
    if llm and req.mode == "answer" and req.history:  # before retrieval, which only sees the question text
        question, rewrite = await asyncio.to_thread(standalone_question, llm["qa"], original, [t.model_dump() for t in req.history])
        req = req.model_copy(update={"question": one_spelling(question)})
    if not llm:
        out = rag.answer(req.question, req.owner, req.course)
    else:
        prep = qa_llm.prepare(rag, req.question, req.owner, req.course)  # torch: main thread
        if req.lang == "en":
            req = req.model_copy(update={"explain_language": "en"})
        course_provider = provider_for_course(llm["qa"], req.course, req.course_name)
        # A student who asked for explanations in English gets them in the Vietnamese app too; fixed messages follow the app.
        written_in = "en" if req.explain_language == "en" else "vi"
        provider = in_language(course_provider, written_in)
        # One cache per prompt wording: the course name is not part of the adapter's cache key.
        caches = state["llm_cache"]
        if sum(len(c) for c in caches.values()) > 500:  # bound the in-memory cache
            caches.clear()
        key = "" if course_provider is llm["qa"] else clean_course_name(req.course_name)
        cache = caches.setdefault(key if written_in == "vi" else f"en:{key}", {})
        # The blocking Claude call (seconds) runs in a worker thread so the event loop keeps serving; it uses no torch.
        greeting = smalltalk.canned_reply(original) if req.lang == "en" and req.mode == "answer" else None
        if greeting:
            # "Hi" is not a course question: in EN mode the model tended to answer it from whatever passages came up.
            out = {**qa_llm._base(rag, prep, greeting, False, []), "chat": True, "llm": {"called": False}}
        elif req.mode != "answer":
            asked = req.question
            if req.searched_as:
                english = qa_llm.prepare(rag, req.searched_as, req.owner, req.course)  # torch: main thread
                if _strong(english):
                    prep, asked = english, _with_english(req.question, req.searched_as)
            if req.mode == "beyond":
                out = await _outside_the_documents(rag, prep, req, in_language(llm["qa"], written_in), llm.get("quiz"))
            else:
                out = await asyncio.to_thread(_followup, rag, prep, asked, req, provider, cache)
        else:
            out = await asyncio.to_thread(answer_or_explain, rag, prep, req, provider, cache)
            # In EN mode an English question over English documents needs no Vietnamese rewrite: translating it would not help.
            searchable = req.lang == "vi" or has_vietnamese(c.quote for c in _readable_chunks(req.owner, req.course))
            if out["refusal"] and searchable and lacks_accents(req.question) and not smalltalk.canned_reply(req.question):
                out, req = await _search_in_vietnamese(rag, req, provider, cache, out)
            if _worth_english(out, req, greeting=bool(smalltalk.canned_reply(req.question))):
                out = await _search_in_english(rag, req, provider, cache, out)
    if out["sources"] and state.get("focus"):  # torch + PyMuPDF: main thread
        try:
            add_focus(out, req.question, state["focus"], lambda doc: _page_texts(req.owner, req.course, doc))
        except Exception:  # only a reading aid: the answer and its sources stay valid without it
            logging.getLogger("main").exception("add_focus")
    if rewrite:
        merge_usage(out.get("llm"), rewrite)
    failed = _ai_failure(out)
    if failed:
        out["aiFailed"] = failed
        out["answer"] = qa_llm.BUDGET_TEXT if failed == "budget" else BEYOND_FAILED if req.mode == "beyond" else SEARCH_FAILED
    elif req.mode == "answer" and out["refusal"]:  # a refusal is cold for "Chào bạn": answer conversation as conversation
        out = await asyncio.to_thread(_chat_instead_of_refusal, out, original, req, llm)
    if req.question != original:
        out["standaloneQuestion"] = req.question
    out["taskId"] = req.task_id
    return english_answer(out) if req.lang == "en" else out


def _followup(rag, prep, asked: str, req: AskRequest, provider, cache) -> Dict:
    """"Giải thích kỹ hơn" / "Cho ví dụ". A failed call is reported as a failure of the AI, not as an error of the server."""
    try:
        return qa_llm.respond_followup(rag, prep, asked, req.mode, provider, cache, explain_language=req.explain_language)
    except Exception as e:
        logging.getLogger("main").warning("%s failed: %s", req.mode, type(e).__name__)
        return {**qa_llm._base(rag, prep, qa_llm.REFUSAL, True, []), "mode": req.mode, "llm": {"called": True, "searchFailed": "error"}}


async def _outside_the_documents(rag, prep, req: AskRequest, provider, reviewer) -> Dict:
    """An explanation the documents do not back: no sources, `beyond` makes the app show its warning.
    The reviewer is the quiz task's provider: it thinks before answering, which finds more mistakes than the Q&A one."""
    result, usage = await asyncio.to_thread(explain_beyond, provider, req.question, req.course_name, [e.text for e in prep.evidence], reviewer)
    out = {**qa_llm._base(rag, prep, result["answer"], not result["answer"], []), "llm": {"called": False}}
    _note_failure(out, usage)
    if usage.model:
        out["llm"]["called"] = True
    if result["related"]:
        out.update(beyond=True, check=result["check"])
    return out


async def _search_in_vietnamese(rag, req: AskRequest, provider, cache, refused: Dict) -> tuple[Dict, AskRequest]:
    """One more search with the question in accented Vietnamese (study/requery.py); a second refusal keeps the first one."""
    question, usage = await asyncio.to_thread(vietnamese_question, provider, req.question, req.course_name)
    question = one_spelling(question)
    if question != req.question:
        again = req.model_copy(update={"question": question})
        prep = qa_llm.prepare(rag, question, req.owner, req.course)  # torch: main thread
        out = await asyncio.to_thread(answer_or_explain, rag, prep, again, provider, cache)
        _add_spent(out, refused, usage)
        return out, (req if out["refusal"] else again)
    _note_failure(refused, usage)
    return refused, req


def _note_failure(refused: Dict, usage) -> None:
    """The question was not rewritten: count the call, and remember when it failed (the documents were not fully searched)."""
    merge_usage(refused.get("llm"), usage)
    if usage.failed and isinstance(refused.get("llm"), dict):
        refused["llm"]["searchFailed"] = usage.failed


def _ai_failure(out: Dict) -> str:
    """Why a refusal says nothing about the documents: "budget" or "error"; "" for an answer or a real refusal."""
    llm = out.get("llm") or {}
    if not out["refusal"]:
        return ""
    return "budget" if llm.get("budgetExceeded") else llm.get("searchFailed") or ""


def _strong(prep) -> bool:
    """Enough evidence for a search in English (see ENGLISH_MIN_SCORE)."""
    return bool(prep.retrieval.final) and prep.retrieval.final[0][1] >= ENGLISH_MIN_SCORE


def _with_english(question: str, english: str) -> str:
    """The question as asked plus its translation: the passages only have the English term, which has to be recognised in them."""
    return f"{question} (tiếng Anh: {english})"


def _worth_english(out: Dict, req: AskRequest, greeting: bool) -> bool:
    """A refusal for lack of evidence in a course with documents that are not in Vietnamese."""
    llm = out.get("llm") or {}
    if not out["refusal"] or greeting or llm.get("budgetExceeded") or llm.get("modelRefusal"):
        return False
    return has_foreign_document(_readable_chunks(req.owner, req.course))


async def _search_in_english(rag, req: AskRequest, provider, cache, refused: Dict) -> Dict:
    """One more search with the question in English; the answer is still written for the question as the student asked it.

    Stricter evidence threshold than the first search, same post-check. Not part of the RQ1/RQ2 measurements.
    """
    terms = terms_in(req.question) if is_database_course(req.course, req.course_name) else []
    question, usage = await asyncio.to_thread(english_question, provider, req.question, req.course_name, terms)
    if question != req.question:
        prep = qa_llm.prepare(rag, question, req.owner, req.course)  # torch: main thread
        if _strong(prep) and not (terms and unnamed_terms(req.question, (e.text for e in prep.evidence))):
            again = req.model_copy(update={"question": _with_english(req.question, question)})
            out = await asyncio.to_thread(answer_or_explain, rag, prep, again, provider, cache)
            if not out["refusal"]:
                out["searchedAs"] = question
            _add_spent(out, refused, usage)
            return out
    _note_failure(refused, usage)
    return refused


def _add_spent(out: Dict, refused: Dict, usage) -> None:
    """The answer's usage also covers the refused attempt before it and the call that rewrote the question."""
    spent = refused.get("llm") or {}
    for key in ("tokensIn", "tokensOut", "costUsd"):
        if spent.get(key) and isinstance(out.get("llm"), dict):
            out["llm"][key] = (out["llm"].get(key) or 0) + spent[key]
    merge_usage(out.get("llm"), usage)


def _chat_instead_of_refusal(out: Dict, original: str, req: AskRequest, llm) -> Dict:
    """Small talk (greeting, thanks, questions about the assistant) gets a friendly reply, not 'insufficient evidence'.

    Course questions without evidence keep the refusal. Not part of the RQ2 measurements (qa_llm.respond is untouched).
    """
    name = clean_course_name(req.course_name)
    reply = smalltalk.canned_reply(original, name)
    if reply:
        return smalltalk.as_chat_answer(out, reply)
    if not llm:
        return out
    reply, kind, usage = smalltalk.chat_reply(in_language(provider_for_course(llm["qa"], req.course, req.course_name), req.lang), original, [t.model_dump() for t in req.history], name)
    return smalltalk.as_chat_answer(out, reply, usage, general=kind == "general") if reply else out


def answer_or_explain(rag, prep, req: AskRequest, provider, cache) -> Dict:
    """The answer, read once more against its passages when it is of a kind that tends to be wrong (study/support.py)."""
    out = _answer(rag, prep, req, provider, cache)
    reviewer = (state.get("llm") or {}).get("quiz")
    if reviewer is None or not needs_reading(req.question, out):
        return out
    result, fixed, usage = check_answer(reviewer, req.question, out, [(e.tag, e.text) for e in prep.evidence], cache)
    if result == "ask":
        return smalltalk.as_chat_answer(out, fixed["answer"], usage)
    if result == "refuse" or (result == "unknown" and out.get("extended")):  # free text nobody could check is not shown with sources
        fixed = {**qa_llm._base(rag, prep, qa_llm.REFUSAL, True, []), "llm": dict(out.get("llm") or {})}
    merge_usage(fixed.get("llm"), usage)
    return fixed


def _answer(rag, prep, req: AskRequest, provider, cache) -> Dict:
    """The short structured answer (same as RQ2). If the post-check rejected it twice, try once more as a short free text.

    Two attempts and still refused mostly means the 3-point format did not fit the evidence (5/32 answerable questions in RQ2).
    The free-text version has the same grounding rule (only [S] tags of the retrieved evidence) and may itself refuse.
    This step is not part of the RQ2 measurements, which call qa_llm.respond directly.
    """
    out = qa_llm.respond(rag, prep, req.question, provider, cache, task_context=req.task_context, learning_style=req.learning_style, explain_language=req.explain_language)
    first = out.get("llm") or {}
    if not out["refusal"] or (first.get("attempts") or 0) < 2:
        return out
    try:
        longer = qa_llm.respond_followup(rag, prep, req.question, "expand", provider, cache, explain_language=req.explain_language)
    except Exception as e:
        logging.getLogger("main").warning("free-text answer failed: %s", type(e).__name__)
        return out
    second = longer.get("llm") or {}
    usage = {**first, **{k: (first.get(k) or 0) + (second.get(k) or 0) for k in ("tokensIn", "tokensOut", "costUsd", "attempts")}}
    if longer["refusal"]:
        return {**out, "llm": usage}
    longer.pop("mode", None)
    return {**longer, "extended": True, "llm": usage}


# Generic JSON call to Claude for the other features (quiz, feedback). Like /ingest, only NestJS may call it (never the browser).
class LlmJsonRequest(BaseModel):
    task: Literal["qa", "quiz", "feedback"]
    system: str = Field(..., min_length=1, max_length=4000)
    user: str = Field(..., min_length=1, max_length=20000)
    max_tokens: int = Field(1500, ge=1, le=4000)
    lang: Literal["vi", "en"] = "vi"


@app.post("/llm/json")
async def llm_json(req: LlmJsonRequest) -> Dict:
    llm = state.get("llm")
    if not llm:
        raise HTTPException(503, {"code": "llm_disabled", "message": "Chưa cấu hình ANTHROPIC_API_KEY."})
    try:
        data, usage = await asyncio.to_thread(complete_json, in_language(llm.get("json", llm["qa"]) if req.task == "qa" else llm[req.task], req.lang), req.system, req.user, req.max_tokens)
    except BudgetExceeded:
        raise HTTPException(429, {"code": "budget_exceeded", "message": "Tạm hết hạn mức LLM."})
    except LLMRefusal:
        raise HTTPException(422, {"code": "model_refusal", "message": "Mô hình từ chối trả lời."})
    except LLMJSONError:
        raise HTTPException(502, {"code": "invalid_json", "message": "Mô hình không trả về JSON hợp lệ."})
    except Exception as e:
        raise HTTPException(502, {"code": "llm_error", "message": f"Lỗi gọi LLM: {type(e).__name__}"})
    return {"data": data, **usage.public()}


# Document ingestion (K6). `owner` is taken by NestJS from the login session and passed along; ai-service must not be exposed to the browser.
# Files are sent as base64 in JSON (no python-multipart needed). The endpoints are async def because rebuilding the index involves
# vector encoding with torch, which must run on the main thread (see the note at /qa).
class IngestRequest(BaseModel):
    owner: str = Field(..., min_length=1, max_length=64)
    course: str = Field("csdl", min_length=1, max_length=32)
    filename: str = Field(..., min_length=1, max_length=255)
    content_b64: str = Field(..., max_length=MAX_FILE_BYTES * 4 // 3 + 16)
    kind: Literal["course", "own_work"] = "course"


@app.post("/ingest")
async def ingest(req: IngestRequest) -> Dict:
    try:
        data = base64.b64decode(req.content_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"code": "invalid_base64", "message": "content_b64 không phải base64 hợp lệ"})
    try:
        read = 0
        llm = state.get("llm")
        if llm and req.filename.lower().endswith(".pdf") and len(data) <= MAX_FILE_BYTES:
            scans = docscan.scanned_pages(data)
            if scans:
                data, read = await _read_scans(llm["quiz"], data, scans, req.owner)
        result = await state["ingest"].add(req.owner, req.course, req.filename, data, req.kind)
        PAGES.save(req.owner, req.course, result["doc"], data)  # keep the PDF (with the copied text) so its pages can be shown as slides
        path = PAGES.find(req.owner, req.course, result["doc"], in_base_corpus=False) if req.filename.lower().endswith(".pdf") else None
        return {**result, "ocrPages": read, **({"pages": PAGES.count(path)} if path else {})}
    except UnsupportedFormat as e:
        raise HTTPException(415, {"code": "unsupported_format", "message": str(e)})
    except NoTextError as e:
        raise HTTPException(422, {"code": "no_text", "message": str(e)})
    except IngestError as e:
        raise HTTPException(422, {"code": "invalid_document", "message": str(e)})


async def _read_scans(provider, data: bytes, scans: List[int], owner: str):
    """Copy the text of scanned pages with the model and put it into the PDF."""
    try:
        out, read, _ = await docscan.add_text_layer(provider, data, scans, owner, OCR_QUOTA)
    except IngestError:
        raise
    except BudgetExceeded:
        raise HTTPException(429, {"code": "budget_exceeded", "message": "Tạm hết hạn mức LLM nên chưa đọc được trang quét."})
    except LLMRefusal:
        raise HTTPException(422, {"code": "model_refusal", "message": "Mô hình từ chối đọc trang quét của file này."})
    except Exception as e:
        logging.getLogger("main").warning("document ocr: %s: %s", type(e).__name__, e)
        raise HTTPException(502, {"code": "llm_error", "message": "Chưa đọc được trang quét bằng AI. Hãy thử lại sau."})
    return out, read


class PageTextRequest(BaseModel):
    owner: str
    course: str = "csdl"
    doc: str
    kind: str = "course"
    page: int = Field(..., ge=1)
    content: str = Field("", max_length=8000)


@app.get("/doc/text")
async def doc_text(owner: str, doc: str, course: str = "csdl") -> Dict:
    """The text the model copied from the scanned pages of an uploaded PDF, for the student to check."""
    data = _pdf_path(owner, course, doc).read_bytes()
    return {"pages": [{"page": n, "content": text} for n, text in docscan.copied_pages(data)]}


@app.put("/doc/text")
async def save_doc_text(req: PageTextRequest) -> Dict:
    """Replace the text of one scanned page, then index the document again (torch: main thread)."""
    data = _pdf_path(req.owner, req.course, req.doc).read_bytes()
    try:
        data = docscan.replace_page_text(data, req.page, req.content)
        result = await state["ingest"].add(req.owner, req.course, req.doc, data, req.kind)
    except IngestError as e:
        raise HTTPException(422, {"code": "invalid_document", "message": str(e)})
    PAGES.save(req.owner, req.course, req.doc, data)
    return {"doc": req.doc, "chunks": result["chunks"]}


@app.delete("/ingest")
async def ingest_delete(owner: str, doc: str, course: str = "csdl") -> Dict:
    PAGES.remove(owner, course, doc)
    async with state["ingest"].turn:
        return state["ingest"].delete(owner, course, doc)


@app.get("/ingest")
async def ingest_list(owner: str, course: str = "csdl") -> Dict:
    return {"documents": state["ingest"].documents(owner, course)}


# Built-in documents: what the base corpus holds, so the backend can sync the `document` rows shared by every account.
@app.get("/corpus/base")
async def corpus_base() -> Dict:
    return base_documents(state["ingest"].base, PAGES.raw_dir, PAGES.count)


# Study Corner: page images of a document the student owns or of the shared base corpus (NestJS passes `owner` from the session).
def _find_pdf(owner: str, course: str, doc: str) -> Optional[Path]:
    base = any(c.course == course and c.doc == doc for c in state["ingest"].base)
    return PAGES.find(owner, course, doc, in_base_corpus=base)


def _page_texts(owner: str, course: str, doc: str) -> List[str]:
    try:
        return PAGE_TEXTS.get(_find_pdf(owner, course, doc))
    except Exception:  # damaged or missing file: fall back to the chunk text
        return []


def _pdf_path(owner: str, course: str, doc: str):
    path = _find_pdf(owner, course, doc)
    if path is None:
        raise HTTPException(404, {"code": "no_pages", "message": "Chưa có bản gốc PDF của tài liệu này để hiển thị slide"})
    return path


@app.get("/doc/info")
async def doc_info(owner: str, doc: str, course: str = "csdl") -> Dict:
    return {"doc": doc, "pages": PAGES.count(_pdf_path(owner, course, doc))}


@app.get("/doc/page")
async def doc_page(owner: str, doc: str, page: int, course: str = "csdl", width: int = 1100) -> Response:
    try:
        png = PAGES.render(_pdf_path(owner, course, doc), page, width)
    except IndexError:
        raise HTTPException(404, {"code": "no_such_page", "message": f"Tài liệu không có trang {page}"})
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


# Quiz from documents (20/12). Same rule as /ingest: `owner` comes from NestJS, and only chunks this owner may read are used.
class OutlineRequest(BaseModel):
    lang: Literal["vi", "en"] = "vi"
    owner: str = Field(..., min_length=1, max_length=64)
    course: str = Field(..., min_length=1, max_length=32)
    course_name: str = Field("", max_length=120)
    doc: str = Field(..., min_length=1, max_length=255)
    known_topics: List[str] = Field(default_factory=list, max_length=100)


class QuizTarget(BaseModel):
    topic: str = Field(..., min_length=1, max_length=120)
    chunks: List[str] = Field(..., min_length=1, max_length=2000)


class QuizRequest(BaseModel):
    lang: Literal["vi", "en"] = "vi"
    owner: str = Field(..., min_length=1, max_length=64)
    course: str = Field(..., min_length=1, max_length=32)
    course_name: str = Field("", max_length=120)
    targets: List[QuizTarget] = Field(..., min_length=1, max_length=40)
    n: int = Field(5, ge=1, le=quiz_gen.MAX_QUESTIONS)
    avoid: List[str] = Field(default_factory=list, max_length=100)
    skill: Optional[Literal["remember", "understand", "apply", "analyze"]] = None


class DocTextRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    content_b64: str = Field(..., max_length=MAX_FILE_BYTES * 4 // 3 + 16)


@app.post("/study/text")
async def study_text(req: DocTextRequest) -> Dict:
    """Lines of an uploaded question bank (PDF/DOCX/TXT) for the parser in NestJS. No LLM, nothing is stored."""
    try:
        data = base64.b64decode(req.content_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"code": "no_result", "message": "Nội dung file không hợp lệ."})
    try:
        lines, warnings = await asyncio.to_thread(doctext.lines_of, req.filename, data)
    except (UnsupportedFormat, IngestError) as e:  # NoTextError is an IngestError
        raise HTTPException(422, {"code": "no_result", "message": str(e)})
    return {"lines": lines, "warnings": warnings}


class OcrFile(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    content_b64: str = Field(..., max_length=MAX_FILE_BYTES * 4 // 3 + 16)


class OcrRequest(BaseModel):
    files: List[OcrFile] = Field(..., min_length=1, max_length=ocr.MAX_IMAGES)


@app.post("/study/ocr")
async def study_ocr(req: OcrRequest) -> Dict:
    """Photos (JPG/PNG/WebP) or a scanned PDF of a question bank → lines for the parser in NestJS. Only pages without text go to the model."""
    llm = state.get("llm")
    if not llm:
        raise HTTPException(503, {"code": "llm_disabled", "message": "Chưa cấu hình ANTHROPIC_API_KEY."})
    try:
        lines, warnings, usage = await asyncio.to_thread(_ocr_files, llm["quiz"], req.files)
    except (UnsupportedFormat, IngestError) as e:
        raise HTTPException(422, {"code": "no_result", "message": str(e)})
    except BudgetExceeded:
        raise HTTPException(429, {"code": "budget_exceeded", "message": "Tạm hết hạn mức LLM."})
    except LLMRefusal:
        raise HTTPException(422, {"code": "model_refusal", "message": "Mô hình từ chối đọc ảnh này."})
    except Exception as e:
        logging.getLogger("main").warning("ocr: %s: %s", type(e).__name__, e)
        raise HTTPException(502, {"code": "llm_error", "message": f"Lỗi gọi LLM: {type(e).__name__}"})
    return {"lines": lines, "warnings": warnings, "llm": usage.public()}


def _ocr_files(provider, files: List[OcrFile]):
    """Typed pages keep their own text; photos and scanned pages are copied by the model. Order of the files is kept."""
    parts: List[Any] = []  # ("lines", [...]) or ("image", (media_type, b64))
    warnings: List[str] = []
    for f in files:
        try:
            data = base64.b64decode(f.content_b64, validate=True)
        except (binascii.Error, ValueError):
            raise IngestError(f"{f.filename}: nội dung file không hợp lệ")
        if len(data) > MAX_FILE_BYTES:
            raise IngestError(f"{f.filename}: file lớn hơn {MAX_FILE_BYTES // (1024 * 1024)} MB")
        try:
            if data[:5] == b"%PDF-":
                texts, scans = ocr.pdf_parts(data)
                pages = sorted([(n, "lines", ls) for n, ls in texts] + [(n, "image", im) for n, im in scans], key=lambda x: x[0])
                parts += [(kind, v) for _, kind, v in pages]
                if scans:
                    warnings.append(f"{f.filename}: {len(scans)} trang quét được đọc bằng AI")
            else:
                parts.append(("image", ocr.image_of(data)))
        except IngestError as e:
            raise IngestError(f"{f.filename}: {e}")
    images = [v for kind, v in parts if kind == "image"]
    if len(images) > ocr.MAX_IMAGES:
        raise IngestError(f"tối đa {ocr.MAX_IMAGES} ảnh hoặc trang quét mỗi lần")
    copied, usage = ocr.transcribe(provider, images)
    lines: List[str] = []
    if images and any(k == "lines" for k, _ in parts):
        # typed pages and copied pages are joined in order: the copy is one block placed where the first image was
        placed = False
        for kind, v in parts:
            if kind == "lines":
                lines += [t for t in (doctext._tidy(x) for x in v) if t]
            elif not placed:
                lines += copied
                placed = True
    else:
        lines = copied if images else [t for kind, v in parts for t in (doctext._tidy(x) for x in v) if t]
    return lines, warnings, usage


def _readable_chunks(owner: str, course: str) -> List[Any]:
    rag = state["rag"]
    return [c for c in rag.chunks if c.course == course and (c.owner == owner or c.id in rag.shared_ids)]


async def _study_call(fn, *args):
    """Run a blocking quiz call in a worker thread and turn its errors into the same codes as /llm/json."""
    try:
        return await asyncio.to_thread(fn, *args)
    except quiz_gen.QuizError as e:
        raise HTTPException(422, {"code": "no_result", "message": str(e)})
    except BudgetExceeded:
        raise HTTPException(429, {"code": "budget_exceeded", "message": "Tạm hết hạn mức LLM."})
    except LLMRefusal:
        raise HTTPException(422, {"code": "model_refusal", "message": "Mô hình từ chối xử lý tài liệu này."})
    except Exception as e:
        logging.getLogger("main").warning("study: %s: %s", type(e).__name__, e)
        raise HTTPException(502, {"code": "llm_error", "message": f"Lỗi gọi LLM: {type(e).__name__}"})


def _quiz_llm():
    llm = state.get("llm")
    if not llm:
        raise HTTPException(503, {"code": "llm_disabled", "message": "Chưa cấu hình ANTHROPIC_API_KEY."})
    return llm["quiz"]


@app.post("/study/outline")
async def study_outline(req: OutlineRequest) -> Dict:
    provider = in_language(_quiz_llm(), req.lang)
    chunks = [c for c in _readable_chunks(req.owner, req.course) if c.doc == req.doc]
    if not chunks:
        raise HTTPException(404, {"code": "no_chunks", "message": "Tài liệu chưa có nội dung đã lập chỉ mục."})
    topics, usage = await _study_call(quiz_gen.outline, provider, req.course_name, req.doc, chunks, req.known_topics)
    return {"topics": topics, "llm": usage.public()}


@app.post("/study/quiz")
async def study_quiz(req: QuizRequest) -> Dict:
    provider = in_language(_quiz_llm(), req.lang)
    by_id = {c.id: c for c in _readable_chunks(req.owner, req.course)}
    targets = [quiz_gen.Target(t.topic, [by_id[i] for i in t.chunks if i in by_id]) for t in req.targets]
    if not any(t.chunks for t in targets):
        raise HTTPException(404, {"code": "no_chunks", "message": "Không tìm thấy nội dung tài liệu cho chủ đề đã chọn."})
    items, dropped, usage = await _study_call(quiz_gen.generate, provider, req.course_name, targets, req.n, req.avoid, None, req.skill)
    for it in items:  # PyMuPDF: main thread
        src = it["source"]
        src["page"] = find_page(src["quote"], src["pages"], _page_texts(req.owner, req.course, src["doc"]))
    return {"items": items, "dropped": dropped, "llm": usage.public()}


class EvidenceRequest(BaseModel):
    lang: Literal["vi", "en"] = "vi"
    owner: str
    course: str
    course_name: str = Field("", max_length=120)
    stem: str = Field(..., min_length=1, max_length=2000)
    options: List[str] = Field(..., min_length=2, max_length=5)
    key: int = Field(..., ge=0, le=4)
    chunk: str = Field("", max_length=200)


@app.post("/study/evidence")
async def study_evidence(req: EvidenceRequest) -> Dict:
    """The passage of the student's course documents that proves (or contradicts) a question's answer. Only NestJS calls it."""
    if req.key >= len(req.options):
        raise HTTPException(422, {"code": "no_result", "message": "Đáp án không hợp lệ."})
    provider = in_language(_quiz_llm(), req.lang)
    rag = state["rag"]
    # torch: main thread (see /qa). The answer is part of the query: many stems ("Đặc điểm của …:") say little on their own.
    ranked = rag.retrieve(f"{req.stem} {req.options[req.key]}"[:500], req.owner, req.course).ranked
    chunks = [rag.chunks[i] for i, _ in ranked if rag.chunks[i].kind != "own_work"]
    # The passage the question was filed under when it was uploaded is read first.
    placed = [c for c in _readable_chunks(req.owner, req.course) if c.id == req.chunk and c.kind != "own_work"] if req.chunk else []
    chunks = placed + [c for c in chunks if c.id != req.chunk]
    out, usage = await _study_call(evidence.find, provider, req.course_name, req.stem, req.options, req.key, chunks)
    src = out.get("source")
    if src:  # PyMuPDF: main thread
        src["page"] = find_page(src["quote"], src["pages"], _page_texts(req.owner, req.course, src["doc"]))
    return {**out, "llm": usage.public()}


class TeachRequest(BaseModel):
    lang: Literal["vi", "en"] = "vi"
    owner: str = Field(..., min_length=1, max_length=64)
    course: str = Field(..., min_length=1, max_length=32)
    course_name: str = Field("", max_length=120)
    topic: str = Field(..., min_length=1, max_length=120)
    chunks: List[str] = Field(..., min_length=1, max_length=2000)  # the passages of that topic
    essay: str = Field(..., min_length=teach.MIN_CHARS, max_length=teach.MAX_CHARS)


@app.post("/study/teach")
async def study_teach(req: TeachRequest) -> Dict:
    """Checks a student's own explanation of a topic against the passages of that topic. Only NestJS calls it."""
    llm = state.get("llm")
    if not llm:
        raise HTTPException(503, {"code": "llm_disabled", "message": "Chưa cấu hình ANTHROPIC_API_KEY."})
    wanted = set(req.chunks)
    chunks = [c for c in _readable_chunks(req.owner, req.course) if c.id in wanted and c.kind != "own_work"]
    if not chunks:
        raise HTTPException(404, {"code": "no_chunks", "message": "Không tìm thấy nội dung tài liệu cho chủ đề đã chọn."})
    rag = state["rag"]
    ranked = rag.retrieve(req.essay, req.owner, req.course).ranked  # torch: main thread (see /qa)
    provider = in_language(llm["feedback"], req.lang)
    out, usage = await _study_call(teach.check, provider, req.course_name, req.topic, req.essay, teach.pick([rag.chunks[i].id for i, _ in ranked], chunks))
    for item in (*out["correct"], *out["wrong"], *out["missing"]):  # PyMuPDF: main thread
        src = item["source"]
        src["page"] = find_page(src["quote"], src["pages"], _page_texts(req.owner, req.course, src["doc"]))
    return {**out, "llm": usage.public()}


PLACE_MAX = 40  # texts per request: each one is a retrieval (hybrid + cross-encoder re-rank) on the main thread
PLACE_MIN = 0.03  # re-rank probability below which a passage is not "where the text is taught" (dev set: in the documents >= 0.062, outside <= 0.0012)


# Placing questions runs in the background and every torch call holds the only thread, so it steps aside between texts.
_BACKGROUND = {"/study/place", "/study/topic", "/health"}
_waiting = 0  # requests a student is waiting for


@app.middleware("http")
async def count_waiting(request, call_next):
    global _waiting
    refused = refusal(request.url.path, request.headers, shared_key(KEY_FILE))
    if refused:
        return JSONResponse({"detail": {"code": "forbidden", "message": refused[1]}}, status_code=refused[0])
    if request.url.path in _BACKGROUND:
        return await call_next(request)
    _waiting += 1
    try:
        return await call_next(request)
    finally:
        _waiting -= 1


async def _let_others_first() -> None:
    await asyncio.sleep(0.3)  # long enough for a new request, with its file, to be read and counted
    while _waiting:
        await asyncio.sleep(0.2)


class PlaceItem(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)
    doc: Optional[str] = Field(None, max_length=255)  # only passages of this document


class PlaceRequest(BaseModel):
    owner: str = Field(..., min_length=1, max_length=64)
    course: str = Field(..., min_length=1, max_length=32)
    items: List[PlaceItem] = Field(..., min_length=1, max_length=PLACE_MAX)
    top: int = Field(1, ge=1, le=3)


def _passages_for(rag, req: PlaceRequest, it: PlaceItem, query: str, least: float) -> List[Dict]:
    hits: List[Dict] = []
    for i, score in rag.retrieve(query, req.owner, req.course).ranked:
        c = rag.chunks[i]
        if it.doc and c.doc != it.doc:
            continue
        if score < least or len(hits) >= req.top:
            break  # ranked best first
        hits.append({"chunk": c.id, "doc": c.doc, "pages": c.page, "score": round(float(score), 4)})
    return hits


@app.post("/study/place")
async def study_place(req: PlaceRequest) -> Dict:
    """Where in the student's course documents each text is taught: the best passages above PLACE_MIN, best first (empty = nowhere
    clear enough, nothing is guessed). Same retrieval as /qa, no LLM. Only NestJS calls it."""
    rag = state["rag"]
    places: List[List[Dict]] = []
    for it in req.items:  # torch: main thread (see /qa)
        await _let_others_first()
        hits = _passages_for(rag, req, it, it.text, PLACE_MIN)
        terms = "" if hits or not is_database_course(req.course, "") else english_terms(it.text)
        if terms:  # a Vietnamese question on English slides: search for the names of its terms, with the stricter threshold
            await _let_others_first()
            hits = _passages_for(rag, req, it, terms, ENGLISH_MIN_SCORE)
        places.append(hits)
    return {"places": places}


class TopicItem(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)
    topics: List[str] = Field(..., min_length=2, max_length=20)  # names of the topics that contain the passage found for `text`


class TopicRequest(BaseModel):
    items: List[TopicItem] = Field(..., min_length=1, max_length=PLACE_MAX)


@app.post("/study/topic")
async def study_topic(req: TopicRequest) -> Dict:
    """For each text, the index of the closest topic name (cosine of BGE-M3 vectors); -1 when there is no encoder. No LLM.
    A passage often belongs to several topics ("Hàm tổng hợp", "Sắp xếp kết quả"): this chooses the one the text is about."""
    import numpy as np

    enc = state["rag"].encoder
    if enc is None:
        return {"picks": [-1] * len(req.items)}
    picks: List[int] = []
    for it in req.items:  # torch: main thread (see /qa)
        await _let_others_first()
        vecs = enc.encode([it.text, *it.topics])
        picks.append(int(np.argmax(vecs[1:] @ vecs[0])))
    return {"picks": picks}
