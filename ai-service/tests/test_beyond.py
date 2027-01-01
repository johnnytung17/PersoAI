"""The explanation from outside the documents: post-check, failures, and what /qa returns. No model.

Run from the ai-service directory:  python -m unittest tests.test_beyond -v
"""

import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import main
from llm import BudgetExceeded, ScriptedProvider
from rag.answer import Evidence
from study.beyond import FAILED, MAX_WORDS, OFF_TOPIC, explain_beyond

GOOD = {"related": True, "text": "Dạng chuẩn 5 xử lý phụ thuộc kết nối.", "check": ["Định nghĩa phụ thuộc kết nối"]}


def run(*replies, passages=()):
    return explain_beyond(ScriptedProvider(list(replies)), "Dạng chuẩn 5 là gì?", "CSDL", passages)


class Broken:
    def __init__(self, error):
        self.error = error
        self.calls = 0

    def complete(self, *_, **__):
        self.calls += 1
        raise self.error


class ExplainTests(unittest.TestCase):
    def test_answer_and_checks(self):
        out, usage = run(GOOD)
        self.assertEqual((out["answer"], out["check"], out["related"], usage.failed), (GOOD["text"], GOOD["check"], True, ""))

    def test_source_tags_are_removed(self):
        out, _ = run({**GOOD, "text": "5NF có trong slide [S1], xem thêm [S2].", "check": ["Kiểm tra [S3] lại", "b", "c", "d"]})
        self.assertEqual(out["answer"], "5NF có trong slide, xem thêm.")
        self.assertEqual(out["check"], ["Kiểm tra lại", "b", "c"])

    def test_bad_text_is_written_again_once(self):
        for bad in ({**GOOD, "text": "từ " * (MAX_WORDS + 1)}, {**GOOD, "text": "Xem https://example.com"}, {**GOOD, "check": []}, {**GOOD, "text": " "}, {"text": "x"}, "hỏng"):
            self.assertEqual(run(bad, GOOD)[0]["answer"], GOOD["text"])
            out, usage = run(bad, bad)
            self.assertEqual((out["answer"], usage.failed), ("", "error"))

    def test_unrelated_question(self):
        out, usage = run({"related": False, "text": "Phở nấu như sau", "check": []})
        self.assertEqual((out["answer"], out["related"], usage.failed), (OFF_TOPIC, False, ""))

    def test_budget_is_not_tried_again(self):
        broken = Broken(BudgetExceeded("x"))
        self.assertEqual(explain_beyond(broken, "q", "", [])[1].failed, "budget")
        self.assertEqual(broken.calls, 1)
        broken = Broken(TimeoutError())
        self.assertEqual(explain_beyond(broken, "q", "", [])[1].failed, "error")
        self.assertEqual(broken.calls, 2)


class EndpointTests(unittest.TestCase):
    def ask(self, provider, lang="vi"):
        prep = SimpleNamespace(retrieval=SimpleNamespace(final=[(0, 0.9)]), evidence=[Evidence("S1", "a.pdf", "tr.1", "", "Third normal form")])
        base = lambda rag, p, answer, refusal, sources: {"answer": answer, "refusal": refusal, "sources": sources}
        main.state.update(rag=None, llm={"qa": provider}, llm_cache={}, focus=None)
        try:
            with patch.object(main.qa_llm, "prepare", lambda *a: prep), patch.object(main.qa_llm, "_base", base):
                return asyncio.run(main.qa(main.AskRequest(question="Dạng chuẩn 5 là gì?", mode="beyond", lang=lang)))
        finally:
            main.state.clear()

    def test_marked_as_beyond_and_without_sources(self):
        out = self.ask(ScriptedProvider([GOOD]))
        self.assertEqual((out["answer"], out["beyond"], out["check"], out["sources"], out["refusal"]), (GOOD["text"], True, GOOD["check"], [], False))

    def test_failures_are_not_marked_and_say_why(self):
        out = self.ask(Broken(TimeoutError()))
        self.assertEqual((out["answer"], out["aiFailed"], "beyond" in out), (FAILED, "error", False))
        out = self.ask(Broken(BudgetExceeded("x")))
        self.assertEqual((out["answer"], out["aiFailed"]), (main.qa_llm.BUDGET_TEXT, "budget"))

    def test_unrelated_is_not_marked_and_has_an_english_version(self):
        out = self.ask(ScriptedProvider([{"related": False, "text": "", "check": []}]), lang="en")
        self.assertIn("not related to the course", out["answer"])
        self.assertNotIn("beyond", out)


if __name__ == "__main__":
    unittest.main()
