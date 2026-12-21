import io
import unittest
import zipfile

from rag.ingest import IngestError, NoTextError, UnsupportedFormat
from study import doctext


def _docx(paragraphs):
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = f'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


class DocTextTests(unittest.TestCase):
    def test_txt_keeps_lines_and_drops_blank_ones(self):
        lines, warnings = doctext.lines_of("q.txt", "Câu 1. Hỏi gì đó trong bài này\n\nA. một\nB. hai\n".encode("utf-8"))
        self.assertEqual(lines, ["Câu 1. Hỏi gì đó trong bài này", "A. một", "B. hai"])
        self.assertEqual(warnings, [])

    def test_docx_one_line_per_paragraph(self):
        lines, _ = doctext.lines_of("q.docx", _docx(["Câu 1. Khoá chính là gì trong bảng", "A. Định danh", "", "Đáp án: A"]))
        self.assertEqual(lines, ["Câu 1. Khoá chính là gì trong bảng", "A. Định danh", "Đáp án: A"])

    def test_pdf_keeps_lines(self):
        import pymupdf

        doc = pymupdf.open()
        page = doc.new_page()
        page.insert_text((72, 72), "Cau 1. Which key is unique in a table?")
        page.insert_text((72, 96), "A. Primary key")
        page.insert_text((72, 120), "Answer: A")
        lines, _ = doctext.lines_of("q.pdf", doc.tobytes())
        self.assertEqual(lines, ["Cau 1. Which key is unique in a table?", "A. Primary key", "Answer: A"])

    def test_errors(self):
        with self.assertRaises(UnsupportedFormat):
            doctext.lines_of("q.exe", b"x")
        with self.assertRaises(IngestError):
            doctext.lines_of("q.docx", b"not a zip")
        with self.assertRaises(NoTextError):
            doctext.lines_of("q.txt", b"ngan")


if __name__ == "__main__":
    unittest.main()
