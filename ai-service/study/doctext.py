"""Plain text lines of an uploaded question bank (PDF with a text layer, DOCX or TXT), line breaks kept.

The question parser in NestJS (`backend/src/study/question-bank.ts`) works on these lines. Unlike `rag.ingest`, which
joins everything into paragraphs for retrieval, this keeps one line per line so "A. ..." / "Đáp án: B" stay recognisable.
No LLM and no model is used here.
"""
from __future__ import annotations

import re
import zipfile
from pathlib import Path
from typing import List, Tuple
from xml.etree import ElementTree as ET

from rag.ingest import MAX_DOCX_XML_BYTES, MAX_FILE_BYTES, NO_TEXT_MESSAGE, IngestError, NoTextError, UnsupportedFormat

SUPPORTED = (".pdf", ".docx", ".txt")
MAX_LINES = 20000
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _tidy(line: str) -> str:
    line = line.replace("\u00ad", "").replace("\xa0", " ").replace("\u200b", "")
    return re.sub(r"[ \t]+", " ", line).strip()


def _pdf(data: bytes) -> Tuple[List[str], List[str]]:
    import pymupdf

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:  # pymupdf raises many kinds of errors for corrupt files
        raise IngestError(f"không mở được PDF: {e}") from e
    lines: List[str] = []
    with doc:
        if doc.needs_pass:
            raise IngestError("PDF có mật khẩu")
        empty = 0
        for page in doc:
            text = page.get_text()
            if not text.strip():
                empty += 1
            lines += text.splitlines()
        warnings = [f"{empty}/{len(doc)} trang không có văn bản (có thể là ảnh)"] if empty else []
    return lines, warnings


def _docx(data: bytes) -> Tuple[List[str], List[str]]:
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
    lines: List[str] = []
    for p in root.iter(f"{_W}p"):  # one paragraph per line; a soft line break inside one also starts a new line
        cur: List[str] = []
        for el in p.iter():
            if el.tag == f"{_W}t" and el.text:
                cur.append(el.text)
            elif el.tag == f"{_W}tab":
                cur.append(" ")
            elif el.tag == f"{_W}br":
                lines.append("".join(cur))
                cur = []
        lines.append("".join(cur))
    return lines, []


def _txt(data: bytes) -> Tuple[List[str], List[str]]:
    for enc in ("utf-8-sig", "cp1258"):
        try:
            return data.decode(enc).splitlines(), []
        except UnicodeDecodeError:
            continue
    raise IngestError("không đọc được mã hoá của file TXT")


def lines_of(filename: str, data: bytes) -> Tuple[List[str], List[str]]:
    """Return (non-empty lines, warnings). Raises IngestError / NoTextError / UnsupportedFormat."""
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED:
        raise UnsupportedFormat(f"chưa hỗ trợ định dạng {ext or '(không có đuôi)'}; chỉ nhận {', '.join(SUPPORTED)}")
    if len(data) > MAX_FILE_BYTES:
        raise IngestError(f"file lớn hơn {MAX_FILE_BYTES // (1024 * 1024)} MB")
    raw, warnings = {".pdf": _pdf, ".docx": _docx, ".txt": _txt}[ext](data)
    lines = [t for t in (_tidy(x) for x in raw) if t]
    if sum(len(t.split()) for t in lines) < 10:
        raise NoTextError(NO_TEXT_MESSAGE)
    if len(lines) > MAX_LINES:
        raise IngestError(f"file quá dài (hơn {MAX_LINES} dòng)")
    return lines, warnings
