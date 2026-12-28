import unittest

from llm.base import LLMResponse
from rag.answer import REFUSAL_TEXT, SYSTEM
from study.language import english_answer, has_vietnamese, in_language
from study.smalltalk import canned_reply


class Spy:
    name = "spy"

    def complete(self, system, user, *, json_mode=True, max_tokens=600):
        self.system, self.user = system, user
        return LLMResponse(text="{}", model="spy", input_tokens=0, output_tokens=0, cost_usd=0.0)


class LanguageTests(unittest.TestCase):
    def test_vietnamese_mode_is_the_provider_itself(self):
        spy = Spy()
        self.assertIs(in_language(spy, "vi"), spy)

    def test_english_mode_rewrites_the_system_prompt_only(self):
        spy = Spy()
        in_language(spy, "en").complete(SYSTEM, "Câu hỏi: tiếng Việt là gì?")
        self.assertNotIn("Tiếng Việt, câu ngắn", spy.system)
        self.assertIn("Tiếng Anh, câu ngắn", spy.system)
        self.assertTrue(spy.system.endswith("OUTPUT LANGUAGE: ENGLISH."))
        self.assertEqual(spy.user, "Câu hỏi: tiếng Việt là gì?")

    def test_fixed_replies_are_translated(self):
        out = english_answer({"answer": REFUSAL_TEXT, "directAnswer": canned_reply("xin chào")})
        self.assertTrue(out["answer"].startswith("There is not enough evidence"))
        self.assertTrue(out["directAnswer"].startswith("Hi!"))
        self.assertEqual(english_answer({"answer": "A key [S1]."})["answer"], "A key [S1].")

    def test_document_language(self):
        self.assertFalse(has_vietnamese(["A primary key identifies each row of a table."]))
        self.assertTrue(has_vietnamese(["A primary key.", "Khoá chính định danh mỗi dòng trong bảng."]))


if __name__ == "__main__":
    unittest.main()
