"""Exact page and passage behind each citation.

A chunk spans up to ~12 slides ("tr.17–28"), too wide to check a claim. For every cited (point, chunk) pair this picks the one
page (or ~60-word passage when there is no PDF) closest to the point, by cosine of the BGE-M3 vectors already loaded for retrieval.
It only tells the reader where to look: it never changes the answer, the cited chunks or their order.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from .glossary import NAMES, _plain, terms_in

MIN_PAGE_WORDS = 8  # a title-only slide is rarely the evidence
WINDOW_WORDS = 60
MAX_TEXT_CHARS = 600
_TAG = re.compile(r"\[(S\d+)\]")
_CONTENTS = re.compile(r"^\W*(?:\d+\W+)?(?:table of contents|contents|outline|agenda|objectives|mục lục|nội dung(?: chính| bài học)?|mục tiêu)\b", re.I)
NAMED_BONUS = 0.25  # cosines of pages of one passage lie within about 0.1–0.2 of each other
CONTENTS_PENALTY = 0.5  # below any page with some content


@dataclass(frozen=True)
class Passage:
    page: Optional[int]
    text: str


def page_range(label: str) -> Optional[Tuple[int, int]]:
    """"tr.17–28" → (17, 28); "tr.5" → (5, 5); "" → None."""
    nums = [int(x) for x in re.findall(r"\d+", label or "")]
    return (nums[0], nums[-1]) if nums else None


def norm(text: str) -> str:
    """Lowercase words only: the same text compares equal across line breaks, punctuation and bullets."""
    return " ".join(re.findall(r"\w+", (text or "").lower()))


class PageTexts:
    """Text of every page of a PDF, cached by path and modification time. Use it on the main thread only (PyMuPDF is not thread-safe)."""

    def __init__(self, limit: int = 40):
        self._cache: Dict[Tuple[str, int], List[str]] = {}
        self._limit = limit

    def get(self, path: Optional[Path]) -> List[str]:
        if path is None:
            return []
        key = (str(path), path.stat().st_mtime_ns)
        if key not in self._cache:
            import pymupdf

            with pymupdf.open(path) as pdf:
                pages = [re.sub(r"\s+", " ", p.get_text()).strip() for p in pdf]
            if len(self._cache) >= self._limit:
                self._cache.pop(next(iter(self._cache)))
            self._cache[key] = pages
        return self._cache[key]


def passages_of(quote: str, page_label: str, pages: Sequence[str]) -> List[Passage]:
    span = page_range(page_label)
    if pages and span:
        got = [Passage(n, pages[n - 1]) for n in range(span[0], min(span[1], len(pages)) + 1) if pages[n - 1]]
        rich = [p for p in got if len(p.text.split()) >= MIN_PAGE_WORDS]
        if rich or got:
            return rich or got
    words = quote.split()
    only = span[0] if span and span[0] == span[1] else None
    return [Passage(only, " ".join(words[a:a + WINDOW_WORDS])) for a in range(0, max(1, len(words)), WINDOW_WORDS)]


def find_page(excerpt: str, page_label: str, pages: Sequence[str]) -> Optional[int]:
    """Page whose text contains the excerpt word for word (used by the quiz, where the excerpt is verbatim)."""
    span = page_range(page_label)
    if not span:
        return None
    if span[0] == span[1]:
        return span[0]
    want = norm(excerpt)
    for n in range(span[0], min(span[1], len(pages)) + 1):
        if want and want in norm(pages[n - 1]):
            return n
    return None


class FocusFinder:
    def __init__(self, encode: Callable[[Sequence[str]], np.ndarray], limit: int = 4000):
        self.encode = encode
        self._vec: Dict[str, np.ndarray] = {}
        self._limit = limit

    def _vectors(self, texts: Sequence[str]) -> np.ndarray:
        missing = [t for t in dict.fromkeys(texts) if t not in self._vec]
        if len(self._vec) + len(missing) > self._limit:
            self._vec.clear()
            missing = list(dict.fromkeys(texts))
        if missing:
            for t, v in zip(missing, self.encode(missing)):
                self._vec[t] = v
        return np.stack([self._vec[t] for t in texts])

    def best(self, claim: str, passages: Sequence[Passage]) -> Passage:
        if len(passages) == 1:
            return passages[0]
        texts = [p.text[:1500] for p in passages]
        vecs = self._vectors([claim, *texts])
        return passages[int(np.argmax(vecs[1:] @ vecs[0] + self._named(claim, passages)))]

    @staticmethod
    def _named(claim: str, passages: Sequence[Passage]) -> np.ndarray:
        """Closeness alone opened the 1NF page for a point on 3NF. Pages that carry the names and terms of the claim come first
        (the fewer pages have one, the more it counts), contents pages last."""
        low = [" " + norm(p.text) + " " for p in passages]
        flat = [" " + _plain(p.text) + " " for p in passages]
        rows = [[f" {w.lower()} " in t for t in low] for w in dict.fromkeys(NAMES.findall(claim))]
        for vi, en in terms_in(claim):
            words = f" {_plain(en)}"  # also the plural
            rows.append([words in f or f" {vi} " in f for f in flat])
        extra = np.array([-CONTENTS_PENALTY if _CONTENTS.match(p.text) else 0.0 for p in passages])
        found = np.array([r for r in rows if any(r) and not all(r)], dtype=float)
        if len(found):
            weight = 1.0 - found.mean(axis=1)
            extra = extra + NAMED_BONUS * (weight @ found) / weight.sum()
        return extra


def _public(p: Passage) -> Dict[str, Any]:
    text = p.text if len(p.text) <= MAX_TEXT_CHARS else p.text[:MAX_TEXT_CHARS].rsplit(" ", 1)[0] + "…"
    return {"page": p.page, "text": text}


def add_focus(out: Dict[str, Any], question: str, finder: FocusFinder, pages_of: Callable[[str], Sequence[str]]) -> Dict[str, Any]:
    """Add `focus` {page, text} to every source, and `focus` {tag: {page, text}} to every point of a structured answer."""
    by_tag = {s["tag"]: passages_of(s["quote"], s["page"], pages_of(s["doc"])) for s in out["sources"]}
    points = out.get("points") or []
    first: Dict[str, Dict[str, Any]] = {}
    for pt in points:
        pt["focus"] = {t: _public(finder.best(pt["text"], by_tag[t])) for t in pt["cite"] if t in by_tag}
        for t, f in pt["focus"].items():
            first.setdefault(t, f)
    if not points:  # free text with inline tags ("Giải thích kỹ hơn"): the claim is the sentence holding the tag
        for sentence in re.split(r"(?<=[.!?])\s+(?!\[S)", out["answer"]):
            for t in _TAG.findall(sentence):
                if t in by_tag and t not in first:
                    first[t] = _public(finder.best(_TAG.sub("", sentence).strip() or question, by_tag[t]))
    for s in out["sources"]:
        s["focus"] = first.get(s["tag"]) or _public(finder.best(question, by_tag[s["tag"]]))
    return out
