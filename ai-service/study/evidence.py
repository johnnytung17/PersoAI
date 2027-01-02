"""Evidence for a question that came without a source (uploaded or reviewed): the passage of the course documents that
proves its answer, or that goes against it.

The model only picks the passage and copies the sentence; the code keeps it only when the excerpt is really in that
passage, word for word. No excerpt, no citation: the model's own knowledge is never shown as evidence.
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Optional, Sequence, Tuple

from llm.base import LLMJSONError, LLMProvider
from rag.corpus import Chunk

from .course import clean_course_name
from .focus import norm
from .quiz import _DATA_RULE, MIN_EVIDENCE_WORDS, Usage, _call

MAX_PASSAGES = 6  # shown to the model at a time
MAX_BATCHES = 2  # the next passages are only read when the best ones prove nothing

SYSTEM = (
    "Bạn tìm dẫn chứng trong tài liệu cho đáp án của một câu hỏi trắc nghiệm. Chỉ trả về MỘT đối tượng JSON.\n"
    + _DATA_RULE
    + "Quy tắc:\n"
    "1. verdict = \"supports\" khi một đoạn trong tài liệu chứng minh đáp án được cho là đúng; \"contradicts\" khi tài liệu cho thấy đáp án đó sai; "
    "\"none\" khi không đoạn nào đủ để kết luận. Chỉ cùng chủ đề thì chưa đủ: chọn \"none\". Không dùng kiến thức ngoài tài liệu để kết luận.\n"
    "2. passage: nhãn đoạn đã dùng, ví dụ \"C1\". evidence: chép NGUYÊN VĂN một đoạn liên tục 6–40 từ của đoạn đó (không dịch, không sửa, không bỏ chữ ở giữa).\n"
    "3. explanation: tiếng Việt, tối đa 50 từ, giải thích đoạn trích dẫn tới kết luận thế nào.\n"
    'Lược đồ: {"verdict": "supports"|"contradicts"|"none", "passage": str, "evidence": str, "explanation": str}'
)


def _check(data: Dict[str, Any], passages: Dict[str, Chunk]) -> Optional[Tuple[str, Chunk, str, str]]:
    """(verdict, chunk, excerpt, explanation) when the answer is usable: a verdict with an excerpt found in its passage."""
    verdict, label, evidence = data.get("verdict"), data.get("passage"), data.get("evidence")
    if verdict not in ("supports", "contradicts") or not isinstance(label, str) or label not in passages or not isinstance(evidence, str):
        return None
    excerpt = norm(evidence)
    if len(excerpt.split()) < MIN_EVIDENCE_WORDS or f" {excerpt} " not in f" {norm(passages[label].quote)} ":
        return None
    explanation = data.get("explanation")
    return verdict, passages[label], re.sub(r"\s+", " ", evidence).strip(), explanation.strip()[:600] if isinstance(explanation, str) else ""


def find(provider: LLMProvider, course_name: str, stem: str, options: Sequence[str], key: int, chunks: Sequence[Chunk]) -> Tuple[Dict[str, Any], Usage]:
    """{"verdict": "none"} or the verdict with its explanation and source. `chunks` are the retrieved passages, best first."""
    usage = Usage()
    for start in range(0, min(len(chunks), MAX_PASSAGES * MAX_BATCHES), MAX_PASSAGES):
        out = _read(provider, course_name, stem, options, key, chunks[start : start + MAX_PASSAGES], usage)
        if out:
            return out, usage
    return {"verdict": "none"}, usage


def _read(provider: LLMProvider, course_name: str, stem: str, options: Sequence[str], key: int, chunks: Sequence[Chunk], usage: Usage) -> Optional[Dict[str, Any]]:
    passages = {f"C{i}": c for i, c in enumerate(chunks, 1)}
    block = "\n".join(f"[{k}] {c.quote}" for k, c in passages.items())
    user = (
        f"Môn: {clean_course_name(course_name)}\n<tai_lieu>\n{block}\n</tai_lieu>\n"
        f"Câu hỏi: {stem}\nCác lựa chọn: {json.dumps(list(options), ensure_ascii=False)}\nĐáp án được cho là đúng: {options[key]}"
    )
    for _ in range(2):  # once more when the answer is not JSON or the excerpt is not word for word
        try:
            data = _call(provider, SYSTEM, user, 3000, usage)
        except LLMJSONError:
            continue
        if data.get("verdict") == "none":
            break
        found = _check(data, passages)
        if found:
            verdict, chunk, quote, explanation = found
            source = {"doc": chunk.doc, "pages": chunk.page, "section": chunk.section, "chunk": chunk.id, "quote": quote}
            return {"verdict": verdict, "explanation": explanation, "source": source}
    return None
