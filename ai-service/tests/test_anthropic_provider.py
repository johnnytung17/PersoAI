"""Tests of the Claude provider with a fake HTTP server (httpx2.MockTransport): no network calls, no API key needed.

Run from the ai-service directory:  python -m unittest tests.test_anthropic_provider -v
"""

import json
import tempfile
import unittest
from pathlib import Path

import anthropic
import httpx2

from llm import (
    HAIKU,
    SONNET,
    AnthropicProvider,
    BudgetExceeded,
    BudgetTracker,
    LLMAdapter,
    LLMRefusal,
    cost_usd,
    provider_for,
)
from rag.answer import Evidence, generate_answer

GOOD = {
    "direct_answer": "HAVING lọc nhóm sau GROUP BY; WHERE lọc dòng trước khi gom.",
    "points": [{"text": "WHERE không dùng được hàm gộp như COUNT, SUM.", "cite": ["S1"]}],
    "example": None,
    "insufficient_evidence": False,
    "followups": [],
}
EV = [Evidence("S1", "Giao trinh CSDL", "1", "GROUP BY", "Đoạn bằng chứng số 1.")]


def message(text, stop="end_turn", inp=1000, out=200, **extra):
    body = {
        "id": "msg_test", "type": "message", "role": "assistant", "model": "x",
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop, "stop_sequence": None,
        "usage": {"input_tokens": inp, "output_tokens": out},
    }
    body.update(extra)
    return body


class FakeServer:
    def __init__(self, replies):
        self.replies = list(replies)
        self.requests = []

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(json.loads(request.content))
        return httpx2.Response(200, json=self.replies.pop(0))

    def client(self):
        return anthropic.Anthropic(
            api_key="test-key-not-real",
            http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(self)),
            max_retries=0,
        )


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.spend = Path(self.dir.name) / "spend.json"

    def tracker(self, cap=10.0):
        return BudgetTracker(cap_usd=cap, path=self.spend)


class CostTests(unittest.TestCase):
    def test_haiku_cost(self):
        self.assertAlmostEqual(cost_usd(HAIKU, 1000, 200), 0.0002)

    def test_sonnet_cost(self):
        self.assertAlmostEqual(cost_usd(SONNET, 1000, 200), 0.004)

    def test_haiku_long_prompt_rate(self):
        self.assertAlmostEqual(cost_usd(HAIKU, 150_000, 1000), 150_000 * 0.5 / 1e6 + 1000 * 2.5 / 1e6)

    def test_unknown_model_rejected(self):
        with self.assertRaises(ValueError):
            cost_usd("claude-opus-5-5", 1, 1)


class ThinkingTests(Base):
    def request_body(self, task):
        srv = FakeServer([message(json.dumps(GOOD))])
        provider_for(task, self.tracker(), client=srv.client()).complete("S", "U")
        return srv.requests[0]

    def test_qa_runs_with_thinking_off_and_no_budget_tokens(self):
        body = self.request_body("qa")
        self.assertEqual(body["thinking"], {"type": "disabled"})
        self.assertEqual(body["output_config"], {"effort": "low"})

    def test_other_tasks_keep_model_default_thinking(self):
        self.assertNotIn("thinking", self.request_body("quiz"))
        self.assertNotIn("thinking", self.request_body("feedback"))

    def test_env_restores_default_thinking(self):
        import os
        os.environ["PERSOAI_THINKING"] = "adaptive"
        self.addCleanup(os.environ.pop, "PERSOAI_THINKING", None)
        self.assertNotIn("thinking", self.request_body("qa"))


