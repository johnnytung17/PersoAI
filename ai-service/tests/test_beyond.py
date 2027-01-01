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


class ReviewTests(unittest.TestCase):
    TEXT = "Hàng toàn ký hiệu phân biệt thì mất thông tin. Nối lại phải ra đúng R."

    def review(self, *replies):
        out, usage = explain_beyond(ScriptedProvider([{**GOOD, "text": self.TEXT}]), "q", "", [], ScriptedProvider(list(replies)))
        self.assertEqual((usage.failed, out["check"]), ("", GOOD["check"]))
        return out["answer"]

    def test_only_the_wrong_sentence_is_replaced(self):
        fix = {"sentence": "Hàng toàn ký hiệu phân biệt thì mất thông tin.", "why": "ngược", "fixed": "Hàng toàn ký hiệu phân biệt thì không mất thông tin [S1]."}
        self.assertEqual(self.review({"errors": [fix]}), "Hàng toàn ký hiệu phân biệt thì không mất thông tin. Nối lại phải ra đúng R.")

    def test_unusable_reviews_keep_the_text(self):
        first = "Nối lại phải ra đúng R."
        for reply in ({"errors": []}, {"errors": "x"}, {"errors": [None, {"sentence": first}, {"sentence": "không có câu này", "fixed": "x"}]}, {}, "hỏng",
                      {"errors": [{"sentence": first, "fixed": "Xem https://example.com"}]}, {"errors": [{"sentence": first, "fixed": "từ " * 400}]}):
            self.assertEqual(self.review(reply), self.TEXT)

    def test_a_failed_review_keeps_the_text(self):
        for error in (BudgetExceeded("x"), TimeoutError()):
            out, usage = explain_beyond(ScriptedProvider([GOOD]), "q", "", [], Broken(error))
            self.assertEqual((out["answer"], usage.failed), (GOOD["text"], ""))

    def test_unrelated_is_not_reviewed(self):
        reviewer = Broken(TimeoutError())
        explain_beyond(ScriptedProvider([{"related": False, "text": "", "check": []}]), "q", "", [], reviewer)
        self.assertEqual(reviewer.calls, 0)


class EndpointTests(unittest.TestCase):
    def ask(self, provider, lang="vi", quiz=None):
        prep = SimpleNamespace(retrieval=SimpleNamespace(final=[(0, 0.9)]), evidence=[Evidence("S1", "a.pdf", "tr.1", "", "Third normal form")])
        base = lambda rag, p, answer, refusal, sources: {"answer": answer, "refusal": refusal, "sources": sources}
        main.state.update(rag=None, llm={"qa": provider, "quiz": quiz}, llm_cache={}, focus=None)
        try:
            with patch.object(main.qa_llm, "prepare", lambda *a: prep), patch.object(main.qa_llm, "_base", base):
                return asyncio.run(main.qa(main.AskRequest(question="Dạng chuẩn 5 là gì?", mode="beyond", lang=lang)))
        finally:
            main.state.clear()

    def test_marked_as_beyond_and_without_sources(self):
        out = self.ask(ScriptedProvider([GOOD]))
        self.assertEqual((out["answer"], out["beyond"], out["check"], out["sources"], out["refusal"]), (GOOD["text"], True, GOOD["check"], [], False))

    def test_the_quiz_provider_reviews(self):
        fix = {"errors": [{"sentence": GOOD["text"], "why": "", "fixed": "Câu đã sửa."}]}
        self.assertEqual(self.ask(ScriptedProvider([GOOD]), quiz=ScriptedProvider([fix]))["answer"], "Câu đã sửa.")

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
