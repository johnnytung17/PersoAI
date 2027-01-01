"""Tests of the second search of /qa: one spelling per word (study/spelling.py) and the search in English. No model, no network.

Run from the ai-service directory:  python -m unittest tests.test_second_search -v
"""

import asyncio
import unicodedata
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import main
from llm import BudgetExceeded, ScriptedProvider
from rag.answer import Evidence
from study.glossary import is_database_course, terms_in, unnamed_terms
from study.language import SEARCH_FAILED, english_answer, has_foreign_document
from study.quiz import Usage
from study.requery import english_question
from study.spelling import one_spelling


class SpellingTests(unittest.TestCase):
    def test_both_placements_become_one(self):
        for typed, kept in (("Khoá ngoại dùng để làm gì?", "Khóa ngoại dùng để làm gì?"), ("CHUẨN HOÁ", "CHUẨN HÓA"), ("Xoá, khoẻ, thuỷ, huỷ", "Xóa, khỏe, thủy, hủy"), ("hoà toạ doạ", "hòa tọa dọa")):
            self.assertEqual(one_spelling(typed), kept)
            self.assertEqual(one_spelling(kept), kept)

    def test_other_words_are_untouched(self):
        for q in ("quý, quỳ, quỷ, quỹ", "hoàn toàn, khoảng, thoát, loại, ngoại", "khuỷu, suýt, thuyết", "What is a view?", "SELECT * FROM a", ""):
            self.assertEqual(one_spelling(q), q)

    def test_accents_typed_as_two_characters(self):
        self.assertEqual(one_spelling(unicodedata.normalize("NFD", "Khoá chính là gì?")), "Khóa chính là gì?")


def chunk(doc, quote):
    return SimpleNamespace(doc=doc, quote=quote)


