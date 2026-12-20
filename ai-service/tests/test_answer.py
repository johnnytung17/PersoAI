"""L1 tests: post-check of the JSON answer + regenerate once + refusal. Does not call a real LLM (ScriptedProvider).

Run from the ai-service directory:  python -m unittest tests.test_answer -v
"""

import copy
import unittest

from llm import LLMAdapter, ScriptedProvider
from rag.answer import ANSWER_PROMPT, PROMPT_VERSION, Evidence, generate_answer, validate_answer, words

TAGS = ["S1", "S2", "S3"]
Q = "HAVING khác WHERE ở điểm nào?"
EV = [Evidence(f"S{k}", "Giao trinh CSDL", str(k), "GROUP BY", f"Đoạn bằng chứng số {k}.") for k in (1, 2, 3)]

GOOD = {
    "direct_answer": "HAVING lọc nhóm sau GROUP BY; WHERE lọc dòng trước khi gom.",
    "points": [
        {"text": "WHERE không dùng được hàm gộp như COUNT, SUM.", "cite": ["S1"]},
        {"text": "Thứ tự: FROM → WHERE → GROUP BY → HAVING → SELECT.", "cite": ["S2"]},
    ],
    "example": "SELECT lop, COUNT(*) FROM sv GROUP BY lop HAVING COUNT(*) > 30;",
    "insufficient_evidence": False,
    "followups": ["Khi nào cần cả WHERE và HAVING?"],
}


def variant(**kw):
    d = copy.deepcopy(GOOD)
    d.update(kw)
    return d


def long_text(n):
    return " ".join(["từ"] * n)


def run(replies, **kw):
    prov = ScriptedProvider(replies)
    out = generate_answer(LLMAdapter(prov), Q, EV, **kw)
    return out, prov


class ValidateTests(unittest.TestCase):
    def test_good_passes(self):
        self.assertEqual(validate_answer(GOOD, TAGS, Q), [])

    def test_over_120_words_total(self):
        d = variant(direct_answer=long_text(40), points=[{"text": long_text(30), "cite": ["S1"]}] * 3)  # 40+90 = 130
        errs = validate_answer(d, TAGS, Q)
        self.assertTrue(any("tổng 130" in e for e in errs), errs)

    def test_direct_answer_over_40_words(self):
        errs = validate_answer(variant(direct_answer=long_text(41)), TAGS, Q)
        self.assertTrue(any("direct_answer có 41" in e for e in errs), errs)

    def test_point_over_30_words(self):
        errs = validate_answer(variant(points=[{"text": long_text(31), "cite": ["S1"]}]), TAGS, Q)
        self.assertTrue(any("ý 1 có 31" in e for e in errs), errs)

    def test_more_than_3_points(self):
        pts = [{"text": f"Ý số {k}.", "cite": ["S1"]} for k in range(4)]
        errs = validate_answer(variant(points=pts), TAGS, Q)
        self.assertTrue(any("4 ý" in e for e in errs), errs)

    def test_greeting_opening(self):
        for g in ("Xin chào! HAVING lọc nhóm.", "Chào bạn, HAVING lọc nhóm.", "Hello, HAVING lọc nhóm."):
            errs = validate_answer(variant(direct_answer=g), TAGS, Q)
            self.assertTrue(any("lời chào" in e for e in errs), (g, errs))

    def test_restating_question(self):
        for s in ("Câu hỏi của bạn là HAVING khác WHERE.", "HAVING khác WHERE ở điểm nào? HAVING lọc nhóm."):
            errs = validate_answer(variant(direct_answer=s), TAGS, Q)
            self.assertTrue(any("nhắc lại câu hỏi" in e for e in errs), (s, errs))

    def test_fabricated_citation_in_cite(self):
        d = variant(points=[{"text": "Ý hợp lệ.", "cite": ["S9"]}])
        self.assertTrue(any("S9" in e for e in validate_answer(d, TAGS, Q)))

    def test_fabricated_citation_inline_text(self):
        d = variant(direct_answer="HAVING lọc nhóm [S7].")
        self.assertTrue(any("[S7]" in e for e in validate_answer(d, TAGS, Q)))

    def test_point_without_citation(self):
        d = variant(points=[{"text": "Ý không nguồn.", "cite": []}])
        self.assertTrue(any("không có thẻ" in e for e in validate_answer(d, TAGS, Q)))

    def test_insufficient_with_points_rejected(self):
        d = variant(insufficient_evidence=True)
        self.assertTrue(any("points phải rỗng" in e for e in validate_answer(d, TAGS, Q)))

    def test_insufficient_empty_points_ok(self):
        d = variant(insufficient_evidence=True, points=[], direct_answer="Không đủ bằng chứng.")
        self.assertEqual(validate_answer(d, TAGS, Q), [])

    def test_wrong_types(self):
        self.assertTrue(validate_answer({"direct_answer": 1}, TAGS, Q))

    def test_tag_not_counted_as_word(self):
        self.assertEqual(words("HAVING lọc nhóm [S1]."), 3)


