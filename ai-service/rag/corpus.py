"""Load the chunk store from data/corpus/*.jsonl — shared by the app and the A/B experiments."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import List

from .text import content_tokens


@dataclass
class Chunk:
    id: str
    owner: str
    course: str
    kind: str  # course | own_work (the user's own work is not a trusted source, RAG-05)
    doc: str
    page: str
    section: str
    before: str
    quote: str
    after: str
    text: str = ""
    tokens: List[str] = field(default_factory=list)
    quote_tokens: List[str] = field(default_factory=list)


def chunk_from_row(row: dict) -> Chunk:
    c = Chunk(**row)
    c.text = " ".join(x for x in (c.before, c.quote, c.after) if x)
    c.tokens = content_tokens(c.text)
    c.quote_tokens = content_tokens(c.quote)
    return c


def load_corpus(path: Path) -> List[Chunk]:
    with path.open(encoding="utf-8") as f:
        return [chunk_from_row(json.loads(line)) for line in f if line.strip()]


def corpus_hash(chunks: List[Chunk]) -> str:
    """Content hash of the store, used for the embedding cache and recorded in run_id (NFR-09, NFR-10)."""
    h = hashlib.sha256()
    for c in chunks:
        h.update(f"{c.id}\x00{c.text}\n".encode("utf-8"))
    return h.hexdigest()[:12]
