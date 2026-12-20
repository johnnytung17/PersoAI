"""Generate a short JSON answer + post-check in code (SDD sections 4.1–4.3; RAG-08, CHAT-08).

Flow: build a (versioned) prompt → LLM JSON → post-check → on error, regenerate once with the list of errors
→ still failing: trim extra points if it is only too long, otherwise refuse with the nearest sources.
The module does not depend on torch/pipeline so it can be tested alone; not yet wired into /qa because the LLM provider is not chosen yet (K8).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from llm import LLMAdapter, LLMJSONError, Prompt

MAX_DIRECT_WORDS = 40
MAX_POINT_WORDS = 30
MAX_TOTAL_WORDS = 120
MAX_POINTS = 3
# Haiku 5.5 thinks adaptively and thinking tokens count toward max_tokens: at 1500 the JSON was cut off mid-string in 2/20 dev runs
# ("Unterminated string"), then refused after the retry. Only the tokens actually used are billed.
ANSWER_MAX_TOKENS = 3000
PROMPT_VERSION = "answer-v2"  # v2 (16/11): length targets below the hard limits, no repetition; with v1, 4/16 dev questions needed regeneration and 2 were refused for overrunning limits by a few words

REFUSAL_TEXT = "Không đủ bằng chứng trong tài liệu để trả lời câu này. Bạn thử hỏi cụ thể hơn về nội dung môn học."

SYSTEM = (
    "Bạn là trợ lý học tập môn Cơ sở dữ liệu. Chỉ trả về MỘT đối tượng JSON, không thêm chữ nào ngoài JSON.\n"
    "Quy tắc:\n"
    "1. Trả lời câu hỏi ngay ở câu đầu tiên (direct_answer, nhắm 25–30 từ, TUYỆT ĐỐI không quá 40 từ); không chào, không nhắc lại câu hỏi, không tóm tắt cuối.\n"
    "2. Tối đa 3 ý trong points, mỗi ý một thông tin mới (không lặp lại direct_answer), nhắm 15–22 từ, TUYỆT ĐỐI không quá 30 từ, "
    "có ít nhất một thẻ trong cite. Tổng direct_answer + các ý nhắm khoảng 90 từ, TUYỆT ĐỐI không quá 120 từ; đếm từ trước khi trả lời, "
    "ngắn quá còn hơn dài quá.\n"
    "3. Chỉ dùng bằng chứng đã gắn thẻ [S1]…; không bịa thẻ. Không có bằng chứng phù hợp thì đặt insufficient_evidence = true, "
    "points = [] và không đoán.\n"
    "4. Tiếng Việt, câu ngắn; thuật ngữ theo explain_language. Không thêm nội dung người dùng không hỏi.\n"
    'Lược đồ: {"direct_answer": str, "points": [{"text": str, "cite": ["S1"]}], "example": str|null, '
    '"insufficient_evidence": bool, "followups": [str]}'
)

USER_TEMPLATE = (
    "Câu hỏi: {question}\n"
    "Ngữ cảnh nhiệm vụ: {task_context}\n"
    "Hồ sơ: learning_style={learning_style}; explain_language={explain_language}\n"
    "Cách trình bày theo learning_style: {style_rule}\n"
    "Bằng chứng:\n{evidence}\n"
)

ANSWER_PROMPT = Prompt("answer", PROMPT_VERSION, SYSTEM, USER_TEMPLATE)

# SDD 4.3: presentation order by learning_style
STYLE_RULES = {
    "read": "định nghĩa trước, rồi ý chính; chỉ có ví dụ khi người dùng hỏi",
    "examples": "ví dụ ngắn trước, rồi quy tắc rút ra; luôn có 1 ví dụ không quá 3 dòng",
    "practice": "ý chính ngắn; ví dụ khi cần; kết thúc bằng 1 câu hỏi tự kiểm tra trong followups",
    "mixed": "định nghĩa trước, rồi 1 ví dụ",
}


@dataclass
class Evidence:
    tag: str  # S1…S5
    doc: str
    page: str
    section: str
    text: str


def evidence_from_chunks(chunks: List[Any]) -> List[Evidence]:
    """Convert the Top-5 chunks (rag.corpus.Chunk) into evidence tagged S1…S5."""
    return [Evidence(f"S{k + 1}", c.doc, c.page, c.section, c.quote) for k, c in enumerate(chunks)]


# ----------------------------------------------------------------- post-check
_TAG = re.compile(r"\[(S\d+)\]")
_GREETING = re.compile(r"^\W*(xin\s+chào|chào\b|hello\b|hi\b|hey\b|cảm\s+ơn|rất\s+vui|tất\s+nhiên|chắc\s+chắn)", re.I)
_RESTATE = re.compile(r"^\W*(câu\s+hỏi|bạn\s+hỏi|bạn\s+đang\s+hỏi|theo\s+câu\s+hỏi|về\s+câu\s+hỏi)", re.I)


def words(text: str) -> int:
    # Strip [S] tags, count only tokens with letters/digits (standalone punctuation like "." after a tag is not a word).
    return sum(1 for w in _TAG.sub("", text or "").split() if re.search(r"\w", w))


def _norm(text: str) -> str:
    t = unicodedata.normalize("NFC", text or "").lower()
    return " ".join(re.sub(r"[^\w\s]", " ", t).split())


def validate_answer(data: Dict[str, Any], valid_tags: List[str], question: str = "") -> List[str]:
    """Return the list of errors (empty = passed). Error codes starting with 'dài:' are length/point-count errors only (can be trimmed)."""
    errs: List[str] = []
    da = data.get("direct_answer")
    points = data.get("points")
    insufficient = data.get("insufficient_evidence")
    if not isinstance(da, str) or not isinstance(points, list) or not isinstance(insufficient, bool):
        return ["cấu trúc: thiếu hoặc sai kiểu direct_answer / points / insufficient_evidence"]
    if data.get("example") is not None and not isinstance(data["example"], str):
        errs.append("cấu trúc: example phải là chuỗi hoặc null")
    fu = data.get("followups", [])
    if not isinstance(fu, list) or any(not isinstance(x, str) for x in fu):
        errs.append("cấu trúc: followups phải là danh sách chuỗi")

    if insufficient:
        if points:
            errs.append("thiếu bằng chứng: insufficient_evidence = true thì points phải rỗng")
        return errs

    if not da.strip():
        errs.append("cấu trúc: direct_answer rỗng")
    if _GREETING.search(da):
        errs.append("mở đầu: không được mở đầu bằng lời chào")
    q = _norm(question)
    d = _norm(da)
    if _RESTATE.search(da) or (q and len(q.split()) >= 4 and d.startswith(q)):
        errs.append("mở đầu: không được nhắc lại câu hỏi")

    ok_points = []
    for k, p in enumerate(points, start=1):
        if not isinstance(p, dict) or not isinstance(p.get("text"), str) or not isinstance(p.get("cite"), list):
            errs.append(f"cấu trúc: ý {k} phải có text (chuỗi) và cite (danh sách)")
            continue
        ok_points.append(p)
        if not p["cite"]:
            errs.append(f"trích dẫn: ý {k} không có thẻ [S]")
        for t in p["cite"]:
            if t not in valid_tags:
                errs.append(f"trích dẫn: ý {k} dùng thẻ {t} không có trong bằng chứng")
        if words(p["text"]) > MAX_POINT_WORDS:
            errs.append(f"dài: ý {k} có {words(p['text'])} từ (> {MAX_POINT_WORDS})")
    if not ok_points and not errs:
        errs.append("cấu trúc: không có ý nào (nếu thiếu bằng chứng phải đặt insufficient_evidence = true)")

    # [S] tag inserted inside text
    for field_name, txt in [("direct_answer", da), ("example", data.get("example") or "")] + [(f"ý {k}", p["text"]) for k, p in enumerate(ok_points, 1)]:
        for t in _TAG.findall(txt):
            if t not in valid_tags:
                errs.append(f"trích dẫn: {field_name} chứa thẻ [{t}] không có trong bằng chứng")

    if len(points) > MAX_POINTS:
        errs.append(f"dài: có {len(points)} ý (> {MAX_POINTS})")
    if words(da) > MAX_DIRECT_WORDS:
        errs.append(f"dài: direct_answer có {words(da)} từ (> {MAX_DIRECT_WORDS})")
    total = words(da) + sum(words(p["text"]) for p in ok_points)
    if total > MAX_TOTAL_WORDS:
        errs.append(f"dài: tổng {total} từ (> {MAX_TOTAL_WORDS})")
    return errs


def trim_extra(data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Trim extra points (only when the error is length): drop points from the end until ≤ 3 points and ≤ 120 words. Never cut mid-sentence."""
    out = dict(data)
    pts = list(out["points"])[:MAX_POINTS]
    while pts and words(out["direct_answer"]) + sum(words(p["text"]) for p in pts) > MAX_TOTAL_WORDS:
        pts.pop()
    if not pts:
        return None
    out["points"] = pts
    return out


