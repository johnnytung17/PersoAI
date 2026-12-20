"""Re-rank step. Currently a cross-encoder-style score based on word overlap (temporary, runs on any machine);
replace with BGE-reranker-v2-m3 by adding a new method, without changing the pipeline."""

from __future__ import annotations

import math
import os
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

from .corpus import Chunk
from .text import bigrams

# Same reason as rag/dense.py: load weights sequentially to avoid a segfault on Python 3.15 + torch 2.14.
os.environ.setdefault("HF_DEACTIVATE_ASYNC_LOAD", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")


def coverage(q: List[str], c: Chunk) -> float:
    qs = set(q)
    return len(qs & set(c.tokens)) / len(qs) if qs else 0.0


def proximity(q: List[str], c: Chunk) -> float:
    qs = set(q)
    pos = [k for k, t in enumerate(c.tokens) if t in qs]
    if len(pos) < 2:
        return 0.0
    return 1.0 / min(pos[k + 1] - pos[k] for k in range(len(pos) - 1))


def heuristic_score(q: List[str], c: Chunk, first_stage_norm: float) -> float:
    qb = set(bigrams(q))
    big = len(qb & set(bigrams(c.tokens))) / len(qb) if qb else 0.0
    quote_hit = len(set(q) & set(c.quote_tokens)) / len(set(q)) if q else 0.0
    return 0.25 * first_stage_norm + 0.3 * coverage(q, c) + 0.25 * quote_hit + 0.1 * big + 0.1 * proximity(q, c)


class BgeReranker:
    """BGE-reranker-v2-m3 (cross-encoder): score = sigmoid(logit) ∈ (0, 1) for each (question, chunk) pair."""

    def __init__(self, model: str, device: str = "auto", fp16: bool = True, max_length: int = 512, batch_size: int = 20, cache_dir: Optional[Path] = None):
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer

        self.torch = torch
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if device == "auto" else device
        self.max_length, self.batch_size = max_length, batch_size
        cache = str(cache_dir) if cache_dir else None
        self.tokenizer = AutoTokenizer.from_pretrained(model, cache_dir=cache)
        dtype = torch.float16 if fp16 and self.device == "cuda" else torch.float32
        self.model = AutoModelForSequenceClassification.from_pretrained(model, cache_dir=cache, dtype=dtype).to(self.device).eval()

    def score(self, question: str, texts: Sequence[str]) -> List[float]:
        out: List[float] = []
        with self.torch.inference_mode():
            for s in range(0, len(texts), self.batch_size):
                part = list(texts[s : s + self.batch_size])
                enc = self.tokenizer([question] * len(part), part, padding=True, truncation=True, max_length=self.max_length, return_tensors="pt").to(self.device)
                logits = self.model(**enc).logits.view(-1).float().cpu().tolist()
                out.extend(1.0 / (1.0 + math.exp(-x)) for x in logits)
        return out


_BGE: Dict[Tuple, BgeReranker] = {}


def get_bge(model: str, device: str, fp16: bool, max_length: int, batch_size: int, cache_dir: Optional[Path]) -> BgeReranker:
    """Load once per config; the model sits on the GPU so it is shared between calls."""
    key = (model, device, fp16, max_length, batch_size, str(cache_dir))
    if key not in _BGE:
        _BGE[key] = BgeReranker(model, device, fp16, max_length, batch_size, cache_dir)
    return _BGE[key]


def rerank(method: str, q: List[str], chunks: Sequence[Chunk], first_stage: Sequence[float], *, question: str = "", bge: Optional[BgeReranker] = None) -> List[float]:
    if method == "bge":
        if bge is None:
            raise ValueError("method bge cần truyền bge=BgeReranker")
        # Text fed in is the same as the dense step: before + quote + after.
        return bge.score(question, [c.text for c in chunks])
    if method != "heuristic":
        raise ValueError(f"rerank method chưa hỗ trợ: {method}")
    top = max(first_stage) if first_stage and max(first_stage) > 0 else 1.0
    return [heuristic_score(q, c, s / top) for c, s in zip(chunks, first_stage)]