class RequestShapeTests(Base):
    def test_request_has_no_sampling_params_and_right_model(self):
        srv = FakeServer([message(json.dumps(GOOD))])
        p = AnthropicProvider(HAIKU, self.tracker(), effort="low", client=srv.client())
        p.complete("SYS", "câu hỏi", max_tokens=600)
        body = srv.requests[0]
        self.assertEqual(body["model"], "claude-haiku-5-5")
        for k in ("temperature", "top_p", "top_k"):
            self.assertNotIn(k, body)
        self.assertEqual(body["system"], "SYS")
        self.assertEqual(body["messages"], [{"role": "user", "content": "câu hỏi"}])
        self.assertEqual(body["output_config"], {"effort": "low"})
        self.assertGreaterEqual(body["max_tokens"], 1500)  # leave room for thinking

    def test_last_message_is_user_no_prefill(self):
        srv = FakeServer([message("{}")])
        AnthropicProvider(SONNET, self.tracker(), client=srv.client()).complete("S", "U")
        self.assertEqual(srv.requests[0]["messages"][-1]["role"], "user")

    def test_task_to_model_mapping(self):
        t = self.tracker()
        self.assertEqual(provider_for("qa", t, client=object()).model, "claude-haiku-5-5")
        self.assertEqual(provider_for("quiz", t, client=object()).model, "claude-haiku-5-5")
        self.assertEqual(provider_for("feedback", t, client=object()).model, "claude-sonnet-5-5")
        with self.assertRaises(ValueError):
            provider_for("khac", t, client=object())

    def test_only_agreed_models_allowed(self):
        with self.assertRaises(ValueError):
            AnthropicProvider("claude-opus-5-5", self.tracker(), client=object())


class ResponseTests(Base):
    def test_text_usage_and_cost_returned(self):
        srv = FakeServer([message(json.dumps(GOOD), inp=1000, out=200)])
        r = AnthropicProvider(HAIKU, self.tracker(), client=srv.client()).complete("S", "U")
        self.assertEqual((r.input_tokens, r.output_tokens, r.model), (1000, 200, HAIKU))
        self.assertAlmostEqual(r.cost_usd, 0.0002)
        self.assertEqual(json.loads(r.text)["direct_answer"], GOOD["direct_answer"])

    def test_thinking_block_ignored_text_joined(self):
        body = message("", content=[
            {"type": "thinking", "thinking": "", "signature": "sig"},
            {"type": "text", "text": '{"a": '},
            {"type": "text", "text": "1}"},
        ])
        srv = FakeServer([body])
        r = AnthropicProvider(HAIKU, self.tracker(), client=srv.client()).complete("S", "U")
        self.assertEqual(r.text, '{"a": 1}')

    def test_refusal_raises_but_still_charged(self):
        t = self.tracker()
        srv = FakeServer([message("", stop="refusal", stop_details={"type": "refusal", "category": "cyber", "explanation": None})])
        with self.assertRaises(LLMRefusal) as cm:
            AnthropicProvider(HAIKU, t, client=srv.client()).complete("S", "U")
        self.assertEqual(cm.exception.category, "cyber")
        self.assertGreater(t.spent_usd, 0)


class BudgetTests(Base):
    def test_blocks_at_cap_without_http_call(self):
        t = self.tracker(cap=0.0003)  # 0.0002 per call
        srv = FakeServer([message("{}")] * 3)
        p = AnthropicProvider(HAIKU, t, client=srv.client())
        p.complete("S", "U")  # spends 0.0002 < cap
        p.complete("S", "U")  # spends 0.0004 >= cap
        with self.assertRaises(BudgetExceeded):
            p.complete("S", "U")
        self.assertEqual(len(srv.requests), 2)  # the 3rd call is blocked before calling the API

    def test_spend_persists_across_restart(self):
        t1 = self.tracker()
        t1.add(1.25)
        t2 = self.tracker()
        self.assertAlmostEqual(t2.spent_usd, 1.25)

    def test_cap_survives_restart_blocks(self):
        self.tracker().add(10.0)
        with self.assertRaises(BudgetExceeded):
            self.tracker(cap=10.0).check()

    def test_two_providers_share_one_budget(self):
        t = self.tracker()
        s1, s2 = FakeServer([message("{}")]), FakeServer([message("{}")])
        AnthropicProvider(HAIKU, t, client=s1.client()).complete("S", "U")
        AnthropicProvider(SONNET, t, client=s2.client()).complete("S", "U")
        self.assertAlmostEqual(t.spent_usd, 0.0002 + 0.004)


class EndToEndTests(Base):
    def test_generate_answer_through_claude_provider(self):
        srv = FakeServer([message(json.dumps(GOOD, ensure_ascii=False))])
        llm = LLMAdapter(AnthropicProvider(HAIKU, self.tracker(), effort="low", client=srv.client()))
        out = generate_answer(llm, "HAVING khác WHERE ở điểm nào?", EV)
        self.assertFalse(out["refusal"])
        self.assertEqual(out["attempts"], 1)
        self.assertIn("[S1]", srv.requests[0]["messages"][0]["content"])
        self.assertGreater(llm.calls[0].cost_usd, 0)


if __name__ == "__main__":
    unittest.main()
