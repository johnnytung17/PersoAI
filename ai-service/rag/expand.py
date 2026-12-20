"""Follow-up answers on the SAME evidence as the first answer (CHAT-09): "Giải thích kỹ hơn" and "Cho ví dụ".

The question is retrieved again (retrieval is deterministic, so the Top-5 is the same) and the LLM may only cite those tags.
Post-check in code: ≤ 300 words, at least one valid tag, no invented tag; one regeneration, then refuse.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List

from llm import LLMAdapter, LLMJSONError, Prompt

from .answer import REFUSAL_TEXT, Evidence, _evidence_block, words

MAX_WORDS = 300
EXPAND_MAX_TOKENS = 3000
PROMPT_VERSION = "expand-v1"
_TAG = re.compile(r"\[(S\d+)\]")

MODES = {
    "expand": "Giải thích kỹ hơn câu trả lời: nêu lý do, các trường hợp và lỗi hay gặp. Nhắm 150–220 từ.",
    "example": "Đưa 1–2 ví dụ cụ thể (có thể là câu lệnh SQL ngắn) minh hoạ câu trả lời, mỗi ví dụ kèm 1 câu giải thích. Nhắm 100–180 từ.",
}

SYSTEM = (
    "Bạn là trợ lý học tập môn Cơ sở dữ liệu. Chỉ trả về MỘT đối tượng JSON, không thêm chữ nào ngoài JSON.\n"
    "Quy tắc:\n"
    "1. Chỉ dùng bằng chứng đã gắn thẻ [S1]…; mỗi đoạn có ít nhất một thẻ dạng [S1] ngay trong text; không bịa thẻ.\n"
    "2. TUYỆT ĐỐI không quá 300 từ; không chào, không nhắc lại câu hỏi.\n"
    "3. Bằng chứng không đủ thì đặt insufficient_evidence = true và text = \"\".\n"
    "4. Tiếng Việt, câu ngắn; thuật ngữ theo explain_language.\n"
    'Lược đồ: {"text": str, "insufficient_evidence": bool}'
)
USER_TEMPLATE = (
    "Câu hỏi gốc: {question}\n"
    "Yêu cầu: {instruction}\n"
    "Hồ sơ: explain_language={explain_language}\n"
    "Bằng chứng:\n{evidence}\n"
)
EXPAND_PROMPT = Prompt("expand", PROMPT_VERSION, SYSTEM, USER_TEMPLATE)


def validate_expanded(data: Dict[str, Any], valid_tags: List[str]) -> List[str]:
    errs: List[str] = []
    if not isinstance(data.get("insufficient_evidence"), bool):
        errs.append("lược đồ: thiếu insufficient_evidence")
        return errs
    if data["insufficient_evidence"]:
        return errs
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        return ["lược đồ: text rỗng"]
    n = words(text)
    if n > MAX_WORDS:
        errs.append(f"dài: {n} từ > {MAX_WORDS}")
    tags = _TAG.findall(text)
    if not tags:
        errs.append("nguồn: không có thẻ [S…] nào")
    bad = sorted({t for t in tags if t not in valid_tags})
    if bad:
        errs.append(f"nguồn: thẻ không có trong bằng chứng {', '.join(bad)}")
    return errs


def generate_expanded(llm: LLMAdapter, question: str, evidence: List[Evidence], mode: str, *, explain_language: str = "vi") -> Dict[str, Any]:
    if mode not in MODES:
        raise ValueError(f"mode không hợp lệ: {mode}")
    if not evidence:
        return {"text": REFUSAL_TEXT, "refusal": True, "attempts": 0, "prompt_version": PROMPT_VERSION}
    tags = [e.tag for e in evidence]
    variables = dict(question=question, instruction=MODES[mode], explain_language=explain_language, evidence=_evidence_block(evidence))
    extra = ""
    errs: List[str] = []
    for attempt in (1, 2):
        try:
            data = llm.json(EXPAND_PROMPT, extra_user=extra, max_tokens=EXPAND_MAX_TOKENS, **variables)
            errs = validate_expanded(data, tags)
        except LLMJSONError as e:
            data, errs = None, [f"định dạng: {e}"]
        if errs:
            llm.evict_last()
        if data is not None and not errs:
            refused = bool(data["insufficient_evidence"])
            return {"text": REFUSAL_TEXT if refused else data["text"].strip(), "refusal": refused, "attempts": attempt, "prompt_version": PROMPT_VERSION}
        extra = "\nCâu trả lời trước bị hậu kiểm từ chối vì:\n- " + "\n- ".join(errs) + "\nHãy sinh lại JSON đúng quy tắc."
    return {"text": REFUSAL_TEXT, "refusal": True, "attempts": 2, "prompt_version": PROMPT_VERSION, "errors": errs}
