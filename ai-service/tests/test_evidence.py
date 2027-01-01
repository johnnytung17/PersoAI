import json
import unittest

from llm.base import LLMResponse
from rag.corpus import Chunk
from study import evidence

CHUNK = Chunk(id="c1", text="", quote="Hiệu ứng siêu liên hợp càng lớn khi số liên kết C-H ở vị trí alpha càng nhiều.", doc="Chuong 3.pdf", page="tr.5", section="", course="hoa", owner="u1", kind="course", before="", after="")


class Provider:
    name = "scripted"

    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls = 0

    def complete(self, system, user, *, json_mode=True, max_tokens=600):
        self.calls += 1
        return LLMResponse(text=json.dumps(self.replies.pop(0), ensure_ascii=False))


def run(*replies, chunks=(CHUNK,)):
    p = Provider(*replies)
    out, _ = evidence.find(p, "Hóa đại cương", "Đặc điểm của siêu liên hợp:", ["A", "B"], 1, list(chunks))
    return out, p.calls


def reply(evidence_text, verdict="supports", passage="C1"):
    return {"verdict": verdict, "passage": passage, "evidence": evidence_text, "explanation": "vì vậy"}


class EvidenceTest(unittest.TestCase):
    def test_verbatim_excerpt_is_cited(self):
        out, _ = run(reply("số liên kết C-H ở vị trí alpha càng nhiều"))
        self.assertEqual(out["verdict"], "supports")
        self.assertEqual(out["source"]["doc"], "Chuong 3.pdf")

    def test_invented_excerpt_is_never_shown(self):
        out, calls = run(reply("siêu liên hợp tắt dần theo mạch carbon"), reply("siêu liên hợp tắt dần theo mạch carbon"))
        self.assertEqual((out, calls), ({"verdict": "none"}, 2))

    def test_unknown_passage_is_rejected(self):
        bad = reply("số liên kết C-H ở vị trí alpha", passage="C9")
        self.assertEqual(run(bad, bad)[0], {"verdict": "none"})

    def test_next_passages_are_read_when_the_first_prove_nothing(self):
        other = CHUNK.model_copy(update={"id": "x", "quote": "Đoạn không liên quan."}) if hasattr(CHUNK, "model_copy") else __import__("dataclasses").replace(CHUNK, id="x", quote="Đoạn không liên quan.")
        out, calls = run({"verdict": "none"}, reply("số liên kết C-H ở vị trí alpha càng nhiều"), chunks=[other] * 6 + [CHUNK])
        self.assertEqual((out["verdict"], calls), ("supports", 2))
        self.assertEqual(run({"verdict": "none"}, {"verdict": "none"}, chunks=[other] * 30), ({"verdict": "none"}, 2))

    def test_none_stops_at_once_and_no_passage_means_no_call(self):
        self.assertEqual(run({"verdict": "none"}), ({"verdict": "none"}, 1))
        self.assertEqual(run(chunks=()), ({"verdict": "none"}, 0))


if __name__ == "__main__":
    unittest.main()
