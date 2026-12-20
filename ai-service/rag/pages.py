"""Original PDF files and page images for the Study Corner (slide viewer).

Uploaded PDFs are kept as files so a page can be rendered as a PNG later (PyMuPDF, no extra dependency).
Documents of the base corpus are read from data/raw/ when their file is there. Only NestJS calls this (never the browser):
`owner` comes from the login session, so one student can never get another student's file.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Optional

MAX_RENDER_WIDTH = 1600
MIN_RENDER_WIDTH = 320


class PageStore:
    def __init__(self, files_dir: Path, raw_dir: Path):
        self.files_dir = Path(files_dir)
        self.raw_dir = Path(raw_dir)

    def _key(self, owner: str, course: str, doc: str) -> str:
        return hashlib.sha256(f"{owner}\0{course}\0{doc}".encode("utf-8")).hexdigest()[:40] + ".pdf"

    def save(self, owner: str, course: str, doc: str, data: bytes) -> None:
        """Keep the original of an uploaded PDF (other formats have no page images)."""
        if not doc.lower().endswith(".pdf"):
            return
        self.files_dir.mkdir(parents=True, exist_ok=True)
        (self.files_dir / self._key(owner, course, doc)).write_bytes(data)

    def remove(self, owner: str, course: str, doc: str) -> None:
        (self.files_dir / self._key(owner, course, doc)).unlink(missing_ok=True)

    def find(self, owner: str, course: str, doc: str, in_base_corpus: bool) -> Optional[Path]:
        stored = self.files_dir / self._key(owner, course, doc)
        if stored.is_file():
            return stored
        if in_base_corpus:
            raw = self.raw_dir / Path(doc).name  # Path(...).name: never leave the folder
            if raw.is_file() and raw.suffix.lower() == ".pdf":
                return raw
        return None

    @staticmethod
    def count(path: Path) -> int:
        import pymupdf

        with pymupdf.open(path) as pdf:
            return pdf.page_count

    @staticmethod
    def render(path: Path, page: int, width: int = 1100) -> bytes:
        """PNG of page `page` (1-based). Raises IndexError for a page that does not exist."""
        import pymupdf

        width = max(MIN_RENDER_WIDTH, min(MAX_RENDER_WIDTH, width))
        with pymupdf.open(path) as pdf:
            if page < 1 or page > pdf.page_count:
                raise IndexError(page)
            p = pdf[page - 1]
            zoom = width / max(1.0, p.rect.width)
            return p.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False).tobytes("png")
