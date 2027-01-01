"""Output language of the AI content (the VI | EN switch of the app).

Vietnamese is the language of every prompt, so for "vi" nothing is touched and the prompts stay byte-identical to the
measured ones. For "en" the provider is wrapped: "tiếng Việt" in the system prompt becomes "tiếng Anh" and one rule that
takes priority is appended. rag/*.py (locked by sha256) is left untouched. The English answers are not part of RQ1–RQ3.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable

from llm.base import LLMProvider, LLMResponse

from .beyond import FAILED, OFF_TOPIC


_VIETNAMESE = re.compile(r"\b([Tt])iếng Việt\b")

ENGLISH_RULE = (
    "\nNGÔN NGỮ ĐẦU RA (ưu tiên hơn mọi quy tắc khác): người dùng đọc tiếng Anh. Mọi chuỗi bạn tự viết (câu trả lời, ý, ví dụ, "
    "câu hỏi, đáp án, gợi ý, giải thích, tiêu đề, tên chủ đề mới, nhận xét) phải bằng tiếng Anh, kể cả khi tài liệu hay câu hỏi bằng "
    "tiếng Việt. Giữ nguyên: đoạn trích nguyên văn từ tài liệu, tên bạn được yêu cầu chép đúng, tên file, mã và lệnh, tên khoá JSON "
    "và các giá trị cố định trong lược đồ. OUTPUT LANGUAGE: ENGLISH."
)

_CANNED = (
    (re.compile(r"^Chào bạn!"), "Hi! I am PersoAI's study assistant. What would you like to ask about your course?"),
    (re.compile(r"^Không có gì!"), "You're welcome! Ask me anything else whenever you need."),
)

# A step of the search failed: nothing is known about what the documents say.
SEARCH_FAILED = "Trợ lý AI gặp lỗi khi tìm trong tài liệu nên chưa trả lời được câu này. Bạn hỏi lại giúp mình nhé."

FIXED_TEXTS: Dict[str, str] = {
    "Không đủ bằng chứng trong tài liệu để trả lời câu này. Bạn thử hỏi cụ thể hơn về nội dung môn học.":
        "There is not enough evidence in your materials to answer this. Try asking more specifically about the course content.",
    "Trợ lý AI tạm hết hạn mức sử dụng. Bạn thử lại sau hoặc xem trực tiếp các đoạn tài liệu liên quan.":
        "The AI assistant has reached its usage limit for now. Try again later, or read the related passages directly.",
    SEARCH_FAILED: "The AI assistant failed while searching your materials, so this question has no answer yet. Please ask again.",
    FAILED: "The AI assistant could not write the explanation from outside your materials. Please try again.",
    OFF_TOPIC: "This question is not related to the course, so the assistant does not explain it further.",
}


class EnglishProvider:
    def __init__(self, inner: LLMProvider):
        self.inner = inner
        self.name = inner.name

    def complete(self, system: str, user: str, *, json_mode: bool = True, max_tokens: int = 600) -> LLMResponse:
        system = _VIETNAMESE.sub(lambda m: f"{m.group(1)}iếng Anh", system) + ENGLISH_RULE
        return self.inner.complete(system, user, json_mode=json_mode, max_tokens=max_tokens)


def in_language(provider: LLMProvider, lang: str) -> LLMProvider:
    return EnglishProvider(provider) if lang == "en" else provider


def translate_fixed(text: str) -> str:
    """The English version of a fixed Vietnamese reply of the chat; any other text is returned as is."""
    if text in FIXED_TEXTS:
        return FIXED_TEXTS[text]
    for pattern, english in _CANNED:
        if pattern.search(text):
            return english
    return text


def english_answer(out: Dict[str, Any]) -> Dict[str, Any]:
    for key in ("answer", "directAnswer"):
        if isinstance(out.get(key), str):
            out[key] = translate_fixed(out[key])
    return out


def has_vietnamese(texts: Iterable[str]) -> bool:
    """True when some of the passages are in Vietnamese (more than 1 word in 10 carries a Vietnamese letter)."""
    accented = re.compile(r"[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]", re.I)
    for text in texts:
        words = text.split()
        if words and sum(1 for w in words if accented.search(w)) * 10 > len(words):
            return True
    return False


def has_foreign_document(chunks: Iterable[Any]) -> bool:
    """True when at least one whole document (not just a passage of code) is not in Vietnamese."""
    docs: Dict[str, list] = {}
    for c in chunks:
        docs.setdefault(c.doc, []).append(c.quote)
    return any(not has_vietnamese([" ".join(quotes)]) for quotes in docs.values())
