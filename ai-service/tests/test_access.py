"""Who may call ai-service (access.py) and how long it waits for Claude."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from access import refusal, shared_key

KEY = "k" * 40


def ask(path="/doc/page", host="localhost:5000", key=KEY, known=KEY):
    headers = {"host": host, **({"x-ai-key": key} if key is not None else {})}
    got = refusal(path, headers, known)
    return got and got[0]


class AccessTests(unittest.TestCase):
    def test_backend_is_served(self):
        for host in ("localhost:5000", "127.0.0.1:5000", "localhost", "[::1]:5000", "[::1]"):
            self.assertIsNone(ask(host=host), host)

    def test_missing_or_wrong_key(self):
        for key in (None, "", "x", KEY + "k", "khoá"):
            self.assertEqual(ask(key=key), 401, key)
        self.assertEqual(ask(key="", known=""), 401)

    def test_other_host_even_with_key(self):
        for host in ("evil.example", "evil.example:5000", "localhost.evil.example", "", "127.0.0.1.evil.example:5000"):
            self.assertEqual(ask(host=host), 403, host)
        self.assertEqual(ask(path="/health", host="evil.example", key=None), 403)

    def test_health_is_open(self):
        self.assertIsNone(ask(path="/health", key=None))
        self.assertEqual(ask(path="/health/../doc/page", key=None), 401)

    def test_extra_hosts(self):
        with mock.patch.dict(os.environ, {"AI_ALLOWED_HOSTS": "ai-service, Other.local"}):
            self.assertIsNone(ask(host="ai-service:5000"))
            self.assertIsNone(ask(host="other.local"))

    def test_key_file_is_created_once_and_shared(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ):
            os.environ.pop("AI_SERVICE_KEY", None)
            path = Path(d) / "data" / "ai-service.key"
            first = shared_key(path)
            self.assertEqual(len(first), 64)
            self.assertEqual(shared_key(path), first)
            path.write_text("from-the-backend\n", encoding="utf-8")
            self.assertEqual(shared_key(path), "from-the-backend")
            os.environ["AI_SERVICE_KEY"] = "from-env"
            self.assertEqual(shared_key(path), "from-env")


class AppTests(unittest.TestCase):
    """The real app, without loading the models (no lifespan)."""

    def call(self, path, headers, method="GET"):
        import asyncio

        import main

        sent = []

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            sent.append(message)

        scope = {"type": "http", "method": method, "path": path, "raw_path": path.encode(), "query_string": b"", "headers": [(k.encode(), v.encode()) for k, v in headers.items()], "http_version": "1.1", "scheme": "http", "server": ("127.0.0.1", 5000), "client": ("127.0.0.1", 1), "root_path": ""}
        with mock.patch.dict(os.environ, {"AI_SERVICE_KEY": KEY}):
            asyncio.run(main.app(scope, receive, send))
        return next(m["status"] for m in sent if m["type"] == "http.response.start")

    def test_every_route_needs_the_key(self):
        import main

        routes = [(r.path, m) for r in main.app.routes for m in r.methods if r.path != "/health"]
        self.assertGreater(len(routes), 15)
        for path, method in routes:
            self.assertEqual(self.call(path, {"host": "localhost:5000"}, method), 401, f"{method} {path}")
            self.assertEqual(self.call(path, {"host": "evil.example", "x-ai-key": KEY}, method), 403, f"{method} {path}")

    def test_no_api_documentation(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.call(path, {"host": "localhost:5000", "x-ai-key": KEY}), 404, path)

    def test_claude_is_not_waited_for_endlessly(self):
        import main

        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test"}):
            providers = main._providers(tracker=mock.Mock())
        self.assertEqual(set(providers), {"qa", "quiz", "feedback", "json"})
        self.assertEqual(providers["json"].model, providers["qa"].model)
        for name, p in providers.items():
            self.assertLessEqual(p.client.timeout * (1 + p.client.max_retries), 240, name)
        self.assertLessEqual(providers["qa"].client.timeout, 30)


if __name__ == "__main__":
    unittest.main()
