"""Event loop for uvicorn:  python -m uvicorn main:app --port 5000 --loop loop:new_event_loop

On Windows the default (proactor) loop closes the listening socket when a waiting connection is reset before it is accepted
(WinError 64), e.g. a caller that gives up while torch holds the only thread. The process then stays alive but no longer
answers on its port. The selector loop keeps listening. Nothing here uses asyncio subprocesses, the one thing it lacks on Windows.
"""

import asyncio
import sys


def new_event_loop() -> asyncio.AbstractEventLoop:
    return asyncio.SelectorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
