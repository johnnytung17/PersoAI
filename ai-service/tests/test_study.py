"""Tests of study/ (course prompts, exact page of a citation, quiz from documents). No model, no network.

Run from the ai-service directory:  python -m unittest tests.test_study -v
"""

import json
import random
import unittest

import numpy as np

from llm import ScriptedProvider
from rag.answer import SYSTEM
from rag.corpus import chunk_from_row
from study.course import CourseProvider, clean_course_name, provider_for_course
from study.focus import FocusFinder, add_focus, find_page, page_range, passages_of
from study.quiz import QuizError, Target, check_question, generate, outline, pick_passages

TEXT = "Giá trần là mức giá cao nhất do nhà nước quy định. Khi giá trần thấp hơn giá cân bằng thì xảy ra thiếu hụt hàng hoá."


def chunk(i, quote=TEXT, doc="KTVM.pdf", page="tr.1–3"):
    return chunk_from_row({"id": f"u.k.{i}", "owner": "u", "course": "k", "kind": "course", "doc": doc, "page": page, "section": "Chương 1", "before": "", "quote": quote, "after": ""})


def question(**kw):
    q = {
        "passage": "C1",
        "skill": "understand",
        "stem": "Giá trần thấp hơn giá cân bằng gây ra điều gì?",
        "correct": "Thiếu hụt hàng hoá",
        "wrong": [
            {"text": "Dư thừa hàng hoá", "why": "Dư thừa là do giá sàn."},
            {"text": "Cung tăng", "why": "Giá thấp làm cung giảm."},
            {"text": "Cầu giảm", "why": "Giá thấp làm cầu tăng."},
        ],
        "evidence": "giá trần thấp hơn giá cân bằng thì xảy ra thiếu hụt",
        "hint": "So lượng cung và lượng cầu ở mức giá đó.",
        "why_correct": "Lượng cầu vượt lượng cung.",
    }
    q.update(kw)
    return q


def solver(system, user):
    """Answers each listed question with its true option, as a careful reader would."""
    items = json.loads(user.split("Câu hỏi:\n")[1])
    return json.dumps({"answers": [{"id": i["id"], "answer": i["options"].index("Thiếu hụt hàng hoá")} for i in items]})


class CourseTests(unittest.TestCase):
    def test_built_in_course_keeps_the_locked_prompt(self):
        p = ScriptedProvider([])
        self.assertIs(provider_for_course(p, "csdl", "Cơ sở dữ liệu"), p)

    def test_other_course_is_named_in_the_prompt(self):
        p = ScriptedProvider(["{}"])
        CourseProvider(p, "Kinh tế vi mô").complete(SYSTEM, "x")
        self.assertIn("môn Kinh tế vi mô", p.requests[0]["system"])
        self.assertNotIn("Cơ sở dữ liệu", p.requests[0]["system"])

    def test_course_name_is_one_clean_line(self):
        self.assertEqual(clean_course_name('A"\nB{x}'), "A B x")
        self.assertEqual(len(clean_course_name("x" * 300)), 80)


