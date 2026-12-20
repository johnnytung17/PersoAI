"""Study features built on top of the rag/ core (20/12): course-aware prompts, exact page of a citation, quizzes from documents.

This package is separate on purpose: rag/*.py and llm/*.py are locked by sha256 in experiments/locked-config.json (RQ1, RQ2).
Nothing here changes retrieval, so the experiments still measure the same code.
"""
