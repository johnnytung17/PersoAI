"""Who may call ai-service: only the backend, which knows the shared key.

Every endpoint trusts the `owner` it is given, so without this any program or web page that reaches the port could read
another student's documents. The key is AI_SERVICE_KEY, otherwise data/ai-service.key (not in git), written by whichever of
the two services starts first (backend/src/llm/ai-service.ts does the same).
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import Mapping, Optional, Tuple

LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}
OPEN_PATHS = {"/health"}  # says whether the service runs, nothing about students


def shared_key(path: Path) -> str:
    """Read every time: the file may be written by the backend after this service has started."""
    key = os.environ.get("AI_SERVICE_KEY", "")
    if key:
        return key
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with open(path, "x", encoding="utf-8") as f:
                f.write(secrets.token_hex(32))
        except FileExistsError:  # the backend wrote it in the meantime
            pass
    return path.read_text(encoding="utf-8").strip()


def refusal(path: str, headers: Mapping[str, str], key: str) -> Optional[Tuple[int, str]]:
    """(HTTP status, message) when the request must not be served, None when it may be."""
    allowed = LOCAL_HOSTS | {h.strip().lower() for h in os.environ.get("AI_ALLOWED_HOSTS", "").split(",") if h.strip()}
    host = headers.get("host", "").lower()
    name = host if host.endswith("]") else host.rsplit(":", 1)[0]
    if name not in allowed:  # a web page whose own domain name was pointed at this computer (DNS rebinding)
        return 403, "Host không được phép."
    if path in OPEN_PATHS:
        return None
    # An empty key would match a request without one.
    if not key or not secrets.compare_digest(headers.get("x-ai-key", "").encode(), key.encode()):
        return 401, "Chỉ backend PersoAI được gọi dịch vụ này (thiếu hoặc sai X-AI-Key)."
    return None
