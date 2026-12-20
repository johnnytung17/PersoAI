"""Ingest documents (PDF / DOCX / TXT) into chunks for retrieval (K6; CRS-02, CRS-03).

- Each chunk is 350–500 tokens long (counted with the BGE-M3 tokenizer), adjacent chunks overlap by 50–80 tokens,
  preferring to cut at sentence ends; page numbers and sections are kept.
- PDF without a text layer (scanned image) → `NoTextError`: "Không tìm thấy văn bản…".
- DOCX is read with zipfile + standard XML (no python-docx needed); sections come from Heading/Title style paragraphs.
- Index by (owner, course): every chunk carries owner and course; `RagPipeline.retrieve` filters on these two fields.
- Deleting a document: remove the chunks of (owner, course, doc), then `RagPipeline.reload` rebuilds BM25 and vectors.

Command line usage (from the ai-service directory):
    python -m rag.ingest build --owner u-tung --course csdl            # data/raw → data/corpus/chunks-v1.jsonl
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
import threading
import zipfile
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple
from xml.etree import ElementTree as ET

from .config import ROOT
from .text import strip_accents

MIN_TOKENS, MAX_TOKENS = 350, 500
OVERLAP_MIN, OVERLAP_MAX = 50, 80
CONTEXT_WORDS = 12  # before/after shown; keep small so before+quote+after still roughly fits BGE-M3's 512 tokens
MIN_TOTAL_WORDS = 20  # fewer than this counts as no text
MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_DOCX_XML_BYTES = 50 * 1024 * 1024
SUPPORTED = (".pdf", ".docx", ".txt")
SENTENCE_END = (".", "?", "!", ":", ";", "…")
NO_TEXT_MESSAGE = "Không tìm thấy văn bản trong tài liệu (có thể là PDF quét ảnh). Hãy dùng bản có lớp chữ."

TokenCounter = Callable[[Sequence[str]], List[int]]


class IngestError(ValueError):
    """The document could not be ingested."""


class NoTextError(IngestError):
    """No text to extract (e.g. a scanned-image PDF)."""


class UnsupportedFormat(IngestError):
    """File format not supported yet."""


@dataclass
class Segment:
    text: str
    page: Optional[int]  # None for TXT/DOCX (no fixed page number)
    section: str


# ----------------------------------------------------------------- token counting
def tokenizer_counter(tokenizer: Any) -> TokenCounter:
    """Count tokens per word with the HF tokenizer (per-word totals are calibrated against whole-sentence counts with BGE-M3's SentencePiece)."""

    def count(words: Sequence[str]) -> List[int]:
        if not words:
            return []
        ids = tokenizer(list(words), add_special_tokens=False)["input_ids"]
        return [max(1, len(x)) for x in ids]

    return count


def load_bge_counter(cache_dir: Path = ROOT / "data" / "models", model: str = "BAAI/bge-m3") -> TokenCounter:
    """Load the BGE-M3 tokenizer from the local cache (no network download); takes about half a minute the first time."""
    from transformers import AutoTokenizer

    return tokenizer_counter(AutoTokenizer.from_pretrained(model, cache_dir=str(cache_dir), local_files_only=True))


# ----------------------------------------------------------------- text extraction
def clean(text: str) -> str:
    text = text.replace(" ", " ").replace("\xa0", " ")
    text = re.sub(r"^[q§•▪]\s+", "", text, flags=re.M)  # slide bullet symbols (Wingdings font)
    return re.sub(r"\s+", " ", text).strip()


def title_of(stem: str) -> str:
    m = re.match(r"Chapter(\d+)(?:_session(\d+)|_(\w+))?", stem)
    if not m:
        return stem
    return f"Chương {m[1]}" + (f", phần {m[2]}" if m[2] else f" ({m[3]})" if m[3] else "")


def _section_for_page(toc: List[List[Any]], page: int) -> str:
    best = ""
    for _lvl, title, p in toc:
        if p <= page:
            best = str(title).strip()
        else:
            break
    return best


def extract_pdf(data: bytes, stem: str) -> List[Segment]:
    import pymupdf

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:  # pymupdf raises many kinds of errors for corrupt files
        raise IngestError(f"không mở được PDF: {e}") from e
    with doc:
        if doc.needs_pass:
            raise IngestError("PDF có mật khẩu")
        toc = doc.get_toc()
        fallback = title_of(stem)
        return [Segment(clean(pg.get_text()), i, _section_for_page(toc, i) or fallback) for i, pg in enumerate(doc, 1)]


_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def extract_docx(data: bytes, stem: str) -> List[Segment]:
    import io

    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            info = z.getinfo("word/document.xml")
            if info.file_size > MAX_DOCX_XML_BYTES:
                raise IngestError("DOCX quá lớn")
            xml = z.read(info)
    except (zipfile.BadZipFile, KeyError) as e:
        raise IngestError("không phải file DOCX hợp lệ") from e
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as e:
        raise IngestError(f"XML của DOCX hỏng: {e}") from e
    segs: List[Segment] = []
    section = stem
    for p in root.iter(f"{_W}p"):
        style = p.find(f"{_W}pPr/{_W}pStyle")
        style_id = style.get(f"{_W}val", "") if style is not None else ""
        parts: List[str] = []
        for el in p.iter():
            if el.tag == f"{_W}t" and el.text:
                parts.append(el.text)
            elif el.tag in (f"{_W}tab", f"{_W}br"):
                parts.append(" ")
        text = clean("".join(parts))
        if not text:
            continue
        if re.match(r"(?i)^(heading\s*\d+|title)$", style_id):
            section = text
        segs.append(Segment(text, None, section))
    return segs


def extract_txt(data: bytes, stem: str) -> List[Segment]:
    for enc in ("utf-8-sig", "cp1258"):
        try:
            return [Segment(clean(data.decode(enc)), None, stem)]
        except UnicodeDecodeError:
            continue
    raise IngestError("không đọc được mã hoá của file TXT")


def extract(filename: str, data: bytes) -> Tuple[List[Segment], List[str]]:
    """Return (paragraphs by page/section, warnings). Raises IngestError / NoTextError / UnsupportedFormat."""
    name = Path(filename).name
    ext = Path(name).suffix.lower()
    if ext not in SUPPORTED:
        raise UnsupportedFormat(f"chưa hỗ trợ định dạng {ext or '(không có đuôi)'}; chỉ nhận {', '.join(SUPPORTED)}")
    if len(data) > MAX_FILE_BYTES:
        raise IngestError(f"file lớn hơn {MAX_FILE_BYTES // (1024 * 1024)} MB")
    stem = Path(name).stem
    segs = {".pdf": extract_pdf, ".docx": extract_docx, ".txt": extract_txt}[ext](data, stem)
    total = sum(len(s.text.split()) for s in segs)
    if total < MIN_TOTAL_WORDS:
        raise NoTextError(NO_TEXT_MESSAGE)
    warnings: List[str] = []
    if ext == ".pdf":
        empty = sum(1 for s in segs if not s.text)
        if empty:
            warnings.append(f"{empty}/{len(segs)} trang không có văn bản (có thể là ảnh)")
    return segs, warnings


# ----------------------------------------------------------------- chunking
def plan_chunks(
    counts: Sequence[int],
    ends: Sequence[bool],
    *,
    min_tokens: int = MIN_TOKENS,
    max_tokens: int = MAX_TOKENS,
    ov_min: int = OVERLAP_MIN,
    ov_max: int = OVERLAP_MAX,
) -> List[Tuple[int, int]]:
    """Split the word sequence (each word has `counts[i]` tokens; `ends[i]` = word i ends a sentence) into ranges [a, b).

    Every chunk except the last is min_tokens..max_tokens long (cut at a sentence end if one falls in that range); the next chunk starts
    by stepping back to overlap ov_min..ov_max tokens (preferring to start at a sentence start). Text shorter than min_tokens yields exactly one chunk.
    """
    n = len(counts)
    if n == 0:
        return []
    cum = [0]
    for c in counts:
        cum.append(cum[-1] + c)
    spans: List[Tuple[int, int]] = []
    start = 0
    while True:
        if cum[n] - cum[start] <= max_tokens:
            spans.append((start, n))
            return spans
        hi = max(bisect_right(cum, cum[start] + max_tokens) - 1, start + 1)
        lo = max(bisect_left(cum, cum[start] + min_tokens), start + 1)
        end = hi
        for e in range(hi, lo - 1, -1):
            if ends[e - 1]:
                end = e
                break
        spans.append((start, end))
        target = cum[end] - (ov_min + ov_max) // 2
        cands = [s for s in range(start + 1, end) if ov_min <= cum[end] - cum[s] <= ov_max]
        if cands:
            pool = [s for s in cands if ends[s - 1]] or cands
            start = min(pool, key=lambda s: abs(cum[s] - target))
        else:
            start = min(max(bisect_left(cum, target), start + 1), end)


def _slug(name: str) -> str:
    stem = re.sub(r"[^a-z0-9]+", "-", strip_accents(Path(name).stem)).strip("-")[:40] or "doc"
    return f"{stem}-{hashlib.sha1(name.encode('utf-8')).hexdigest()[:6]}"


def build_rows(filename: str, owner: str, course: str, kind: str, segments: List[Segment], counter: TokenCounter) -> List[Dict[str, Any]]:
    words: List[str] = []
    pages: List[Optional[int]] = []
    sections: List[str] = []
    for s in segments:
        for w in s.text.split():
            words.append(w)
            pages.append(s.page)
            sections.append(s.section)
    counts = counter(words)
    ends = [w.endswith(SENTENCE_END) for w in words]
    doc = Path(filename).name
    slug = _slug(doc)
    rows: List[Dict[str, Any]] = []
    for k, (a, b) in enumerate(plan_chunks(counts, ends), 1):
        p1, p2 = pages[a], pages[b - 1]
        page = "" if p1 is None else (f"tr.{p1}" if p1 == p2 else f"tr.{p1}–{p2}")
        rows.append({
            "id": f"{owner}.{course}.{slug}.{k:03d}",
            "owner": owner, "course": course, "kind": kind, "doc": doc,
            "page": page, "section": sections[a],
            "before": " ".join(words[max(0, a - CONTEXT_WORDS):a]),
            "quote": " ".join(words[a:b]),
            "after": " ".join(words[b:b + CONTEXT_WORDS]),
        })
    return rows


def ingest_bytes(filename: str, data: bytes, owner: str, course: str, counter: TokenCounter, kind: str = "course") -> Tuple[List[Dict[str, Any]], List[str]]:
    segs, warnings = extract(filename, data)
    return build_rows(filename, owner, course, kind, segs, counter), warnings


# ----------------------------------------------------------------- chunk store of user uploads
class ChunkStore:
    """JSONL file holding the chunks uploaded by users. Written atomically (temp file then replace)."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self._lock = threading.Lock()

    def rows(self) -> List[Dict[str, Any]]:
        if not self.path.exists():
            return []
        with self.path.open(encoding="utf-8") as f:
            return [json.loads(line) for line in f if line.strip()]

    def _write(self, rows: List[Dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
                for r in rows:
                    f.write(json.dumps(r, ensure_ascii=False) + "\n")
            os.replace(tmp, self.path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    @staticmethod
    def _same(r: Dict[str, Any], owner: str, course: str, doc: str) -> bool:
        return r["owner"] == owner and r["course"] == course and r["doc"] == doc

    def replace_document(self, owner: str, course: str, doc: str, new_rows: List[Dict[str, Any]]) -> None:
        with self._lock:
            kept = [r for r in self.rows() if not self._same(r, owner, course, doc)]
            self._write(kept + new_rows)

    def remove_document(self, owner: str, course: str, doc: str) -> int:
        with self._lock:
            rows = self.rows()
            kept = [r for r in rows if not self._same(r, owner, course, doc)]
            if len(kept) != len(rows):
                self._write(kept)
            return len(rows) - len(kept)

    def documents(self, owner: str, course: str) -> List[Dict[str, Any]]:
        counts: Dict[str, int] = {}
        for r in self.rows():
            if r["owner"] == owner and r["course"] == course:
                counts[r["doc"]] = counts.get(r["doc"], 0) + 1
        return [{"doc": d, "chunks": n} for d, n in sorted(counts.items())]


class IngestService:
    """Ingest / delete / list documents and rebuild the `RagPipeline` index after every change."""

    def __init__(self, pipeline: Any, store: ChunkStore, counter: TokenCounter):
        self.pipeline, self.store, self.counter = pipeline, store, counter
        self.base = list(pipeline.chunks)  # base corpus (cfg.corpus), not deletable through the API
        self.refresh()

    def refresh(self) -> None:
        from .corpus import chunk_from_row

        self.pipeline.reload(self.base + [chunk_from_row(r) for r in self.store.rows()])

    def ingest(self, owner: str, course: str, filename: str, data: bytes, kind: str = "course") -> Dict[str, Any]:
        rows, warnings = ingest_bytes(filename, data, owner, course, self.counter, kind)
        self.store.replace_document(owner, course, Path(filename).name, rows)
        self.refresh()
        return {"doc": Path(filename).name, "chunks": len(rows), "warnings": warnings}

    def delete(self, owner: str, course: str, doc: str) -> Dict[str, Any]:
        removed = self.store.remove_document(owner, course, doc)
        if removed:
            self.refresh()
        return {"doc": doc, "removed": removed}

    def documents(self, owner: str, course: str) -> List[Dict[str, Any]]:
        return self.store.documents(owner, course)


# ----------------------------------------------------------------- command line
def build_corpus(raw: Path, out: Path, owner: str, course: str, kind: str, counter: TokenCounter, force: bool) -> Tuple[int, List[str]]:
    if out.exists() and not force:
        raise SystemExit(f"{out} đã tồn tại; dùng --force để ghi đè")
    files = sorted(p for p in raw.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED)
    if not files:
        raise SystemExit(f"không có file {'/'.join(SUPPORTED)} trong {raw}")
    rows: List[Dict[str, Any]] = []
    problems: List[str] = []
    for p in files:
        try:
            r, warns = ingest_bytes(p.name, p.read_bytes(), owner, course, counter, kind)
        except IngestError as e:
            problems.append(f"{p.name}: {e}")
            continue
        rows.extend(r)
        problems.extend(f"{p.name}: {w}" for w in warns)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return len(rows), problems


def main(argv: Optional[Sequence[str]] = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="chia mọi file trong --raw thành một file JSONL")
    b.add_argument("--raw", default=str(ROOT / "data" / "raw"))
    b.add_argument("--out", default=str(ROOT / "data" / "corpus" / "chunks-v1.jsonl"))
    b.add_argument("--owner", required=True)
    b.add_argument("--course", default="csdl")
    b.add_argument("--kind", default="course", choices=["course", "own_work"])
    b.add_argument("--force", action="store_true")
    a = ap.parse_args(argv)
    counter = load_bge_counter()
    n, problems = build_corpus(Path(a.raw), Path(a.out), a.owner, a.course, a.kind, counter, a.force)
    print(f"{n} đoạn -> {a.out}")
    for p in problems:
        print("  !", p, file=sys.stderr)


if __name__ == "__main__":
    main()
