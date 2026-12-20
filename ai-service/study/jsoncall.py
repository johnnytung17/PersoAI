"""One JSON answer from the model, asked again once when the reply is not valid JSON."""
from __future__ import annotations

from typing import Any, Dict, Tuple

from llm import LLMJSONError
from llm.base import LLMProvider

from .quiz import Usage, _call


def complete_json(provider: LLMProvider, system: str, user: str, max_tokens: int) -> Tuple[Dict[str, Any], Usage]:
    """`usage` adds up both calls, so the logged cost is what was really spent. A second bad reply raises LLMJSONError."""
    usage = Usage()
    try:
        return _call(provider, system, user, max_tokens, usage), usage
    except LLMJSONError:
        again = f"{user}\n\nLần trước câu trả lời không phải JSON hợp lệ. Chỉ trả về một đối tượng JSON đúng lược đồ, ngắn gọn, không thêm chữ nào khác."
        return _call(provider, system, again, max_tokens, usage), usage
