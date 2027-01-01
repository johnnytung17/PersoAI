"""Scanned pages of uploaded documents (study/docscan.py). No network: the model is a fake.

Run from the ai-service directory:  python -m unittest tests.test_docscan -v
"""
import asyncio
import base64
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pymupdf

import main
from llm.base import LLMResponse
from rag.ingest import IngestError, NoTextError, extract
from study import docscan

TEXT = (
    "Chương 1: Cơ học chất lưu\n"
    "Áp suất thủy tĩnh p = ρgh tăng theo độ sâu của chất lỏng.\n"
    "Phương trình Bernoulli: p + ½ρv² + ρgh = hằng số.\n"
    "Máu chảy trong động mạch chịu ảnh hưởng của độ nhớt và bán kính mạch."
)


class Fake:
    def __init__(self, text=TEXT):
        self.text, self.calls = text, 0

    def complete(self, system, user, *, json_mode=True, max_tokens=600, images=None):
        self.calls += 1
        return LLMResponse(self.text, 2000, 100, "fake-1", 0.0003)


def pdf(pages, rotate=0):
    """pages: "scan" (a picture only), "text" (typed) or "blank"."""
    doc = pymupdf.open()
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 40, 30), False)
    pix.clear_with(200)
    for kind in pages:
        page = doc.new_page(width=720, height=405)
        if kind == "scan":
            page.insert_image(page.rect, pixmap=pix)
        elif kind == "text":
            page.insert_text((40, 60), "This typed page already has more than ten words of its own text here.")
        page.set_rotation(rotate)
    return doc.tobytes()


class DocScanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.quota = docscan.Quota(Path(self.tmp.name) / "usage.json")

    def read(self, provider, data, owner="u1"):
        return asyncio.run(docscan.add_text_layer(provider, data, docscan.scanned_pages(data), owner, self.quota))

    def test_only_picture_pages_are_read(self):
        self.assertEqual(docscan.scanned_pages(pdf(["scan", "text", "blank", "scan"])), [0, 3])
        self.assertEqual(docscan.scanned_pages(b"not a pdf"), [])

    def test_a_slide_with_a_typed_title_is_not_a_scan(self):
        doc = pymupdf.open(stream=pdf(["scan", "scan", "scan", "scan"]), filetype="pdf")
        doc[0].insert_text((40, 60), "Join Operation")
        doc[0].insert_text((680, 390), "19")
        doc[1].insert_text((680, 390), "20")  # only a page number: still a picture page
        self.assertEqual(docscan.scanned_pages(doc.tobytes()), [1, 2, 3])

    def test_a_watermarked_scan_is_read_and_can_be_corrected(self):
        doc = pymupdf.open(stream=pdf(["scan", "scan"]), filetype="pdf")
        for i, page in enumerate(doc):
            page.insert_text((40, 390), f"Scanned by CamScanner {i + 1}")
        data = doc.tobytes()
        self.assertEqual(docscan.scanned_pages(data), [0, 1])
        out, read, _ = self.read(Fake(), data)
        self.assertEqual(read, 2)
        self.assertEqual([n for n, _ in docscan.copied_pages(out)], [1, 2])

    def test_copied_text_is_extracted_by_the_normal_ingest(self):
        for rotate in (0, 90):
            data = pdf(["scan", "text"], rotate)
            if rotate == 0:
                with self.assertRaises(NoTextError):
                    extract("a.pdf", pdf(["scan"]))
            out, read, usage = self.read(Fake(), data)
            segments, _ = extract("a.pdf", out)
            self.assertEqual(read, 1)
            self.assertEqual(usage.tokens_in, 2000)
            self.assertEqual(" ".join(segments[0].text.split()), " ".join(TEXT.split()))
            self.assertEqual(segments[0].page, 1)

    def test_a_long_page_fits(self):
        long = "\n".join(f"Dòng {i} nói về áp suất và lưu lượng của chất lỏng trong ống." for i in range(150))
        out, _, _ = self.read(Fake(long), pdf(["scan"]))
        self.assertIn("Dòng 149", extract("a.pdf", out)[0][0].text)

    def test_page_without_text_is_left_alone(self):
        _, read, _ = self.read(Fake(docscan.NOTHING), pdf(["scan"]))
        self.assertEqual(read, 0)

    def test_limits_stop_before_any_model_call(self):
        fake = Fake()
        with mock.patch.dict("os.environ", {"PERSOAI_OCR_MAX_PAGES": "1"}):
            with self.assertRaises(IngestError):
                self.read(fake, pdf(["scan", "scan"]))
        with mock.patch.dict("os.environ", {"PERSOAI_OCR_DAILY_PAGES": "3"}):
            self.read(Fake(), pdf(["scan", "scan"]))
            with self.assertRaises(IngestError):
                self.read(fake, pdf(["scan", "scan"]))
            self.read(Fake(), pdf(["scan", "scan"]), owner="u2")
        self.assertEqual(fake.calls, 0)

    def test_ingest_endpoint_reads_scans_only_when_the_model_is_set_up(self):
        seen = []

        class Ingest:
            async def add(self, owner, course, filename, data, kind):
                extract(filename, data)  # raises NoTextError for a scan without the copied text
                seen.append(data)
                return {"doc": filename, "chunks": 1, "warnings": []}

        req = main.IngestRequest(owner="u1", filename="a.pdf", content_b64=base64.b64encode(pdf(["scan"])).decode())
        pages = mock.Mock()
        with mock.patch.object(main, "PAGES", pages), mock.patch.object(main, "OCR_QUOTA", self.quota):
            with mock.patch.dict(main.state, {"ingest": Ingest(), "llm": {"quiz": Fake()}}):
                self.assertEqual(asyncio.run(main.ingest(req))["ocrPages"], 1)
            self.assertEqual(pages.save.call_args.args[3], seen[0])  # the stored PDF has the text layer too
            with mock.patch.dict(main.state, {"ingest": Ingest(), "llm": None}):
                with self.assertRaises(main.HTTPException) as err:
                    asyncio.run(main.ingest(req))
            self.assertEqual(err.exception.detail["code"], "no_text")

    def test_copied_text_can_be_corrected(self):
        for rotate in (0, 90):
            data, _, _ = self.read(Fake(), pdf(["scan", "text"], rotate))
            self.assertEqual([n for n, _ in docscan.copied_pages(data)], [1])
            fixed = TEXT.replace("ρgh tăng", "ρgh luôn tăng")
            out = docscan.replace_page_text(data, 1, fixed)
            self.assertEqual(" ".join(docscan.copied_pages(out)[0][1].split()), " ".join(fixed.split()))
            with pymupdf.open(stream=out, filetype="pdf") as doc:
                self.assertEqual(len(doc[0].get_images()), 1)  # the picture stays
            self.assertEqual(docscan.copied_pages(docscan.replace_page_text(out, 1, ""))[0][1], "")
            with self.assertRaises(IngestError):
                docscan.replace_page_text(data, 2, "không phải trang quét")

    def test_edit_endpoint_indexes_the_corrected_text(self):
        data, _, _ = self.read(Fake(), pdf(["scan"]))
        path = Path(self.tmp.name) / "a.pdf"
        path.write_bytes(data)
        seen = []

        class Ingest:
            async def add(self, owner, course, filename, data, kind):
                seen.append(extract(filename, data)[0][0].text)
                return {"doc": filename, "chunks": 1, "warnings": []}

        pages = mock.Mock()
        req = main.PageTextRequest(owner="u1", doc="a.pdf", page=1, content=TEXT + " Đã sửa.")
        with mock.patch.object(main, "PAGES", pages), mock.patch.object(main, "_pdf_path", lambda *a: path):
            with mock.patch.dict(main.state, {"ingest": Ingest()}):
                asyncio.run(main.save_doc_text(req))
        self.assertIn("Đã sửa.", seen[0])
        pages.save.assert_called_once()


if __name__ == "__main__":
    unittest.main()
