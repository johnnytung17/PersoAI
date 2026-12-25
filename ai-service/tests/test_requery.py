"""Tests of study/requery.py (question without accents / in English → accented Vietnamese). No model, no network.

Run from the ai-service directory:  python -m unittest tests.test_requery -v
"""

import asyncio
import logging
import sys
import unittest

import loop
from llm import ScriptedProvider
from study.requery import lacks_accents, vietnamese_question


class RequeryTests(unittest.TestCase):
    def setUp(self):
        logging.getLogger("requery").setLevel(logging.ERROR)  # failures below are intended
        self.addCleanup(logging.getLogger("requery").setLevel, logging.NOTSET)

    def test_only_questions_without_accents(self):
        for q in ("gia tran la gi", "What is consumer surplus?"):
            self.assertTrue(lacks_accents(q), q)
        for q in ("Giá trần là gì?", "JOIN là gì", "đo co gian", "???", "SQL", "12 34", ""):
            self.assertFalse(lacks_accents(q), q)

    def test_rewrite_is_used_and_counted(self):
        p = ScriptedProvider([{"question": " Giá trần\nlà gì? "}])
        question, usage = vietnamese_question(p, "gia tran la gi", "Kinh tế vi mô")
        self.assertEqual(question, "Giá trần là gì?")
        self.assertEqual(len(p.requests), 1)
        self.assertGreater(usage.tokens_in, 0)

    def test_unusable_reply_keeps_the_original(self):
        for reply in ("không phải json", {}, {"question": " "}, {"question": 5}, {"question": "x" * 501}):
            with self.subTest(reply=reply):
                self.assertEqual(vietnamese_question(ScriptedProvider([reply]), "gia tran la gi")[0], "gia tran la gi")


class LoopTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "win32", "only Windows needs another loop")
    def test_windows_gets_the_selector_loop(self):
        lp = loop.new_event_loop()
        self.addCleanup(lp.close)
        self.assertIsInstance(lp, asyncio.SelectorEventLoop)


if __name__ == "__main__":
    unittest.main()
