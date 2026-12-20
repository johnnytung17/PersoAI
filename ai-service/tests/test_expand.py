"""CHAT-09 tests: "Giải thích kỹ hơn" / "Cho ví dụ" on the same evidence. No real LLM (ScriptedProvider).

Run from the ai-service directory:  python -m unittest tests.test_expand -v
"""

import json
import unittest

from llm import LLMAdapter, ScriptedProvider
from rag.answer import REFUSAL_TEXT, Evidence
from rag.expand import MAX_WORDS, generate_expanded, validate_expanded

Q = "HAVING khác WHERE ở điểm nào?"
EV = [Evidence(f"S{k}", "Giao trinh CSDL", str(k), "GROUP BY", f"Đoạn bằng chứng số {k}.") for k in (1, 2, 3)]
TAGS = ["S1", "S2", "S3"]
GOOD = {"text": "WHERE lọc từng dòng trước khi gom nhóm [S1]. HAVING lọc nhóm sau GROUP BY nên dùng được COUNT [S2].", "insufficient_evidence": False}


def run(replies, mode="expand"):
    prov = ScriptedProvider([json.dumps(r) if isinstance(r, dict) else r for r in replies])
    return generate_expanded(LLMAdapter(prov), Q, EV, mode), prov


class ValidateTests(unittest.TestCase):
    def test_good(self):
        self.assertEqual(validate_expanded(GOOD, TAGS), [])

    def test_too_long(self):
        long = {"text": " ".join(["từ"] * (MAX_WORDS + 1)) + " [S1]", "insufficient_evidence": False}
        self.assertTrue(any(e.startswith("dài:") for e in validate_expanded(long, TAGS)))

    def test_needs_a_tag(self):
        self.assertTrue(validate_expanded({"text": "Không có thẻ.", "insufficient_evidence": False}, TAGS))

    def test_invented_tag(self):
        self.assertTrue(any("S9" in e for e in validate_expanded({"text": "Bịa [S9].", "insufficient_evidence": False}, TAGS)))


class GenerateTests(unittest.TestCase):
    def test_first_try(self):
        out, _ = run([GOOD])
        self.assertFalse(out["refusal"])
        self.assertEqual(out["attempts"], 1)

    def test_regenerates_once_then_passes(self):
        out, _ = run([{"text": "Bịa [S9].", "insufficient_evidence": False}, GOOD], mode="example")
        self.assertFalse(out["refusal"])
        self.assertEqual(out["attempts"], 2)

    def test_refuses_after_two_failures(self):
        bad = {"text": "Không có thẻ.", "insufficient_evidence": False}
        out, _ = run([bad, bad])
        self.assertTrue(out["refusal"])
        self.assertEqual(out["text"], REFUSAL_TEXT)

    def test_no_evidence_no_call(self):
        prov = ScriptedProvider([])
        out = generate_expanded(LLMAdapter(prov), Q, [], "expand")
        self.assertTrue(out["refusal"])
        self.assertEqual(out["attempts"], 0)

    def test_bad_mode(self):
        with self.assertRaises(ValueError):
            run([GOOD], mode="poem")


if __name__ == "__main__":
    unittest.main()
