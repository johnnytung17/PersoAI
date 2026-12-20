"""Small-talk tests: greetings/thanks without the LLM, the classify-and-reply call, and failures keeping the refusal. No real LLM.

Run from the ai-service directory:  python -m unittest tests.test_smalltalk -v
"""

import json
import unittest

from llm import ScriptedProvider
from study.smalltalk import as_chat_answer, canned_reply, chat_reply

REFUSED = {"answer": "Không đủ bằng chứng.", "refusal": True, "sources": [], "llm": {"called": False}}


class CannedTests(unittest.TestCase):
    def test_greetings(self):
        for q in ("Chào bạn", "chào", "Xin chào!", "hello", "Hi bạn"):
            self.assertIn("Chào bạn", canned_reply(q) or "", q)

    def test_thanks(self):
        self.assertTrue(canned_reply("Cảm ơn bạn nhiều"))

    def test_course_question_is_not_canned(self):
        for q in ("Chào bạn, HAVING khác WHERE thế nào?", "Trigger là gì?", "bạn là ai"):
            self.assertIsNone(canned_reply(q), q)

    def test_course_name_is_used(self):
        self.assertIn("Cơ sở dữ liệu", canned_reply("chào", "Cơ sở dữ liệu"))


class ChatReplyTests(unittest.TestCase):
    def run_reply(self, text):
        return chat_reply(ScriptedProvider([text]), "bạn là ai?", [], "Cơ sở dữ liệu")

    def test_chat_kind_returns_reply(self):
        reply, _kind, _ = self.run_reply(json.dumps({"kind": "chat", "reply": "Mình là Trợ lý học tập của PersoAI. [S1]"}))
        self.assertEqual(reply, "Mình là Trợ lý học tập của PersoAI.")

    def test_general_kind_is_flagged(self):
        reply, kind, _ = self.run_reply(json.dumps({"kind": "general", "reply": "Thủ đô của Pháp là Paris."}))
        self.assertEqual((reply, kind), ("Thủ đô của Pháp là Paris.", "general"))

    def test_needs_docs_keeps_refusal(self):
        reply, _kind, _ = self.run_reply(json.dumps({"kind": "needs_docs", "reply": ""}))
        self.assertIsNone(reply)

    def test_bad_output_keeps_refusal(self):
        reply, _kind, _ = self.run_reply("không phải JSON")
        self.assertIsNone(reply)

    def test_empty_chat_reply_keeps_refusal(self):
        reply, _kind, _ = self.run_reply(json.dumps({"kind": "chat", "reply": "  "}))
        self.assertIsNone(reply)


class AsChatAnswerTests(unittest.TestCase):
    def test_not_a_refusal_and_no_sources(self):
        out = as_chat_answer({**REFUSED, "directAnswer": "x", "points": []}, "Chào bạn!")
        self.assertFalse(out["refusal"])
        self.assertTrue(out["chat"])
        self.assertEqual((out["answer"], out["sources"]), ("Chào bạn!", []))
        self.assertNotIn("points", out)
        self.assertNotIn("general", out)
        self.assertTrue(as_chat_answer(REFUSED, "Paris.", general=True)["general"])


if __name__ == "__main__":
    unittest.main()
