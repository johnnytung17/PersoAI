"""Prompts for a course other than the built-in one.

The locked prompts (rag/answer.py, rag/expand.py) name "môn Cơ sở dữ liệu". For any other course this wrapper swaps that
name just before the call; for the built-in course the provider is used as is, so its prompt stays byte-identical to RQ2.
"""

from __future__ import annotations

import re

from llm.base import LLMProvider, LLMResponse

BUILT_IN = "csdl"
_LOCKED_NAME = "môn Cơ sở dữ liệu"
_SQL_HINT = " (có thể là câu lệnh SQL ngắn)"


def clean_course_name(name: str) -> str:
    """One line, no quotes or braces, ≤ 80 characters (the name is typed by the student)."""
    return re.sub(r"\s+", " ", re.sub(r"[\"'`{}<>\r\n]", " ", name or "")).strip()[:80]


class CourseProvider:
    def __init__(self, inner: LLMProvider, course_name: str):
        self.inner = inner
        self.name = inner.name
        self.label = f"môn {course_name}" if course_name else "đại học"

    def complete(self, system: str, user: str, *, json_mode: bool = True, max_tokens: int = 600) -> LLMResponse:
        return self.inner.complete(system.replace(_LOCKED_NAME, self.label), user.replace(_SQL_HINT, "", 1), json_mode=json_mode, max_tokens=max_tokens)


def provider_for_course(provider: LLMProvider, course: str, course_name: str) -> LLMProvider:
    return provider if course == BUILT_IN else CourseProvider(provider, clean_course_name(course_name))
