import unittest

from llm import LLMJSONError, ScriptedProvider
from study.jsoncall import complete_json


class JsonCallTests(unittest.TestCase):
    def test_valid_reply_makes_one_call(self):
        p = ScriptedProvider([{"a": 1}])
        data, usage = complete_json(p, "s", "u", 100)
        self.assertEqual(data, {"a": 1})
        self.assertEqual(len(p.requests), 1)
        self.assertGreater(usage.tokens_in, 0)

    def test_bad_reply_is_asked_again_once_and_both_calls_are_counted(self):
        p = ScriptedProvider(['{"a": ', {"a": 2}])
        data, usage = complete_json(p, "s", "u", 100)
        self.assertEqual(data, {"a": 2})
        self.assertEqual(usage.tokens_in, sum(len(r["user"].split()) for r in p.requests))

    def test_two_bad_replies_raise(self):
        p = ScriptedProvider(["x", "y", {"a": 3}])
        with self.assertRaises(LLMJSONError):
            complete_json(p, "s", "u", 100)
        self.assertEqual(len(p.requests), 2)


if __name__ == "__main__":
    unittest.main()
