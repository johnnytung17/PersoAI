"""Adding a document to the running app: only its own passages are encoded, and other requests are answered meanwhile. No model.

Run from the ai-service directory:  python -m unittest tests.test_app_index -v
"""

import asyncio
import hashlib
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import main
from rag.corpus import chunk_from_row
from rag.ingest import ChunkStore


class CountingEncoder:
    def __init__(self):
        self.calls = []

    def encode(self, texts):
        self.calls.append(list(texts))
        return np.stack([self.vector(t) for t in texts])

    @staticmethod
    def vector(text):
        v = np.frombuffer(hashlib.sha256(text.encode()).digest(), dtype=np.uint8).astype(np.float32)
        return v / np.linalg.norm(v)


def row(n, text, owner="u-tung"):
    return {"id": f"{owner}.csdl.base.{n}", "owner": owner, "course": "csdl", "kind": "course", "doc": "base.pdf", "page": "tr.1", "section": "s", "before": "", "quote": text, "after": ""}


def document(word, n=900):
    return " ".join(f"{word}{i % 97}" for i in range(n)).encode()


class AppIndexTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        pipe = main.AppRagPipeline.__new__(main.AppRagPipeline)  # without loading the models
        pipe.encoder = CountingEncoder()
        pipe.cfg = SimpleNamespace(path=lambda p: Path(tmp.name) / p, dense=SimpleNamespace(model="m/x"))
        pipe.chunks = [chunk_from_row(row(n, f"doan goc {n}")) for n in range(3)]
        pipe.vectors = {pipe._key(c.text): CountingEncoder.vector(c.text) for c in pipe.chunks}
        self.pipe = pipe
        self.service = main.AppIngestService(pipe, ChunkStore(Path(tmp.name) / "uploads.jsonl"), lambda words: [1] * len(words))
        pipe.encoder.calls.clear()

    def aligned(self):
        for c, v in zip(self.pipe.chunks, self.pipe.index.vectors, strict=True):
            np.testing.assert_allclose(v, CountingEncoder.vector(c.text), rtol=1e-6)

    def encoded(self):
        return [t for call in self.pipe.encoder.calls for t in call]

    def test_only_the_new_passages_are_encoded(self):
        first = asyncio.run(self.service.add("a", "csdl", "mot.txt", document("x")))
        self.assertEqual(len(self.encoded()), first["chunks"])
        self.pipe.encoder.calls.clear()
        second = asyncio.run(self.service.add("b", "csdl", "hai.txt", document("y")))
        self.assertEqual(len(self.encoded()), second["chunks"])
        self.assertEqual(len(self.pipe.chunks), 3 + first["chunks"] + second["chunks"])
        self.aligned()

    def test_deleting_encodes_nothing_and_keeps_the_rest_in_place(self):
        asyncio.run(self.service.add("a", "csdl", "mot.txt", document("x")))
        asyncio.run(self.service.add("b", "csdl", "hai.txt", document("y")))
        self.pipe.encoder.calls.clear()
        self.service.delete("a", "csdl", "mot.txt")
        self.assertEqual(self.encoded(), [])
        self.assertEqual({c.owner for c in self.pipe.chunks}, {"u-tung", "b"})
        self.assertEqual(len(self.pipe.vectors), len(self.pipe.chunks))
        self.aligned()

    def test_a_restart_reads_the_vectors_saved_by_the_last_change(self):
        asyncio.run(self.service.add("a", "csdl", "mot.txt", document("x")))
        self.pipe.encoder.calls.clear()
        self.pipe.vectors = {}
        self.service.refresh()
        self.assertEqual(self.encoded(), [])
        self.aligned()

    def test_same_result_as_the_original_service(self):
        out = asyncio.run(self.service.add("a", "csdl", "mot.txt", document("x")))
        rows = self.service.store.rows()
        again = self.service.ingest("a", "csdl", "mot.txt", document("x"))
        self.assertEqual((out, rows), (again, self.service.store.rows()))

    def test_others_are_answered_while_a_long_document_is_added(self):
        async def run():
            adding = asyncio.create_task(self.service.add("a", "csdl", "dai.txt", document("x", 30000)))
            turns = 0
            while not adding.done():
                await asyncio.sleep(0)
                turns += 1
            return turns, adding.result()

        turns, out = asyncio.run(run())
        self.assertGreater(len(self.pipe.encoder.calls), 5)
        self.assertLessEqual(max(len(c) for c in self.pipe.encoder.calls), main.ENCODE_STEP)
        self.assertGreater(turns, len(self.pipe.encoder.calls))

    def test_two_documents_at_once_are_both_kept(self):
        async def run():
            await asyncio.gather(*(self.service.add(o, "csdl", f"{o}.txt", document(o)) for o in "abc"))

        asyncio.run(run())
        self.assertEqual({c.owner for c in self.pipe.chunks}, {"u-tung", "a", "b", "c"})
        self.aligned()


if __name__ == "__main__":
    unittest.main()
