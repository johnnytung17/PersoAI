"""Documents of the base corpus (cfg.corpus), for the backend to sync the built-in documents of a course.

The base corpus is built offline from data/raw/ (python -m rag.ingest build). Its chunks are shared by every
account of their course (see AppRagPipeline in main.py). This module only reports what is there:
- one entry per (course, doc) of the base corpus, with its chunk count and whether the original PDF is in data/raw/
  (needed to show its pages in the Study Corner), plus its page count when it is;
- the PDFs of data/raw/ that are not in the base corpus (not chunked yet, so not usable for Q&A).
Kept outside rag/ on purpose: rag/*.py is locked by sha256 for the experiments (experiments/locked-config.json).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional


def base_documents(chunks: Iterable[Any], raw_dir: Path, count_pages: Callable[[Path], int]) -> Dict[str, List[Dict[str, Any]]]:
    raw_dir = Path(raw_dir)
    counts: Dict[tuple, int] = {}
    for c in chunks:
        key = (c.course, c.doc)
        counts[key] = counts.get(key, 0) + 1

    documents = []
    for (course, doc), n in sorted(counts.items()):
        path = raw_dir / Path(doc).name  # Path(...).name: never leave the folder
        has_file = path.suffix.lower() == ".pdf" and path.is_file()
        pages: Optional[int] = None
        if has_file:
            try:
                pages = count_pages(path)
            except Exception:  # a damaged PDF: the chunks still work, the slides cannot be shown
                has_file = False
        documents.append({"course": course, "doc": doc, "chunks": n, "has_file": has_file, "pages": pages})

    in_corpus = {doc for _, doc in counts}
    raw_only = sorted(p.name for p in raw_dir.glob("*.pdf") if p.name not in in_corpus) if raw_dir.is_dir() else []
    return {"documents": documents, "raw_only": raw_only}