# ----------------------------------------------------------------- answer generation
def _evidence_block(ev: List[Evidence]) -> str:
    return "\n".join(f"[{e.tag}] ({e.doc}, trang {e.page}, {e.section}) {e.text}" for e in ev)


def refusal(evidence: List[Evidence], reason: str = "") -> Dict[str, Any]:
    nearest = evidence[:1]
    return {
        "direct_answer": REFUSAL_TEXT,
        "points": [],
        "example": None,
        "insufficient_evidence": True,
        "followups": [],
        "refusal": True,
        "nearest_sources": [{"tag": e.tag, "doc": e.doc, "page": e.page, "section": e.section} for e in nearest],
        "reason": reason,
    }


def generate_answer(
    llm: LLMAdapter,
    question: str,
    evidence: List[Evidence],
    *,
    task_context: str = "không có",
    learning_style: str = "mixed",
    explain_language: str = "vi",
) -> Dict[str, Any]:
    """Return the post-checked JSON dict (adds the keys refusal/attempts/prompt_version). Never returns an answer that has not passed the post-check."""
    if not evidence:
        return {**refusal(evidence, "không có bằng chứng"), "attempts": 0, "prompt_version": PROMPT_VERSION}
    tags = [e.tag for e in evidence]
    variables = dict(
        question=question,
        task_context=task_context,
        learning_style=learning_style,
        explain_language=explain_language,
        style_rule=STYLE_RULES.get(learning_style, STYLE_RULES["mixed"]),
        evidence=_evidence_block(evidence),
    )
    extra = ""
    last_data: Optional[Dict[str, Any]] = None
    last_errs: List[str] = []
    for attempt in (1, 2):
        try:
            data = llm.json(ANSWER_PROMPT, extra_user=extra, max_tokens=ANSWER_MAX_TOKENS, **variables)
            errs = validate_answer(data, tags, question)
        except LLMJSONError as e:
            data, errs = None, [f"định dạng: {e}"]
        if errs:
            llm.evict_last()  # do not keep the answer rejected by the post-check in the cache
        if data is not None and not errs:
            return {**data, "refusal": bool(data["insufficient_evidence"]), "attempts": attempt, "prompt_version": PROMPT_VERSION,
                    "nearest_sources": [] if not data["insufficient_evidence"] else [{"tag": e.tag, "doc": e.doc, "page": e.page, "section": e.section} for e in evidence[:1]]}
        last_data, last_errs = data, errs
        extra = "\nCâu trả lời trước bị hậu kiểm từ chối vì:\n- " + "\n- ".join(errs) + "\nHãy sinh lại JSON đúng quy tắc."
    # still failing after regenerating once
    if last_data is not None and last_errs and all(e.startswith("dài:") for e in last_errs):
        trimmed = trim_extra(last_data)
        if trimmed is not None and not validate_answer(trimmed, tags, question):
            return {**trimmed, "refusal": False, "attempts": 2, "trimmed": True, "prompt_version": PROMPT_VERSION, "nearest_sources": []}
    return {**refusal(evidence, "; ".join(last_errs)), "attempts": 2, "prompt_version": PROMPT_VERSION}
