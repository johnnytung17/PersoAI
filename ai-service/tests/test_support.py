"""Second reading of answers, rewrite check, and the page opened for a citation. No network, no models."""

import json
import unittest

import numpy as np

from llm.base import LLMResponse
from study.focus import FocusFinder, Passage
from study.followup import keeps_subject
from study.glossary import english_terms
from study.support import check_answer, needs_reading


class Fake:
    name = "fake"

    def __init__(self, reply):
        self.reply, self.calls = reply, 0

    def complete(self, *a, **k):
        self.calls += 1
        if isinstance(self.reply, Exception):
            raise self.reply
        return LLMResponse(json.dumps(self.reply), 1, 1, "fake")


def structured():
    pts = [{"text": "Ý một", "cite": ["S1"]}, {"text": "Ý hai", "cite": ["S2"]}]
    return {"answer": "Có. Ý một Ý hai", "directAnswer": "Có.", "points": pts, "sources": [{"tag": "S1"}, {"tag": "S2"}], "refusal": False}


NONE = {"unsupported": [], "opening": "", "missing": ""}
DOCS = [("S1", "một"), ("S2", "hai")]


class SupportTest(unittest.TestCase):
    def check(self, reply, out=None, cache=None):
        p = Fake(reply)
        return (*check_answer(p, "Có phải không?", out or structured(), DOCS, {} if cache is None else cache), p)

    def test_which_answers_are_read(self):
        out = structured()
        for q in ("View có cập nhật được không?", "is 3NF always BCNF?", "Cho R(A, B, C), tìm khoá", "A → B thì sao", "Thực vật C4 khác C3 thế nào?", "So sánh WHERE và HAVING", "What is the difference? compare 2NF vs 3NF"):
            self.assertTrue(needs_reading(q, out), q)
        self.assertFalse(needs_reading("LEFT JOIN là gì?", out))
        self.assertTrue(needs_reading("LEFT JOIN là gì?", {**out, "extended": True}))
        self.assertFalse(needs_reading("Có phải không?", {**out, "refusal": True}))

    def test_nothing_wrong_changes_nothing(self):
        result, out, _, _ = self.check(NONE)
        self.assertEqual((result, out), ("ok", structured()))

    def test_unfounded_point_and_its_source_go(self):
        result, out, _, _ = self.check({**NONE, "unsupported": [3]})
        self.assertEqual(result, "ok")
        self.assertEqual([p["text"] for p in out["points"]], ["Ý một"])
        self.assertEqual([s["tag"] for s in out["sources"]], ["S1"])
        self.assertEqual(out["answer"], "Có. Ý một")

    def test_opening_that_contradicts_is_rewritten(self):
        _, out, _, _ = self.check({**NONE, "opening": "Không."})
        self.assertEqual((out["directAnswer"], out["answer"]), ("Không.", "Không. Ý một Ý hai"))

    def test_nothing_left_is_refused(self):
        self.assertEqual(self.check({**NONE, "unsupported": [2, 3]})[0], "refuse")
        self.assertEqual(self.check({**NONE, "unsupported": [1]})[0], "refuse")

    def test_missing_data_is_asked_for(self):
        result, out, _, _ = self.check({**NONE, "missing": "Bạn cho mình tập phụ thuộc hàm nhé?"})
        self.assertEqual((result, out["answer"]), ("ask", "Bạn cho mình tập phụ thuộc hàm nhé?"))

    def test_free_text(self):
        free = {"answer": "Đúng một [S1]. Bịa hai [S2]. Đúng ba [S1].", "extended": True, "sources": [{"tag": "S1"}, {"tag": "S2"}]}
        result, out, _, _ = self.check({**NONE, "unsupported": [2]}, free)
        self.assertEqual((result, out["answer"]), ("ok", "Đúng một [S1]. Đúng ba [S1]."))
        self.assertEqual([s["tag"] for s in out["sources"]], ["S1"])
        self.assertEqual(self.check({**NONE, "unsupported": [1, 2]}, free)[0], "refuse")

    def test_failures_and_cache(self):
        for bad in (TimeoutError(), {"unsupported": "x"}, {}):
            self.assertEqual(self.check(bad)[0], "unknown")
        self.assertEqual(self.check({"unsupported": [99, True, "1"], "opening": None, "missing": 3})[0], "ok")
        cache = {}
        self.check(NONE, cache=cache)
        self.assertEqual(self.check(TimeoutError(), cache=cache)[0], "ok")


class RewriteTest(unittest.TestCase):
    def test_subject_is_kept(self):
        self.assertTrue(keeps_subject("còn 3NF thì sao?", "3NF là gì và khác 2NF thế nào?"))
        self.assertTrue(keeps_subject("cho ví dụ khác", "Cho một ví dụ khác về LEFT JOIN"))
        self.assertTrue(keeps_subject("nó dùng khi nào?", "Khi nào dùng HAVING?"))
        self.assertFalse(keeps_subject("còn 3NF thì sao?", "2NF là gì?"))
        self.assertFalse(keeps_subject("Trigger là gì?", "Phép chiếu là gì?"))


class NamedPageTest(unittest.TestCase):
    def best(self, claim, *texts):
        f = FocusFinder(lambda ts: np.array([[1.0, 0.0]] * len(ts)))  # every page equally close
        return f.best(claim, [Passage(i, t) for i, t in enumerate(texts, 1)]).page

    def test_page_with_the_name_wins(self):
        self.assertEqual(self.best("Quan hệ đạt 3NF khi không có phụ thuộc bắc cầu", "First normal form 1NF atomic", "Second 2NF partial", "Third 3NF no transitive"), 3)
        self.assertEqual(self.best("GROUP BY gom nhóm", "ORDER BY sorts rows", "GROUP BY collects rows"), 2)

    def test_contents_page_comes_last(self):
        self.assertEqual(self.best("3NF", "Contents 1NF 2NF 3NF", "3NF removes dependencies", "1NF atomic"), 2)


class EnglishTermsTest(unittest.TestCase):
    def test_terms_and_names(self):
        self.assertIn("projection", english_terms("Phép chiếu trong đại số quan hệ làm gì?"))
        self.assertEqual(english_terms("Lệnh nào xoá hẳn? DROP TABLE"), "DROP TABLE")
        self.assertEqual(english_terms("Thủ đô của nước Pháp là gì? Paris"), "")
