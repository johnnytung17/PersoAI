"""Claude (Anthropic) provider + cost tracking with a cap (rules/llm-provider.md).

- Q&A, quiz: Claude Haiku 5.5; submission feedback: Claude Sonnet 5.5.
- No temperature/top_p/top_k, no prefill; the API key comes from ANTHROPIC_API_KEY.
- Cost cap: PERSOAI_LLM_CAP_USD (default 10). On reaching the cap, BudgetExceeded is raised and the API is not called.
- Total spend is stored in a file (PERSOAI_LLM_SPEND_FILE, default data/llm-spend.json) so it survives restarts.
"""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .base import LLMResponse

ROOT = Path(__file__).resolve().parents[2]

HAIKU = "claude-haiku-5-5"
SONNET = "claude-sonnet-5-5"

# Task → model (confirmed by Johnny 12/11/2026).
TASK_MODELS: Dict[str, str] = {"qa": HAIKU, "quiz": HAIKU, "feedback": SONNET}

# Default effort per model: Haiku 5.5 runs adaptive thinking with `medium` by default; lowered to `low` for short Q&A.
TASK_EFFORT: Dict[str, str] = {"qa": "low", "quiz": "low", "feedback": "medium"}

# Thinking per task. Q&A runs with thinking off (Haiku 5.5 accepts {"type": "disabled"} at effort high or below): interleaved A/B on 16 dev questions x 2 runs
# (docs/latency-ab.json) gave p90 6.8 s -> 2.7 s and 888 -> 400 output tokens with 32/32 answers still passing the post-check and citing a label-2 chunk.
# Not measured for quiz/feedback, so they keep the model default (adaptive). Set PERSOAI_THINKING=adaptive to restore the default everywhere.
TASK_THINKING: Dict[str, Optional[Dict[str, Any]]] = {"qa": {"type": "disabled"}, "quiz": None, "feedback": None}

# USD / 1M tokens: (input, output). Haiku 5.5 costs more when the prompt is > 100K tokens. Prices taken from the Anthropic price list of 03/11/2026.
PRICES: Dict[str, Tuple[float, float]] = {HAIKU: (0.10, 0.50), SONNET: (2.00, 10.00)}
HAIKU_LONG_PROMPT = 100_000
HAIKU_LONG_PRICE = (0.50, 2.50)

# Thinking counts toward max_tokens so don't set it too low, or the JSON gets truncated.
MIN_MAX_TOKENS = 1500


class BudgetExceeded(RuntimeError):
    """The LLM cost cap has been reached."""


class LLMRefusal(RuntimeError):
    """The model refused (stop_reason = refusal)."""

    def __init__(self, category: Optional[str] = None):
        super().__init__(f"LLM từ chối trả lời (category={category})")
        self.category = category


def cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    if model not in PRICES:
        raise ValueError(f"chưa có bảng giá cho model {model}")
    pin, pout = PRICES[model]
    if model == HAIKU and input_tokens > HAIKU_LONG_PROMPT:
        pin, pout = HAIKU_LONG_PRICE
    return input_tokens * pin / 1_000_000 + output_tokens * pout / 1_000_000


class BudgetTracker:
    """Accumulates cost and blocks when the cap is reached. Saves the total to a JSON file after each addition."""

    def __init__(self, cap_usd: Optional[float] = None, path: Optional[Path] = None):
        self.cap_usd = float(os.environ.get("PERSOAI_LLM_CAP_USD", "10")) if cap_usd is None else cap_usd
        self.path = Path(os.environ.get("PERSOAI_LLM_SPEND_FILE", ROOT / "data" / "llm-spend.json")) if path is None else Path(path)
        self._lock = threading.Lock()
        self.spent_usd = self._load()

    def _load(self) -> float:
        try:
            return float(json.loads(self.path.read_text(encoding="utf-8"))["spent_usd"])
        except FileNotFoundError:
            return 0.0

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({"spent_usd": round(self.spent_usd, 8), "cap_usd": self.cap_usd}), encoding="utf-8")

    def check(self) -> None:
        with self._lock:
            if self.spent_usd >= self.cap_usd:
                raise BudgetExceeded(f"đã chi ${self.spent_usd:.4f} / trần ${self.cap_usd:.2f}")

    def add(self, usd: float) -> None:
        with self._lock:
            self.spent_usd += usd
            self._save()


class AnthropicProvider:
    def __init__(self, model: str, tracker: BudgetTracker, *, effort: Optional[str] = None, thinking: Optional[Dict[str, Any]] = None, client: Any = None):
        if model not in PRICES:
            raise ValueError(f"model không nằm trong danh sách đã chốt: {model}")
        self.model = model
        self.name = f"anthropic:{model}"
        self.tracker = tracker
        self.effort = effort
        self.thinking = thinking  # None = model default (adaptive); {"type": "disabled"} is accepted at effort high or below
        if client is None:
            import anthropic  # lazy import so the module can still be imported when the SDK is not installed

            client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from the environment
        self.client = client

    def complete(self, system: str, user: str, *, json_mode: bool = True, max_tokens: int = 600, images: Optional[List[Tuple[str, str]]] = None) -> LLMResponse:
        """`images`: (media_type, base64) pairs placed before the text, e.g. photographed questions (study/ocr.py)."""
        self.tracker.check()
        content: Any = user
        if images:
            content = [{"type": "image", "source": {"type": "base64", "media_type": mt, "data": b64}} for mt, b64 in images] + [{"type": "text", "text": user}]
        kwargs: Dict[str, Any] = dict(
            model=self.model,
            max_tokens=max(max_tokens, MIN_MAX_TOKENS),
            system=system,
            messages=[{"role": "user", "content": content}],
        )
        if self.effort:
            kwargs["output_config"] = {"effort": self.effort}
        if self.thinking:
            kwargs["thinking"] = self.thinking
        resp = self.client.messages.create(**kwargs)
        usd = cost_usd(self.model, resp.usage.input_tokens, resp.usage.output_tokens)
        self.tracker.add(usd)  # charge even when rejected or truncated, since the tokens were used
        if resp.stop_reason == "refusal":
            details = getattr(resp, "stop_details", None)
            raise LLMRefusal(getattr(details, "category", None))
        text = "".join(b.text for b in resp.content if b.type == "text")
        return LLMResponse(text, resp.usage.input_tokens, resp.usage.output_tokens, self.model, usd)


def provider_for(task: str, tracker: Optional[BudgetTracker] = None, *, client: Any = None) -> AnthropicProvider:
    """Provider for one task: `qa`, `quiz` or `feedback`. Tasks should share one BudgetTracker."""
    if task not in TASK_MODELS:
        raise ValueError(f"tác vụ không hợp lệ: {task} (chọn {sorted(TASK_MODELS)})")
    thinking = None if os.environ.get("PERSOAI_THINKING") == "adaptive" else TASK_THINKING[task]
    return AnthropicProvider(TASK_MODELS[task], tracker or BudgetTracker(), effort=TASK_EFFORT[task], thinking=thinking, client=client)
