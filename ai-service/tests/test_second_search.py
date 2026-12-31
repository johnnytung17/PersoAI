"""Tests of the second search of /qa: one spelling per word (study/spelling.py) and the search in English. No model, no network.

Run from the ai-service directory:  python -m unittest tests.test_second_search -v
"""

import asyncio
import unicodedata
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import main
from llm import ScriptedProvider
from study.language import has_foreign_document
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
        prep = SimpleNamespace(retrieval=SimpleNamespace(final=[(0, score)] if score is not None else []))
        usage = Usage(model="m", tokens_in=5, tokens_out=1, cost_usd=0.001)

        def respond(rag, p, req, provider, cache):
            asked.append(req.question)
            return answer

        refused = {"refusal": True, "llm": {"called": True, "costUsd": 0.002}}
        with patch.object(main, "english_question", lambda *a: (translated, usage)), patch.object(main.qa_llm, "prepare", lambda *a: prep), patch.object(main, "answer_or_explain", respond):
            return asyncio.run(main._search_in_english(None, main.AskRequest(question="Khung nhìn là gì?"), None, {}, refused)), asked

    def test_answers_the_question_as_asked_and_counts_every_call(self):
        out, asked = self.search(0.9, {"refusal": False, "llm": {"called": True, "costUsd": 0.003}})
        self.assertEqual((out["refusal"], out["searchedAs"], asked), (False, "What is a view?", ["Khung nhìn là gì?"]))
        self.assertAlmostEqual(out["llm"]["costUsd"], 0.006)

    def test_weak_or_missing_evidence_keeps_the_refusal_without_asking_the_model(self):
        for score, translated in ((0.09, "What is a cursor?"), (None, "What is a cursor?"), (0.9, "Khung nhìn là gì?")):
            out, asked = self.search(score, {"refusal": False, "llm": {}}, translated)
            self.assertTrue(out["refusal"])
            self.assertEqual(asked, [])
            self.assertAlmostEqual(out["llm"]["costUsd"], 0.003)

    def test_not_for_greetings_budget_or_model_refusals(self):
        req = main.AskRequest(question="x")
        with patch.object(main, "_readable_chunks", lambda *a: [chunk("b.pdf", "A primary key identifies each row.")]):
            self.assertTrue(main._worth_english({"refusal": True, "llm": {"called": False}}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": False}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": True}, req, greeting=True))
            self.assertFalse(main._worth_english({"refusal": True, "llm": {"budgetExceeded": True}}, req, greeting=False))
            self.assertFalse(main._worth_english({"refusal": True, "llm": {"modelRefusal": True}}, req, greeting=False))


if __name__ == "__main__":
    unittest.main()
