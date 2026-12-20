"""Dense branch: BGE-M3 (normalized CLS vector) + inner-product index.

VectorIndex currently searches exactly with numpy, giving the same results as FAISS IndexFlatIP (the SDD chose FAISS);
once faiss-cpu has a build for Python 3.15, only this class needs replacing.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import List, Optional, Sequence

import numpy as np

# transformers 5.x loads weights with a thread pool; on Python 3.15 + torch 2.14 this causes a segfault.
# Load sequentially (~1 s slower with BGE-M3) for stable operation.
os.environ.setdefault("HF_DEACTIVATE_ASYNC_LOAD", "1")
# Windows does not enable symlinks: the HF cache still works (copies files instead of linking), suppress the repeated warning.
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

log = logging.getLogger("rag.dense")


class DenseEncoder:
    """Encode sentences with BGE-M3 via transformers: dense = [CLS] token vector, L2-normalized."""

    def __init__(self, model: str, device: str = "auto", fp16: bool = True, max_length: int = 512, batch_size: int = 8, cache_dir: Optional[Path] = None):
        import torch
        from transformers import AutoModel, AutoTokenizer

        self.torch = torch
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if device == "auto" else device
        self.max_length, self.batch_size, self.model_name = max_length, batch_size, model
        cache = str(cache_dir) if cache_dir else None
        self.tokenizer = AutoTokenizer.from_pretrained(model, cache_dir=cache)
        dtype = torch.float16 if fp16 and self.device == "cuda" else torch.float32
        self.model = AutoModel.from_pretrained(model, cache_dir=cache, dtype=dtype).to(self.device).eval()
        log.info("dense encoder %s on %s (%s)", model, self.device, dtype)

    def encode(self, texts: Sequence[str]) -> np.ndarray:
        out: List[np.ndarray] = []
        with self.torch.inference_mode():
            for s in range(0, len(texts), self.batch_size):
                batch = self.tokenizer(list(texts[s : s + self.batch_size]), padding=True, truncation=True, max_length=self.max_length, return_tensors="pt").to(self.device)
                cls = self.model(**batch).last_hidden_state[:, 0]
                cls = self.torch.nn.functional.normalize(cls.float(), dim=-1)
                out.append(cls.cpu().numpy())
        return np.concatenate(out, axis=0) if out else np.zeros((0, 1), dtype=np.float32)


class VectorIndex:
    """Inner-product index on normalized vectors (equivalent to cosine)."""

    def __init__(self, vectors: np.ndarray):
        self.vectors = vectors.astype(np.float32)

    def scores(self, query: np.ndarray, ids: Sequence[int]) -> np.ndarray:
        # Only score chunks that passed the user + course filter (filter before ranking, RAG-01).
        return self.vectors[list(ids)] @ query.astype(np.float32)


def load_or_encode(encoder: DenseEncoder, texts: Sequence[str], cache_file: Path) -> np.ndarray:
    """Embedding cache keyed by the store hash + model name so reruns do not re-encode (NFR-10)."""
    if cache_file.exists():
        vecs = np.load(cache_file)
        if vecs.shape[0] == len(texts):
            return vecs
    vecs = encoder.encode(texts)
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    np.save(cache_file, vecs)
    return vecs
