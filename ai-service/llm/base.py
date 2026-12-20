"""LLM provider interface + JSON-mode adapter.

The real provider (Claude) lives in `anthropic_provider.py`. Tests use `ScriptedProvider`.
No temperature/top_p/top_k parameters: the Claude API no longer accepts them from 21/10/2026 (rules/llm-provider.md).
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Protocol


@dataclass
class LLMResponse:
    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    model: str = ""
    cost_usd: float = 0.0


class LLMProvider(Protocol):
    name: str

    def complete(self, system: str, user: str, *, json_mode: bool = True, max_tokens: int = 600) -> LLMResponse: ...


class LLMJSONError(ValueError):
    """The LLM's answer is not a valid JSON object."""


@dataclass(frozen=True)
class Prompt:
    """Versioned prompt; `version` is saved into run_id when running experiments (SDD 4.4)."""

    id: str
    version: str
    system: str
    user_template: str

    def render(self, **variables: Any) -> str:
        return self.user_template.format(**variables)


@dataclass
class CallRecord:
    prompt_id: str
    prompt_version: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    cached: bool
    cost_usd: float = 0.0


_FENCE = re.compile(r"^\s*```(?:json)?\s*(.*?)\s*```\s*$", re.S | re.I)


def parse_json_object(text: str) -> Dict[str, Any]:
    m = _FENCE.match(text)
    body = m.group(1) if m else text.strip()
    try:
        data = json.loads(body)
    except json.JSONDecodeError as e:
        raise LLMJSONError(f"không phải JSON: {e.msg} (vị trí {e.pos})") from e
    if not isinstance(data, dict):
        raise LLMJSONError("JSON phải là một object")
    return data


@dataclass
class LLMAdapter:
    provider: LLMProvider
    cache: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    calls: List[CallRecord] = field(default_factory=list)
    _last_key: Optional[str] = None

    def json(self, prompt: Prompt, extra_user: str = "", *, max_tokens: int = 600, **variables: Any) -> Dict[str, Any]:
        """Call the LLM in JSON mode. Cached by (prompt, content): the same input is not called again, saving cost."""
        user = prompt.render(**variables) + extra_user
        key = hashlib.sha256(f"{prompt.id}|{prompt.version}|{prompt.system}|{user}".encode("utf-8")).hexdigest()
        self._last_key = key
        if key in self.cache:
            self.calls.append(CallRecord(prompt.id, prompt.version, self.provider.name, "", 0, 0, True))
            return json.loads(json.dumps(self.cache[key]))
        res = self.provider.complete(prompt.system, user, json_mode=True, max_tokens=max_tokens)
        self.calls.append(CallRecord(prompt.id, prompt.version, self.provider.name, res.model, res.input_tokens, res.output_tokens, False, res.cost_usd))
        data = parse_json_object(res.text)
        self.cache[key] = json.loads(json.dumps(data))
        return data

    def evict_last(self) -> None:
        """Drop the cached result of the most recent call (when the post-check rejects, so the next call regenerates instead of getting the wrong answer again)."""
        if self._last_key is not None:
            self.cache.pop(self._last_key, None)


class ScriptedProvider:
    """Fake provider for tests: returns the prepared strings one by one (or calls a function)."""

    name = "scripted"

    def __init__(self, replies: List[Any]):
        self.replies = list(replies)
        self.requests: List[Dict[str, str]] = []

    def complete(self, system: str, user: str, *, json_mode: bool = True, max_tokens: int = 600) -> LLMResponse:
        self.requests.append({"system": system, "user": user})
        if not self.replies:
            raise RuntimeError("ScriptedProvider hết câu trả lời soạn sẵn")
        r = self.replies.pop(0)
        text = r(system, user) if isinstance(r, Callable) else (r if isinstance(r, str) else json.dumps(r, ensure_ascii=False))
        return LLMResponse(text, input_tokens=len(user.split()), output_tokens=len(text.split()), model="scripted-1")