class EnglishSearchTests(unittest.TestCase):
    def test_only_with_a_document_in_another_language(self):
        vi = [chunk("a.pdf", "Khóa chính xác định duy nhất mỗi dòng của bảng."), chunk("a.pdf", "SELECT id FROM t WHERE x = 1")]
        self.assertFalse(has_foreign_document(vi))
        self.assertFalse(has_foreign_document([]))
        self.assertTrue(has_foreign_document(vi + [chunk("b.pdf", "A primary key identifies each row.")]))

    def test_failed_translation_keeps_the_question(self):
        self.assertEqual(english_question(ScriptedProvider([{"question": "What is a view?"}]), "Khung nhìn là gì?")[0], "What is a view?")
        self.assertEqual(english_question(ScriptedProvider(["hỏng"]), "Khung nhìn là gì?")[0], "Khung nhìn là gì?")

    def search(self, score, answer, translated="What is a view?"):
        asked = []
        prep = SimpleNamespace(retrieval=SimpleNamespace(final=[(0, score)] if score is not None else []), evidence=[])
        usage = Usage(model="m", tokens_in=5, tokens_out=1, cost_usd=0.001)

        def respond(rag, p, req, provider, cache):
            asked.append(req.question)
            return answer

        refused = {"refusal": True, "llm": {"called": True, "costUsd": 0.002}}
        with patch.object(main, "english_question", lambda *a: (translated, usage)), patch.object(main.qa_llm, "prepare", lambda *a: prep), patch.object(main, "answer_or_explain", respond):
            return asyncio.run(main._search_in_english(None, main.AskRequest(question="Khung nhìn là gì?"), None, {}, refused)), asked

    def test_answers_the_question_as_asked_and_counts_every_call(self):
        out, asked = self.search(0.9, {"refusal": False, "llm": {"called": True, "costUsd": 0.003}})
        self.assertEqual((out["refusal"], out["searchedAs"], asked), (False, "What is a view?", ["Khung nhìn là gì? (tiếng Anh: What is a view?)"]))
        self.assertAlmostEqual(out["llm"]["costUsd"], 0.006)

    def test_weak_or_missing_evidence_keeps_the_refusal_without_asking_the_model(self):
        for score, translated in ((0.09, "What is a cursor?"), (None, "What is a cursor?"), (0.9, "Khung nhìn là gì?")):
            out, asked = self.search(score, {"refusal": False, "llm": {}}, translated)
            self.assertTrue(out["refusal"])
            self.assertEqual(asked, [])
            self.assertAlmostEqual(out["llm"]["costUsd"], 0.003)

    def test_an_unnamed_concept_is_refused_without_asking_the_model(self):
        asked = []
        prep = SimpleNamespace(retrieval=SimpleNamespace(final=[(0, 0.9)]), evidence=[Evidence("S1", "a.pdf", "tr.1", "", "Closure of a set of attributes")])
        req = main.AskRequest(question="Phủ tối thiểu là gì?", course="csdl")
        refused = {"refusal": True, "llm": {"called": True}}
        with patch.object(main, "english_question", lambda *a: ("What is a minimal cover?", Usage())), patch.object(main.qa_llm, "prepare", lambda *a: prep), patch.object(main, "answer_or_explain", lambda *a: asked.append(a)):
            out = asyncio.run(main._search_in_english(None, req, None, {}, refused))
        self.assertEqual((out["refusal"], asked), (True, []))

    def test_not_for_greetings_budget_or_model_refusals(self):
        req = main.AskRequest(question="x")
        with patch.object(main, "_readable_chunks", lambda *a: [chunk("b.pdf", "A primary key identifies each row.")]):
            self.assertTrue(main._worth_english({"refusal": True, "llm": {"called": False}}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": False}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": True}, req, greeting=True))
            self.assertFalse(main._worth_english({"refusal": True, "llm": {"budgetExceeded": True}}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": True, "llm": {"modelRefusal": True}}, req, greeting=False))


class GlossaryTests(unittest.TestCase):
    def test_terms_of_a_question(self):
        for q, terms in (
            ("Thực thể kết hợp là gì?", ["associative entity"]),
            ("thuc the yeu la gi", ["weak entity"]),
            ("Khóa thay thế khác khóa chính chỗ nào?", ["alternate key", "primary key"]),
            ("Phụ thuộc hàm bộ phận là gì?", ["partial functional dependency"]),  # the longest term, not "functional dependency"
            ("What is a view?", []),
            ("Trigger thể hiện ở đâu?", []),
        ):
            self.assertEqual([en for _, en in terms_in(q)], terms, q)

    def test_a_concept_the_passages_never_name(self):
        closure = "Closure of a set of attributes X: the minimal superkey, and every dependency it covers."
        self.assertEqual(unnamed_terms("Phủ tối thiểu là gì?", [closure]), ["minimal (canonical) cover"])
        self.assertEqual(unnamed_terms("Phép chia là gì?", ["Selection σ and project ∏"]), ["division (÷)"])
        self.assertEqual(unnamed_terms("Phủ tối thiểu là gì?", ["A canonical cover of F has no redundant dependency."]), [])
        self.assertEqual(unnamed_terms("Phủ tối thiểu là gì?", ["Tìm phủ tối thiểu của F."]), [])
        self.assertEqual(unnamed_terms("Khóa dự tuyển là gì?", ["nothing"]), [])  # other terms are left to the evidence score

    def test_only_in_a_database_course(self):
        self.assertTrue(is_database_course("csdl", ""))
        self.assertTrue(is_database_course("c-12", "Cơ sở dữ liệu nâng cao"))
        self.assertFalse(is_database_course("c-13", "Sinh học đại cương"))

    def test_terms_are_sent_to_the_translator(self):
        sent = []

        class Spy:
            def complete(self, system, user, **_):
                sent.append(user)
                return ScriptedProvider([{"question": "What is an associative entity?"}]).complete(system, user)

        english_question(Spy(), "Thực thể kết hợp là gì?", "CSDL", terms_in("Thực thể kết hợp là gì?"))
        english_question(Spy(), "Khung cảnh là gì?", "CSDL")
        self.assertIn("Thuật ngữ: thuc the ket hop = associative entity\n", sent[0])
        self.assertNotIn("Thuật ngữ", sent[1])


class FailedSearchTests(unittest.TestCase):
    def failing(self, error):
        class Broken:
            def complete(self, *_, **__):
                raise error

        return Broken()

    def test_a_failed_translation_says_why(self):
        for error, why in ((BudgetExceeded("x"), "budget"), (TimeoutError(), "error")):
            question, usage = english_question(self.failing(error), "Khung nhìn là gì?")
            self.assertEqual((question, usage.failed), ("Khung nhìn là gì?", why))
            out = {"refusal": True, "llm": {"called": False}}
            main._note_failure(out, usage)
            self.assertEqual(main._ai_failure(out), why)

    def test_a_refusal_after_a_complete_search_is_a_refusal(self):
        self.assertEqual(main._ai_failure({"refusal": True, "llm": {"called": True}}), "")
        self.assertEqual(main._ai_failure({"refusal": False, "llm": {"searchFailed": "error"}}), "")
        self.assertEqual(main._ai_failure({"refusal": True, "llm": {"budgetExceeded": True}}), "budget")

    def test_the_message_has_an_english_version(self):
        self.assertIn("failed while searching", english_answer({"answer": SEARCH_FAILED})["answer"])


class FailedExplanationTests(unittest.TestCase):
    def test_a_failed_call_is_reported_as_a_failure(self):
        def broken(*a, **k):
            raise TimeoutError()

        with patch.object(main.qa_llm, "respond_followup", broken), patch.object(main.qa_llm, "_base", lambda rag, p, text, refusal, sources: {"answer": text, "refusal": refusal, "sources": sources}):
            out = main._followup(None, None, "View là gì?", main.AskRequest(question="View là gì?", mode="example"), None, {})
        self.assertEqual((out["refusal"], main._ai_failure(out)), (True, "error"))


class FollowUpTests(unittest.TestCase):
    """"Cho ví dụ" under an answer found with the English search uses the same passages."""

    def ask(self, score, **fields):
        searched, asked = [], []

        def prepare(rag, question, *_):
            searched.append(question)
            return SimpleNamespace(retrieval=SimpleNamespace(final=[(0, score)]), question=question)

        def follow(rag, prep, question, mode, *_, **__):
            asked.append((prep.question, question))
            return {"answer": "x [S1]", "refusal": False, "sources": [], "llm": {"called": True}}

        provider = ScriptedProvider([])
        main.state.update(rag=None, llm={"qa": provider}, llm_cache={}, focus=None)
        try:
            with patch.object(main.qa_llm, "prepare", prepare), patch.object(main.qa_llm, "respond_followup", follow):
                asyncio.run(main.qa(main.AskRequest(question="Khung nhìn là gì?", mode="example", **fields)))
        finally:
            main.state.clear()
        return searched, asked

    def test_same_passages_as_the_answer(self):
        _, asked = self.ask(0.9, searched_as="What is a view?")
        self.assertEqual(asked, [("What is a view?", "Khung nhìn là gì? (tiếng Anh: What is a view?)")])

    def test_without_an_english_search_or_with_weak_evidence(self):
        self.assertEqual(self.ask(0.9)[1], [("Khung nhìn là gì?", "Khung nhìn là gì?")])
        self.assertEqual(self.ask(0.05, searched_as="What is a cursor?")[1], [("Khung nhìn là gì?", "Khung nhìn là gì?")])


if __name__ == "__main__":
    unittest.main()
