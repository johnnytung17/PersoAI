"""K6 tests: ingest PDF/DOCX/TXT, chunk by tokens, scanned PDF, delete a document then retrieval returns none of its chunks.

No BGE-M3 model needed: tokens are counted with a fake counter, retrieval uses bm25 mode.
Run from the ai-service directory:  python -m unittest tests.test_ingest -v
"""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

import pymupdf

from rag import RagConfig, RagPipeline
from rag.config import RerankCfg, RetrievalCfg
from rag.corpus import chunk_from_row
from rag.ingest import (
    MAX_FILE_BYTES,
    ChunkStore,
    IngestError,
    IngestService,
    NoTextError,
    UnsupportedFormat,
    extract,
    extract_docx,
    extract_pdf,
    ingest_bytes,
    plan_chunks,
)

ONE = lambda words: [1] * len(words)  # one token per word
VAR = lambda words: [1 + len(w) // 6 for w in words]  # tokens by word length


def words_text(n, sentence=12, prefix="w"):
    return " ".join(f"{prefix}{i}" + ("." if (i + 1) % sentence == 0 else "") for i in range(n))


def make_pdf(pages, toc=None):
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        if text:
            # insert_textbox wraps lines itself; returns a negative number if text overflows the box (the test would then miscount words)
            assert page.insert_textbox(pymupdf.Rect(40, 40, 555, 800), text, fontsize=9) >= 0
    if toc:
        doc.set_toc(toc)
    data = doc.tobytes()
    doc.close()
    return data


def make_scanned_pdf(n=2):
    doc = pymupdf.open()
    for _ in range(n):
        page = doc.new_page()
        pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 120, 120), False)
        pix.set_rect(pix.irect, (255, 255, 255))
        page.insert_image(page.rect, pixmap=pix)
    data = doc.tobytes()
    doc.close()
    return data


def make_docx(paragraphs):
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body = ""
    for style, text in paragraphs:
        ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
        body += f"<w:p>{ppr}<w:r><w:t>{text}</w:t></w:r></w:p>"
    xml = f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{ns}"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


class PlanTests(unittest.TestCase):
    def check(self, counts, ends):
        spans = plan_chunks(counts, ends)
        cum = [0]
        for c in counts:
            cum.append(cum[-1] + c)
        self.assertEqual(spans[0][0], 0)
        self.assertEqual(spans[-1][1], len(counts))
        for i, (a, b) in enumerate(spans):
            tokens = cum[b] - cum[a]
            self.assertLessEqual(tokens, 500, (i, a, b, tokens))
            if i < len(spans) - 1:
                self.assertGreaterEqual(tokens, 350, (i, a, b, tokens))
                a2, b2 = spans[i + 1]
                self.assertGreater(a2, a)
                self.assertLessEqual(a2, b)  # no gap between two chunks
                self.assertGreaterEqual(b2, b)
                overlap = cum[b] - cum[a2]
                self.assertTrue(50 <= overlap <= 80, (i, overlap))
        return spans

    def test_one_token_per_word(self):
        n = 2000
        ends = [(i + 1) % 12 == 0 for i in range(n)]
        spans = self.check([1] * n, ends)
        self.assertGreater(len(spans), 3)

    def test_variable_token_counts(self):
        words = words_text(2500).split()
        spans = self.check(VAR(words), [w.endswith(".") for w in words])
        self.assertGreater(len(spans), 3)

    def test_no_sentence_ends_still_valid(self):
        self.check([1] * 1800, [False] * 1800)

    def test_prefers_sentence_end(self):
        n = 2000
        ends = [(i + 1) % 12 == 0 for i in range(n)]
        spans = plan_chunks([1] * n, ends)
        for a, b in spans[:-1]:
            self.assertTrue(ends[b - 1], (a, b))
        starts = [a for a, _ in spans[1:]]
        self.assertTrue(all(ends[a - 1] for a in starts))  # a new chunk starts right after a sentence

    def test_short_text_single_chunk(self):
        self.assertEqual(plan_chunks([1] * 100, [False] * 100), [(0, 100)])

    def test_empty(self):
        self.assertEqual(plan_chunks([], []), [])

    def test_huge_single_word_makes_progress(self):
        counts = [1] * 100 + [900] + [1] * 400
        spans = plan_chunks(counts, [False] * len(counts))
        self.assertGreater(len(spans), 1)
        self.assertEqual(spans[-1][1], len(counts))


