"""Chunk the PDFs in data/raw/ into a JSONL chunk store (K6).

Usage: python -I scripts/ingest_pdf.py [--raw data/raw] [--out data/corpus/csdl_raw.jsonl]
Each chunk is ~MIN_W..MAX_W words (≈350–500 English tokens); before/after are the neighboring context.
Does not overwrite an existing output file (use --force).
"""

import argparse
import json
import re
import sys
from pathlib import Path

import pymupdf

MIN_W, MAX_W, CTX_W = 260, 360, 40
ROOT = Path(__file__).resolve().parents[2]


def clean(t: str) -> str:
    t = t.replace(" ", " ").replace("\xa0", " ")
    t = re.sub(r"^[q§•▪]\s+", "", t, flags=re.M)  # slide bullet symbols
    return re.sub(r"\s+", " ", t).strip()


def title_of(stem: str) -> str:
    m = re.match(r"Chapter(\d+)(?:_session(\d+)|_(\w+))?", stem)
    if not m:
        return stem
    return f"Chương {m[1]}" + (f", phần {m[2]}" if m[2] else f" ({m[3]})" if m[3] else "")


def chunk_pdf(path: Path):
    words, pages = [], []  # words and page of each word
    with pymupdf.open(path) as d:
        for i, pg in enumerate(d, 1):
            for w in clean(pg.get_text()).split():
                words.append(w)
                pages.append(i)
    out, i = [], 0
    while i < len(words):
        j = min(i + MAX_W, len(words))
        if len(words) - j < MIN_W // 2:  # tail too short → merge into this chunk
            j = len(words)
        else:  # try to cut at the end of a sentence within MIN_W..MAX_W
            for k in range(j, i + MIN_W, -1):
                if words[k - 1].endswith((".", "?", ":", ";")):
                    j = k
                    break
        out.append((i, j))
        i = j
    for n, (a, b) in enumerate(out):
        p1, p2 = pages[a], pages[b - 1]
        yield {
            "before": " ".join(words[max(0, a - CTX_W):a]),
            "quote": " ".join(words[a:b]),
            "after": " ".join(words[b:b + CTX_W]),
            "page": f"tr.{p1}" if p1 == p2 else f"tr.{p1}–{p2}",
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default=str(ROOT / "data" / "raw"))
    ap.add_argument("--out", default=str(ROOT / "data" / "corpus" / "csdl_raw.jsonl"))
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    out = Path(a.out)
    if out.exists() and not a.force:
        sys.exit(f"{out} đã tồn tại; dùng --force để ghi đè")
    rows = []
    for pdf in sorted(Path(a.raw).glob("*.pdf")):
        for k, c in enumerate(chunk_pdf(pdf), 1):
            rows.append({"id": f"{pdf.stem}-{k:03d}", "owner": "u-tung", "course": "csdl",
                         "kind": "course", "doc": pdf.name, "section": title_of(pdf.stem), **c})
    with out.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    ws = [len(r["quote"].split()) for r in rows]
    print(f"{len(rows)} đoạn -> {out}; từ/đoạn min {min(ws)} max {max(ws)} TB {sum(ws)//len(ws)}")


if __name__ == "__main__":
    main()
