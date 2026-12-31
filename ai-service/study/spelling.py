"""One spelling for a Vietnamese question before it is searched.

"khoá" and "khóa", "thuỷ" and "thủy" are the same word with the tone mark on the other vowel, and an accent can be typed as
one character or as two. The encoder and the re-ranker see different tokens for them, so one spelling was answered and the
other refused. The older placement ("khóa") is the one kept: it is the one used in the questions of RQ1 and RQ2, so those
are searched exactly as they were measured. No model here.
"""

from __future__ import annotations

import re
import unicodedata

# The tone moves only in an open syllable ending in oa, oe or uy: "hoàn", "khuỷu" have one spelling, and in "quý" the u belongs to "qu".
_TONE_ON_LAST = re.compile(r"(?:(o)([àáảãạèéẻẽẹ])|(?<!q)(u)([ỳýỷỹỵ]))(?![^\W_])", re.I)


def _move(m: re.Match) -> str:
    first, last = (m[1], m[2]) if m[1] else (m[3], m[4])
    base, tone = unicodedata.normalize("NFD", last)
    return unicodedata.normalize("NFC", first + tone) + base


def one_spelling(text: str) -> str:
    return _TONE_ON_LAST.sub(_move, unicodedata.normalize("NFC", text))
