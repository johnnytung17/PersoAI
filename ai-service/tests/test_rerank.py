"""Kiểm nhánh re-rank bge bằng bộ chấm giả (không cần GPU, không nạp mô hình)."""

import unittest

from rag.config import AnswerCfg, RagConfig, RerankCfg, RetrievalCfg
from rag.corpus import Chunk
from rag.pipeline import RagPipeline
from rag.rerank import heuristic_score, rerank


def chunk(i: str, quote: str) -> Chunk:
    c = Chunk(id=i, owner="u", course="csdl", kind="course", doc="d.pdf", page="tr.1", section="s", before="", quote=quote, after="")
    c.text = quote
    c.tokens = quote.lower().split()
    c.quote_tokens = c.tokens
    return c


class StubBge:
    """Điểm cố định theo thứ tự đoạn, ghi lại câu hỏi nhận được."""

    def __init__(self, scores):
        self.scores, self.seen = scores, []

    def score(self, question, texts):
        self.seen.append((question, list(texts)))
        return list(self.scores)


def pipeline(scores, threshold):
    cfg = RagConfig(name="t", corpus="x", retrieval=RetrievalCfg(mode="bm25", top_n=20), rerank=RerankCfg(enabled=False),
                    answer=AnswerCfg(top_k=3, min_rerank_score=threshold, max_sources=2))
    p = RagPipeline(cfg, [chunk("a", "primary key unique"), chunk("b", "primary key null"), chunk("c", "primary key rule")])
    p.cfg.rerank.enabled, p.cfg.rerank.method = True, "bge"
    p.bge = StubBge(scores)
    return p


class BgeRerankTests(unittest.TestCase):
    def test_bge_requires_model(self):
        with self.assertRaises(ValueError):
            rerank("bge", [], [chunk("a", "x")], [1.0], question="q")

    def test_unknown_method(self):
        with self.assertRaises(ValueError):
            rerank("nope", [], [chunk("a", "x")], [1.0])

    def test_heuristic_unchanged(self):
        c = chunk("a", "primary key")
        self.assertEqual(rerank("heuristic", ["primary", "key"], [c], [2.0]), [heuristic_score(["primary", "key"], c, 1.0)])

    def test_ranking_follows_bge_scores_and_gets_raw_question(self):
        p = pipeline([0.2, 0.9, 0.5], 0.01)
        r = p.retrieve("primary key", "u", "csdl")
        self.assertEqual([p.chunks[i].id for i, _ in r.ranked], ["b", "c", "a"])
        self.assertEqual(p.bge.seen[0][0], "primary key")

    def test_below_threshold_is_refused(self):
        p = pipeline([0.005, 0.004, 0.003], 0.01)
        self.assertTrue(p.answer("primary key", "u", "csdl")["refusal"])

    def test_above_threshold_answers_with_sources(self):
        p = pipeline([0.05, 0.9, 0.004], 0.01)
        out = p.answer("primary key", "u", "csdl")
        self.assertFalse(out["refusal"])
        self.assertEqual([s["id"] for s in out["sources"]], ["b", "a"])  # c < ngưỡng bị loại; tối đa 2 nguồn


if __name__ == "__main__":
    unittest.main()
