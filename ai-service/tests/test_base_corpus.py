"""Tests of base_corpus.base_documents (what the backend syncs as built-in documents). No model, no PDF library.

Run from the ai-service directory:  python -m unittest tests.test_base_corpus -v
"""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from base_corpus import base_documents


def chunk(course, doc):
    return SimpleNamespace(course=course, doc=doc)


class BaseDocumentsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.raw = Path(self.tmp.name)
        for name in ("A.pdf", "Broken.pdf", "NotChunked.pdf"):
            (self.raw / name).write_bytes(b"%PDF-")

    def tearDown(self):
        self.tmp.cleanup()

    def count(self, path):
        if path.name == "Broken.pdf":
            raise RuntimeError("damaged")
        return 7

    def test_reports_each_document_once_with_chunks_pages_and_file(self):
        chunks = [chunk("csdl", "A.pdf"), chunk("csdl", "A.pdf"), chunk("csdl", "Missing.pdf"), chunk("csdl", "Broken.pdf")]
        out = base_documents(chunks, self.raw, self.count)
        docs = {d["doc"]: d for d in out["documents"]}
        self.assertEqual(docs["A.pdf"], {"course": "csdl", "doc": "A.pdf", "chunks": 2, "has_file": True, "pages": 7})
        self.assertEqual(docs["Missing.pdf"], {"course": "csdl", "doc": "Missing.pdf", "chunks": 1, "has_file": False, "pages": None})
        self.assertFalse(docs["Broken.pdf"]["has_file"])  # damaged PDF: chunks usable, slides not
        self.assertEqual(out["raw_only"], ["NotChunked.pdf"])

    def test_same_name_in_two_courses_is_two_documents(self):
        out = base_documents([chunk("csdl", "A.pdf"), chunk("ctdl", "A.pdf")], self.raw, self.count)
        self.assertEqual([(d["course"], d["doc"]) for d in out["documents"]], [("csdl", "A.pdf"), ("ctdl", "A.pdf")])

    def test_never_leaves_the_raw_folder(self):
        out = base_documents([chunk("csdl", "../A.pdf")], self.raw / "sub", self.count)
        self.assertFalse(out["documents"][0]["has_file"])
        self.assertEqual(out["raw_only"], [])  # raw folder missing


if __name__ == "__main__":
    unittest.main()
