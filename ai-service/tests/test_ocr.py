"""Question bank from photos and scanned PDFs (study/ocr.py, /study/ocr). No network: the model is a fake.

Run from the ai-service directory:  python -m unittest tests.test_ocr -v
"""
import base64
import json
import tempfile
import unittest
from pathlib import Path

import anthropic
import httpx2
import pymupdf

import main
from llm import HAIKU, AnthropicProvider, BudgetTracker
from llm.base import LLMResponse
from rag.ingest import IngestError
from study import ocr

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
JPG = b"\xff\xd8\xff\xe0" + b"0" * 32
QUESTION = ["Câu 1. Khoá chính dùng để làm gì?", "A. Định danh mỗi dòng", "B. Sắp xếp", "C. Nối hai bảng", "D. Mã hoá", "Đáp án: A"]


class Fake:
    name = "fake"

    def __init__(self, text="\n".join(QUESTION)):
        self.text = text
        self.calls = []

    def complete(self, system, user, *, json_mode=True, max_tokens=600, images=None):
        self.calls.append({"system": system, "images": images, "json_mode": json_mode})
        return LLMResponse(self.text, 900, 120, "fake-1", 0.001)


def b64(data):
    return base64.b64encode(data).decode()


def pdf(texts):
    doc = pymupdf.open()
    for t in texts:
        page = doc.new_page()
        if t:
            page.insert_text((72, 72), t)
        else:
            page.draw_rect(pymupdf.Rect(100, 100, 300, 300), fill=(0, 0, 0))  # a drawing, no text layer
    return doc.tobytes()


class OcrTests(unittest.TestCase):
    def test_sniff_ignores_the_file_name(self):
        self.assertEqual(ocr.sniff(PNG), "image/png")
        self.assertEqual(ocr.sniff(JPG), "image/jpeg")
        self.assertEqual(ocr.sniff(b"RIFF\0\0\0\0WEBPVP8 "), "image/webp")
        with self.assertRaises(IngestError):
            ocr.sniff(b"GIF89a....")
        with self.assertRaises(IngestError):
            ocr.sniff(b"<svg onload=alert(1)>")

    def test_image_size_limit(self):
        with self.assertRaises(IngestError):
            ocr.image_of(PNG + b"0" * ocr.MAX_IMAGE_BYTES)

    def test_transcribe_returns_clean_lines_and_usage(self):
        fake = Fake("```\n  Câu 1.  Khoá chính dùng để làm gì?\nA. Định danh mỗi dòng \n\nĐáp án: A\n```")
        lines, usage = ocr.transcribe(fake, [("image/png", "x")])
        self.assertEqual(lines[0], "Câu 1. Khoá chính dùng để làm gì?")
        self.assertEqual(lines[-1], "Đáp án: A")
        self.assertEqual(usage.cost_usd, 0.001)
        self.assertFalse(fake.calls[0]["json_mode"])
        self.assertIn("không đoán", fake.calls[0]["system"])

    def test_no_quiz_in_the_picture(self):
        with self.assertRaises(IngestError):
            ocr.transcribe(Fake("KHONG_CO_DE"), [("image/png", "x")])
        with self.assertRaises(IngestError):
            ocr.transcribe(Fake("mờ"), [("image/png", "x")])

    def test_pdf_pages_with_text_do_not_reach_the_model(self):
        data = pdf(["Cau 1. Which key is unique in a table? A. Primary key B. Foreign key C. Index D. View"])
        texts, scans = ocr.pdf_parts(data)
        self.assertEqual((len(texts), len(scans)), (1, 0))

    def test_scanned_pdf_page_is_rendered_to_png(self):
        texts, scans = ocr.pdf_parts(pdf([None]))
        self.assertEqual((len(texts), len(scans)), (0, 1))
        self.assertEqual(scans[0][1][0], "image/png")

    def test_too_many_scanned_pages(self):
        with self.assertRaises(IngestError):
            ocr.pdf_parts(pdf([None] * (ocr.MAX_IMAGES + 1)))

    def test_files_keep_order_and_mix_typed_and_scanned_pages(self):
        typed = "Cau 2. Which key is unique in a table? A. Primary key B. Foreign key C. Index D. View"
        fake = Fake()
        files = [main.OcrFile(filename="a.pdf", content_b64=b64(pdf([typed, None]))), main.OcrFile(filename="b.jpg", content_b64=b64(JPG))]
        lines, warnings, usage = main._ocr_files(fake, files)
        self.assertEqual(len(fake.calls), 1)  # one call for both pictures
        self.assertEqual(len(fake.calls[0]["images"]), 2)
        self.assertTrue(lines[0].startswith("Cau 2"))
        self.assertEqual(lines[1:], QUESTION)
        self.assertEqual(len(warnings), 1)

    def test_only_typed_pdf_makes_no_model_call(self):
        fake = Fake()
        typed = "Cau 1. Which key is unique in a table? A. Primary key B. Foreign key C. Index D. View"
        lines, _, usage = main._ocr_files(fake, [main.OcrFile(filename="a.pdf", content_b64=b64(pdf([typed])))])
        self.assertEqual(fake.calls, [])
        self.assertEqual(usage.cost_usd, 0)
        self.assertTrue(lines)

    def test_bad_inputs(self):
        with self.assertRaises(IngestError):
            main._ocr_files(Fake(), [main.OcrFile(filename="a.png", content_b64="!!!")])
        with self.assertRaises(IngestError):
            main._ocr_files(Fake(), [main.OcrFile(filename="a.gif", content_b64=b64(b"GIF89a" + b"0" * 20))])


class ProviderImageTests(unittest.TestCase):
    def test_images_become_content_blocks_before_the_text(self):
        seen = {}

        def handler(request):
            seen.update(json.loads(request.content))
            return httpx2.Response(200, json={"id": "m", "type": "message", "role": "assistant", "model": "x", "content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn", "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 2}})

        client = anthropic.Anthropic(api_key="test", http_client=httpx2.Client(transport=httpx2.MockTransport(handler)), max_retries=0)
        with tempfile.TemporaryDirectory() as d:
            provider = AnthropicProvider(HAIKU, BudgetTracker(10, Path(d) / "s.json"), client=client)
            provider.complete("sys", "user", json_mode=False, images=[("image/png", "AAAA")])
        content = seen["messages"][0]["content"]
        self.assertEqual(content[0], {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}})
        self.assertEqual(content[1], {"type": "text", "text": "user"})


if __name__ == "__main__":
    unittest.main()