class FocusTests(unittest.TestCase):
    PAGES = ["Mục lục", "Giá trần là mức giá cao nhất do nhà nước quy định.", "Khi giá trần thấp hơn giá cân bằng thì xảy ra thiếu hụt hàng hoá."]

    def finder(self):
        vocab = ["cao", "thiếu"]
        return FocusFinder(lambda ts: np.array([[float(v in t.lower()) for v in vocab] for t in ts]))

    def test_page_range(self):
        self.assertEqual(page_range("tr.17–28"), (17, 28))
        self.assertEqual(page_range("tr.5"), (5, 5))
        self.assertIsNone(page_range(""))

    def test_title_only_page_is_skipped(self):
        self.assertEqual([p.page for p in passages_of(TEXT, "tr.1–3", self.PAGES)], [2, 3])

    def test_without_pdf_uses_windows_of_the_chunk(self):
        got = passages_of("từ " * 130, "", [])
        self.assertEqual([len(p.text.split()) for p in got], [60, 60, 10])
        self.assertTrue(all(p.page is None for p in got))

    def test_each_point_gets_its_own_page(self):
        src = {"tag": "S1", "doc": "KTVM.pdf", "page": "tr.1–3", "quote": TEXT}
        out = {"answer": "", "sources": [src], "points": [{"text": "Mức giá cao nhất", "cite": ["S1"]}, {"text": "Gây thiếu hụt", "cite": ["S1"]}]}
        add_focus(out, "q", self.finder(), lambda d: self.PAGES)
        self.assertEqual([p["focus"]["S1"]["page"] for p in out["points"]], [2, 3])
        self.assertEqual(out["sources"][0]["focus"]["page"], 2)

    def test_free_text_uses_the_sentence_with_the_tag(self):
        out = {"answer": "Có mức giá cao nhất. Việc này gây thiếu hụt [S1].", "sources": [{"tag": "S1", "doc": "d", "page": "tr.1–3", "quote": TEXT}]}
        add_focus(out, "q", self.finder(), lambda d: self.PAGES)
        self.assertEqual(out["sources"][0]["focus"]["page"], 3)

    def test_find_page_is_verbatim(self):
        self.assertEqual(find_page("thấp hơn giá cân bằng", "tr.1–3", self.PAGES), 3)
        self.assertIsNone(find_page("không có câu này", "tr.1–3", self.PAGES))


class OutlineTests(unittest.TestCase):
    def test_maps_passages_to_chunks_and_merges_names(self):
        reply = {"topics": [{"name": "Giá trần", "passages": [1, 2]}, {"name": "giá  trần", "passages": [3]}, {"name": "Sai", "passages": [9]}]}
        topics, usage = outline(ScriptedProvider([reply]), "Kinh tế", "KTVM.pdf", [chunk(i) for i in range(3)], ["Giá sàn"])
        self.assertEqual(topics, [{"name": "Giá trần", "chunks": ["u.k.0", "u.k.1", "u.k.2"]}])
        self.assertGreater(usage.tokens_in, 0)

    def test_long_document_is_grouped_without_losing_chunks(self):
        p = ScriptedProvider([{"topics": [{"name": "Giá trần", "passages": list(range(1, 51))}]}])
        topics, _ = outline(p, "Kinh tế", "KTVM.pdf", [chunk(i) for i in range(150)], [])
        self.assertEqual(len(topics[0]["chunks"]), 150)

    def test_fails_when_nothing_usable(self):
        with self.assertRaises(QuizError):
            outline(ScriptedProvider(["không phải json", {"topics": []}]), "K", "d", [chunk(1)], [])


class QuestionTests(unittest.TestCase):
    def setUp(self):
        self.passages = {"C1": (["Giá trần"], chunk(1))}

    def reject(self, **kw):
        return check_question(question(**kw), self.passages, [])

    def test_good(self):
        self.assertIsNone(self.reject())

    def test_rejects(self):
        self.assertIn("nguyên văn", self.reject(evidence="giá trần luôn làm giảm phúc lợi xã hội"))
        self.assertIn("nguyên văn", self.reject(evidence="Giá trần"))
        self.assertIn("giống nhau", self.reject(correct="dư thừa  hàng hoá"))
        self.assertIn("tất cả", self.reject(correct="Tất cả các đáp án trên"))
        self.assertIn("3 đáp án sai", self.reject(wrong=[]))
        self.assertIn("passage", self.reject(passage="C9"))
        self.assertIn("lộ đáp án", self.reject(hint="Đó là thiếu hụt hàng hoá."))
        self.assertIn("thiếu", self.reject(stem=" "))
        self.assertIn("trùng", check_question(question(), self.passages, ["Giá trần thấp hơn giá cân bằng gây ra điều gì"]))

    def test_skill_must_be_known_and_match_the_request(self):
        self.assertIn("skill", self.reject(skill="guess"))
        self.assertIsNone(check_question(question(skill="apply"), self.passages, [], "apply"))
        self.assertIn("apply", check_question(question(), self.passages, [], "apply"))

    def test_excerpt_ignores_line_breaks_and_case(self):
        self.assertIsNone(self.reject(evidence="GIÁ TRẦN thấp hơn\n giá cân bằng, thì xảy ra"))

    def test_options_that_differ_only_in_symbols_are_allowed(self):
        self.assertIsNone(self.reject(correct="x > 5", wrong=[{"text": t, "why": "sai"} for t in ("x < 5", "x = 5", "x >= 5")]))


