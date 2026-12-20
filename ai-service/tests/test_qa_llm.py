"""Wiring of the LLM answer into /qa (rag/qa_llm.py) with fake providers; no GPU, no network."""

import unittest

from llm import BudgetExceeded, ScriptedProvider
from rag import qa_llm
from rag.config import AnswerCfg, RagConfig, RerankCfg, RetrievalCfg
from rag.corpus import Chunk
from rag.pipeline import REFUSAL, RagPipeline


def chunk(i, quote):
    c = Chunk(id=i, owner="u", course="csdl", kind="course", doc="d.pdf", page="tr.1", section="s", before="", quote=quote, after="")
    c.text = quote
    c.tokens = quote.lower().split()
    c.quote_tokens = c.tokens
    return c


class Stub:
    """Score by chunk content (candidate order depends on BM25): 'unique' -> s[0], 'identifies' -> s[1], 'other' -> s[2]."""

    def __init__(self, scores):
        self.scores = scores

    def score(self, question, texts):
        return [self.scores[0] if "unique" in t else self.scores[1] if "identifies" in t else self.scores[2] for t in texts]


def rag(scores=(0.9, 0.8, 0.001)):
    cfg = RagConfig(name="t", corpus="x", retrieval=RetrievalCfg(mode="bm25"), rerank=RerankCfg(enabled=False),
                    answer=AnswerCfg(top_k=3, min_rerank_score=0.01, max_sources=2))
    p = RagPipeline(cfg, [chunk("a", "primary key unique not null"), chunk("b", "primary key identifies a row"), chunk("c", "primary key other")])
    p.cfg.rerank.enabled, p.cfg.rerank.method = True, "bge"
    p.bge = Stub(scores)
    return p


GOOD = {"direct_answer": "Khóa chính không được để trống.", "points": [{"text": "Khóa chính phải duy nhất và NOT NULL [S1].", "cite": ["S1"]}],
        "example": None, "insufficient_evidence": False, "followups": ["Khóa ngoại là gì?"]}


class Raises:
    name = "raises"

    def __init__(self, exc):
        self.exc = exc

    def complete(self, *a, **k):
        raise self.exc


class QaLlmTests(unittest.TestCase):
    def run_qa(self, provider, r=None):
        r = r or rag()
        prep = qa_llm.prepare(r, "primary key là gì", "u", "csdl")
        return qa_llm.respond(r, prep, "primary key là gì", provider, {})

    def test_no_evidence_refuses_without_calling_llm(self):
        prov = ScriptedProvider([])
        out = self.run_qa(prov, rag((0.001, 0.001, 0.001)))
        self.assertTrue(out["refusal"])
        self.assertEqual(out["answer"], REFUSAL)
        self.assertEqual(prov.requests, [])
        self.assertFalse(out["llm"]["called"])

    def test_valid_answer_keeps_only_cited_sources(self):
        prov = ScriptedProvider([GOOD])
        out = self.run_qa(prov)
        self.assertFalse(out["refusal"])
        self.assertEqual([s["tag"] for s in out["sources"]], ["S1"])
        self.assertTrue(out["answer"].startswith("Khóa chính không được để trống."))
        self.assertIn("[S1]", out["answer"])
        self.assertGreater(out["llm"]["tokensIn"], 0)
        self.assertEqual(out["llm"]["attempts"], 1)
        self.assertEqual(out["points"][0]["cite"], ["S1"])

    def test_only_evidence_above_threshold_is_given_to_llm(self):
        prov = ScriptedProvider([GOOD])
        self.run_qa(prov)
        user = prov.requests[0]["user"]
        self.assertIn("primary key unique not null", user)
        self.assertNotIn("primary key other", user)  # score 0.001 < 0.01

    def test_insufficient_evidence_from_llm_is_a_refusal(self):
        reply = {"direct_answer": "", "points": [], "example": None, "insufficient_evidence": True, "followups": []}
        out = self.run_qa(ScriptedProvider([reply]))
        self.assertTrue(out["refusal"])
        self.assertEqual(out["sources"], [])

    def test_invented_tag_is_blocked_then_refused(self):
        bad = dict(GOOD, points=[{"text": "Sai [S9].", "cite": ["S9"]}])
        out = self.run_qa(ScriptedProvider([bad, bad]))
        self.assertTrue(out["refusal"])
        self.assertEqual(out["llm"]["attempts"], 2)

    def test_budget_exceeded_returns_budget_text(self):
        out = self.run_qa(Raises(BudgetExceeded("cap")))
        self.assertTrue(out["refusal"])
        self.assertEqual(out["answer"], qa_llm.BUDGET_TEXT)
        self.assertTrue(out["llm"]["budgetExceeded"])

    def test_api_error_falls_back_to_extractive(self):
        out = self.run_qa(Raises(RuntimeError("network")))
        self.assertFalse(out["refusal"])
        self.assertTrue(out["llm"]["fallbackExtractive"])
        self.assertIn("[S1]", out["answer"])


if __name__ == "__main__":
    unittest.main()