class ExtractTests(unittest.TestCase):
    def test_txt_utf8_bom_vietnamese(self):
        text = "Mệnh đề HAVING dùng để lọc kết quả đã gom nhóm. " * 10
        rows, warns = ingest_bytes("bai.txt", ("﻿" + text).encode("utf-8"), "u1", "csdl", ONE)
        self.assertIn("Mệnh đề HAVING", rows[0]["quote"])
        self.assertEqual(rows[0]["page"], "")
        self.assertEqual(warns, [])

    def test_txt_cp1258_fallback(self):
        # 0xF0 = "đ", 0xE0 = "à" in cp1258; this byte string is not valid UTF-8, so it must fall back to cp1258
        data = ("Phep HAVING loc nhom. " * 10).encode("ascii") + b" \xf0\xe0 "
        with self.assertRaises(UnicodeDecodeError):
            data.decode("utf-8-sig")
        rows, _ = ingest_bytes("cu.txt", data, "u1", "csdl", ONE)
        self.assertIn("HAVING", rows[0]["quote"])
        self.assertIn("đà", rows[0]["quote"])

    def test_pdf_pages_and_default_section(self):
        data = make_pdf([words_text(30, prefix=f"p{k}x") for k in (1, 2, 3)])
        rows, _ = ingest_bytes("Chapter2_session1.pdf", data, "u1", "csdl", ONE)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["page"], "tr.1–3")
        self.assertEqual(rows[0]["section"], "Chương 2, phần 1")

    def test_pdf_toc_gives_sections(self):
        data = make_pdf([words_text(30, prefix=f"p{k}x") for k in (1, 2, 3)], toc=[[1, "Giới thiệu", 1], [1, "Phép JOIN", 2]])
        segs = extract_pdf(data, "bai")
        self.assertEqual([s.section for s in segs], ["Giới thiệu", "Phép JOIN", "Phép JOIN"])
        self.assertEqual([s.page for s in segs], [1, 2, 3])

    def test_pdf_page_ranges_cover_document(self):
        data = make_pdf([words_text(40, prefix=f"p{k}x") for k in range(1, 41)])  # 1600 words, 40 pages
        rows, _ = ingest_bytes("dai.pdf", data, "u1", "csdl", ONE)
        self.assertGreater(len(rows), 2)
        self.assertTrue(rows[0]["page"].startswith("tr.1"))
        self.assertTrue(rows[-1]["page"].endswith("40"))
        self.assertTrue(all(r["page"].startswith("tr.") for r in rows))

    def test_scanned_pdf_reports_no_text(self):
        with self.assertRaises(NoTextError) as cm:
            extract("scan.pdf", make_scanned_pdf())
        self.assertTrue(str(cm.exception).startswith("Không tìm thấy văn bản"))

    def test_blank_pdf_reports_no_text(self):
        with self.assertRaises(NoTextError):
            extract("trang-trang.pdf", make_pdf(["", ""]))

    def test_pdf_with_some_empty_pages_warns(self):
        data = make_pdf([words_text(30, prefix="a"), words_text(30, prefix="b"), ""])
        _, warns = extract("mot-phan.pdf", data)
        self.assertEqual(len(warns), 1)
        self.assertIn("1/3", warns[0])

    def test_docx_headings_become_sections(self):
        paras = [("Heading1", "Phép JOIN"), (None, words_text(15, prefix="j")), ("Heading1", "Nhóm dữ liệu"), (None, words_text(15, prefix="g"))]
        segs = extract_docx(make_docx(paras), "bai")
        self.assertEqual([s.section for s in segs], ["Phép JOIN", "Phép JOIN", "Nhóm dữ liệu", "Nhóm dữ liệu"])
        rows, _ = ingest_bytes("bai.docx", make_docx(paras), "u1", "csdl", ONE)
        self.assertEqual(rows[0]["section"], "Phép JOIN")
        self.assertEqual(rows[0]["page"], "")

    def test_docx_not_a_zip(self):
        with self.assertRaises(IngestError):
            extract("hong.docx", b"day khong phai docx")

    def test_docx_without_document_xml(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("khac.xml", "<a/>")
        with self.assertRaises(IngestError):
            extract("thieu.docx", buf.getvalue())

    def test_corrupt_pdf(self):
        with self.assertRaises(IngestError):
            extract("hong.pdf", b"%PDF-1.4 hong hoan toan")

    def test_unsupported_format(self):
        for name in ("a.exe", "a.pptx", "khong-duoi"):
            with self.assertRaises(UnsupportedFormat):
                extract(name, b"x")

    def test_oversized_file(self):
        with self.assertRaises(IngestError):
            extract("to.txt", b"a " * (MAX_FILE_BYTES // 2 + 10))

    def test_empty_txt_has_no_text(self):
        with self.assertRaises(NoTextError):
            extract("rong.txt", b"   \n  ")


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store = ChunkStore(Path(self.dir.name) / "up.jsonl")

    def rows(self, owner, course, doc, n=2):
        return [{"id": f"{owner}.{course}.{doc}.{k}", "owner": owner, "course": course, "kind": "course", "doc": doc,
                 "page": "", "section": "s", "before": "", "quote": f"q{k}", "after": ""} for k in range(n)]

    def test_replace_does_not_duplicate(self):
        self.store.replace_document("A", "csdl", "x.txt", self.rows("A", "csdl", "x.txt", 3))
        self.store.replace_document("A", "csdl", "x.txt", self.rows("A", "csdl", "x.txt", 2))
        self.assertEqual(len(self.store.rows()), 2)

    def test_remove_only_matching_owner_course_doc(self):
        self.store.replace_document("A", "csdl", "x.txt", self.rows("A", "csdl", "x.txt"))
        self.store.replace_document("B", "csdl", "x.txt", self.rows("B", "csdl", "x.txt"))
        self.store.replace_document("A", "khac", "x.txt", self.rows("A", "khac", "x.txt"))
        self.assertEqual(self.store.remove_document("A", "csdl", "x.txt"), 2)
        left = {(r["owner"], r["course"]) for r in self.store.rows()}
        self.assertEqual(left, {("B", "csdl"), ("A", "khac")})
        self.assertEqual(self.store.remove_document("A", "csdl", "x.txt"), 0)

    def test_documents_listing_is_scoped(self):
        self.store.replace_document("A", "csdl", "b.txt", self.rows("A", "csdl", "b.txt", 3))
        self.store.replace_document("A", "csdl", "a.txt", self.rows("A", "csdl", "a.txt", 1))
        self.store.replace_document("B", "csdl", "c.txt", self.rows("B", "csdl", "c.txt"))
        self.assertEqual(self.store.documents("A", "csdl"), [{"doc": "a.txt", "chunks": 1}, {"doc": "b.txt", "chunks": 3}])

    def test_file_is_valid_jsonl_and_no_tmp_left(self):
        self.store.replace_document("A", "csdl", "x.txt", self.rows("A", "csdl", "x.txt"))
        lines = self.store.path.read_text(encoding="utf-8").splitlines()
        self.assertEqual([json.loads(x)["doc"] for x in lines], ["x.txt", "x.txt"])
        self.assertEqual([p.name for p in self.store.path.parent.iterdir()], ["up.jsonl"])


def bm25_pipeline(chunks):
    cfg = RagConfig(name="test", corpus="n/a", retrieval=RetrievalCfg(mode="bm25"), rerank=RerankCfg(enabled=False))
    return RagPipeline(cfg, chunks=chunks)


GB_TEXT = (words_text(150, prefix="pad") + " HAVING loc nhom sau GROUP BY, WHERE loc dong truoc khi gom nhom. " + words_text(150, prefix="end")).encode("utf-8")
QUESTION = "HAVING loc nhom sau GROUP BY"


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.store_path = Path(self.dir.name) / "up.jsonl"
        base = chunk_from_row({"id": "base1", "owner": "base", "course": "csdl", "kind": "course", "doc": "Giao trinh",
                               "page": "tr.1", "section": "m", "before": "", "quote": "Khoa chinh xac dinh duy nhat mot dong.", "after": ""})
        self.pipe = bm25_pipeline([base])
        self.svc = IngestService(self.pipe, ChunkStore(self.store_path), ONE)

    def docs_in_index(self):
        return {c.doc for c in self.pipe.chunks}

    def test_ingest_then_retrieve_then_delete_leaves_no_chunk(self):
        out = self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        self.assertGreaterEqual(out["chunks"], 1)
        found = self.pipe.retrieve(QUESTION, "A", "csdl").candidates
        self.assertTrue(found)
        self.assertEqual({self.pipe.chunks[i].doc for i, _ in found}, {"gb.txt"})
        # delete the document → rebuild the index → retrieval no longer returns any of its chunks
        self.assertEqual(self.svc.delete("A", "csdl", "gb.txt")["removed"], out["chunks"])
        self.assertEqual(self.pipe.retrieve(QUESTION, "A", "csdl").candidates, [])
        self.assertNotIn("gb.txt", self.docs_in_index())
        self.assertEqual(self.pipe.bm25.n, len(self.pipe.chunks))  # BM25 was rebuilt for the new store

    def test_other_owner_and_other_course_cannot_retrieve(self):
        self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        self.assertEqual(self.pipe.retrieve(QUESTION, "B", "csdl").candidates, [])
        self.assertEqual(self.pipe.retrieve(QUESTION, "A", "mon-khac").candidates, [])

    def test_base_corpus_survives_ingest_and_delete(self):
        self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        self.svc.delete("A", "csdl", "gb.txt")
        self.assertEqual(self.docs_in_index(), {"Giao trinh"})

    def test_reingest_same_name_replaces(self):
        a = self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        b = self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        self.assertEqual(a["chunks"], b["chunks"])
        self.assertEqual(len([c for c in self.pipe.chunks if c.doc == "gb.txt"]), a["chunks"])

    def test_scanned_pdf_rejected_and_nothing_changes(self):
        before = list(self.pipe.chunks)
        with self.assertRaises(NoTextError):
            self.svc.ingest("A", "csdl", "scan.pdf", make_scanned_pdf())
        self.assertEqual(self.pipe.chunks, before)
        self.assertEqual(self.svc.store.rows(), [])

    def test_all_three_formats_ingest(self):
        pdf = make_pdf([words_text(60, prefix="pdf")])
        docx = make_docx([("Heading1", "Muc"), (None, words_text(60, prefix="dx"))])
        txt = words_text(60, prefix="tx").encode()
        for name, data in (("a.pdf", pdf), ("b.docx", docx), ("c.txt", txt)):
            self.assertGreaterEqual(self.svc.ingest("A", "csdl", name, data)["chunks"], 1, name)
        self.assertEqual([d["doc"] for d in self.svc.documents("A", "csdl")], ["a.pdf", "b.docx", "c.txt"])

    def test_uploads_survive_restart(self):
        self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        pipe2 = bm25_pipeline([self.pipe.chunks[0]])  # base corpus as before, after restart
        IngestService(pipe2, ChunkStore(self.store_path), ONE)
        self.assertTrue(pipe2.retrieve(QUESTION, "A", "csdl").candidates)

    def test_ids_unique_and_scoped(self):
        self.svc.ingest("A", "csdl", "gb.txt", GB_TEXT)
        self.svc.ingest("B", "csdl", "gb.txt", GB_TEXT)  # same file name, different owner
        ids = [c.id for c in self.pipe.chunks]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(self.svc.delete("A", "csdl", "gb.txt")["removed"] > 0, True)
        self.assertTrue(self.pipe.retrieve(QUESTION, "B", "csdl").candidates)  # B's document is still intact

    def test_context_fields_present(self):
        out = ingest_bytes("dai.txt", words_text(1200).encode(), "A", "csdl", ONE)[0]
        self.assertGreater(len(out), 1)
        self.assertTrue(all({"id", "owner", "course", "kind", "doc", "page", "section", "before", "quote", "after"} <= set(r) for r in out))
        self.assertEqual(out[0]["before"], "")
        self.assertTrue(out[0]["after"])


if __name__ == "__main__":
    unittest.main()