class GenerateTests(unittest.TestCase):
    def run_gen(self, replies, n=1, seed=1):
        return generate(ScriptedProvider(replies), "Kinh tế", [Target("Giá trần", [chunk(1)])], n, [], random.Random(seed))

    def test_key_and_explanations_follow_the_shuffle(self):
        keys = set()
        why = {w["text"]: w["why"] for w in question()["wrong"]}
        for seed in range(12):
            items, _, _ = self.run_gen([{"questions": [question()]}, solver], seed=seed)
            it = items[0]
            keys.add(it["key"])
            self.assertEqual(it["options"][it["key"]], "Thiếu hụt hàng hoá")
            self.assertEqual(it["whyWrong"], [why[o] for i, o in enumerate(it["options"]) if i != it["key"]])
        self.assertGreater(len(keys), 1)

    def test_question_the_solver_disagrees_with_is_dropped(self):
        def unsure(system, user):
            return json.dumps({"answers": [{"id": 0, "answer": -1}]})

        second = question(stem="Nhà nước đặt giá trần để làm gì trên thị trường?")
        with self.assertRaises(QuizError):
            self.run_gen([{"questions": [question()]}, unsure, {"questions": [second]}, unsure])

    def test_second_round_fills_the_gap_and_reports_errors(self):
        p = ScriptedProvider([{"questions": [question(evidence="câu bịa không có trong tài liệu")]}, {"questions": [question()]}, solver])
        items, dropped, _ = generate(p, "Kinh tế", [Target("Giá trần", [chunk(1)])], 1, [], random.Random(1))
        self.assertEqual((len(items), dropped["invalid"]), (1, 1))
        self.assertIn("nguyên văn", p.requests[1]["user"])

    def test_other_skills_are_used_when_none_has_the_wanted_one(self):
        q = question()
        other = next(s for s in ("apply", "analyze", "understand", "remember") if s != q["skill"])
        provider = ScriptedProvider([{"questions": [q]}, solver])
        items, dropped, _ = generate(provider, "Kinh tế", [Target("Giá trần", [chunk(1)])], 1, [], random.Random(1), other)
        self.assertEqual([i["skill"] for i in items], [q["skill"]])
        self.assertEqual(dropped, {"invalid": 0, "unsolved": 0})

    def test_source_is_kept_without_the_internal_label(self):
        items, _, _ = self.run_gen([{"questions": [question()]}, solver])
        self.assertEqual(items[0]["source"]["doc"], "KTVM.pdf")
        self.assertNotIn("passage", items[0])

    def test_passages_are_shared_between_topics(self):
        targets = [Target("A", [chunk(i) for i in range(10)]), Target("B", [chunk(i) for i in range(10, 12)])]
        got = pick_passages(targets, 4, random.Random(0))
        self.assertEqual(sorted(t[0] for t, _ in got.values()), ["A", "A", "B", "B"])

    def test_passage_with_two_topics_needs_the_question_to_name_one(self):
        shared = chunk(1)
        targets = [Target("Giá trần", [shared]), Target("Cân bằng", [shared])]
        p = ScriptedProvider([{"questions": [question(topic="Khác"), question(topic="cân bằng")]}, solver])
        items, dropped, _ = generate(p, "Kinh tế", targets, 1, [], random.Random(0))
        self.assertEqual([i["topic"] for i in items], ["Cân bằng"])
        self.assertEqual(dropped["invalid"], 1)

    def test_short_document_is_shown_whole_when_looking_for_topics(self):
        p = ScriptedProvider([{"topics": [{"name": "Giá trần", "passages": [1]}]}])
        outline(p, "Kinh tế", "d", [chunk(1, "từ " * 300 + "cuối")], [])
        self.assertIn("cuối", p.requests[0]["user"])


if __name__ == "__main__":
    unittest.main()