class GenerateTests(unittest.TestCase):
    def test_valid_first_try(self):
        out, prov = run([GOOD])
        self.assertFalse(out["refusal"])
        self.assertEqual(out["attempts"], 1)
        self.assertEqual(len(prov.requests), 1)
        self.assertEqual(out["prompt_version"], PROMPT_VERSION)

    def test_regenerates_once_with_errors_in_prompt(self):
        bad = variant(direct_answer="Xin chào! " + GOOD["direct_answer"])
        out, prov = run([bad, GOOD])
        self.assertFalse(out["refusal"])
        self.assertEqual(out["attempts"], 2)
        self.assertEqual(len(prov.requests), 2)
        self.assertIn("lời chào", prov.requests[1]["user"])  # the error is fed back to the LLM

    def test_second_failure_refuses_with_nearest_source(self):
        bad = variant(points=[{"text": "Bịa.", "cite": ["S9"]}])
        out, prov = run([bad, bad])
        self.assertTrue(out["refusal"])
        self.assertTrue(out["insufficient_evidence"])
        self.assertEqual(out["points"], [])
        self.assertEqual(out["nearest_sources"][0]["tag"], "S1")
        self.assertEqual(len(prov.requests), 2)  # regenerates exactly once, no more

    def test_only_too_long_gets_trimmed(self):
        pts = [{"text": long_text(30), "cite": ["S1"]} for _ in range(4)]  # 4 points, 120 + direct
        bad = variant(points=pts)
        out, _ = run([bad, bad])
        self.assertFalse(out["refusal"])
        self.assertTrue(out["trimmed"])
        self.assertLessEqual(len(out["points"]), 3)
        self.assertLessEqual(words(out["direct_answer"]) + sum(words(p["text"]) for p in out["points"]), 120)

    def test_greeting_twice_is_not_trimmed_but_refused(self):
        bad = variant(direct_answer="Xin chào! HAVING lọc nhóm.")
        out, _ = run([bad, bad])
        self.assertTrue(out["refusal"])

    def test_invalid_json_then_valid(self):
        out, prov = run(["đây không phải JSON", GOOD])
        self.assertEqual(out["attempts"], 2)
        self.assertFalse(out["refusal"])

    def test_code_fenced_json_accepted(self):
        import json
        out, _ = run(["```json\n" + json.dumps(GOOD, ensure_ascii=False) + "\n```"])
        self.assertEqual(out["attempts"], 1)

    def test_model_says_insufficient(self):
        d = variant(insufficient_evidence=True, points=[], direct_answer="Tài liệu không nói về điều này.")
        out, _ = run([d])
        self.assertTrue(out["refusal"])
        self.assertEqual(out["attempts"], 1)

    def test_no_evidence_makes_no_llm_call(self):
        prov = ScriptedProvider([])
        out = generate_answer(LLMAdapter(prov), Q, [])
        self.assertTrue(out["refusal"])
        self.assertEqual(prov.requests, [])

    def test_prompt_is_versioned_and_carries_profile(self):
        self.assertTrue(ANSWER_PROMPT.version)
        _, prov = run([GOOD], learning_style="examples", explain_language="vi-en")
        u = prov.requests[0]["user"]
        self.assertIn("learning_style=examples", u)
        self.assertIn("explain_language=vi-en", u)
        self.assertIn("ví dụ ngắn trước", u)
        self.assertIn("[S3]", u)

    def test_cache_same_request(self):
        prov = ScriptedProvider([GOOD])
        llm = LLMAdapter(prov)
        generate_answer(llm, Q, EV)
        generate_answer(llm, Q, EV)  # 2nd call is served from the cache, no provider call (the provider only has 1 canned answer)
        self.assertEqual(len(prov.requests), 1)
        self.assertEqual([c.cached for c in llm.calls], [False, True])

    def test_rejected_answer_is_not_kept_in_cache(self):
        bad = variant(direct_answer="Xin chào! " + GOOD["direct_answer"])
        prov = ScriptedProvider([bad, GOOD, GOOD])
        llm = LLMAdapter(prov)
        generate_answer(llm, Q, EV)  # 1st call: the greeting is blocked, regenerated with GOOD
        out = generate_answer(llm, Q, EV)  # 2nd call: the greeting is no longer in the cache so it is called again (the bad answer is not reused)
        self.assertEqual(out["attempts"], 1)
        self.assertEqual(len(prov.requests), 3)

    def test_calls_record_prompt_version_and_tokens(self):
        prov = ScriptedProvider([GOOD])
        llm = LLMAdapter(prov)
        generate_answer(llm, Q, EV)
        c = llm.calls[0]
        self.assertEqual((c.prompt_id, c.prompt_version), ("answer", PROMPT_VERSION))
        self.assertGreater(c.input_tokens, 0)


if __name__ == "__main__":
    unittest.main()
