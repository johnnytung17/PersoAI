"""M1: merge golden v3 (hand/Claude-read labels) with the pooled labels (Sonnet 5.5, unreviewed) into the final golden set.

Writes experiments/golden/questions-final.jsonl, qrels-final.csv (question_id, chunk_id, grade, source), split.json and
questions-dev.jsonl (the 20 dev questions only, for run_ab.py during development). Hand labels win over pooled ones.
Run from the repo root: python experiments/golden/finalize.py
"""
import csv, json
from pathlib import Path

G = Path(__file__).resolve().parent
qs = [json.loads(l) for l in open(G / "questions-v3.jsonl", encoding="utf-8")]
src = {(q["id"], c): "hand" for q in qs for c in q["qrels"]}
for r in csv.DictReader(open(G / "qrels-pool-v3.csv", encoding="utf-8")):
    q = next(x for x in qs if x["id"] == r["question_id"])
    if r["chunk_id"] not in q["qrels"]:
        q["qrels"][r["chunk_id"]] = int(r["grade"])
        src[(q["id"], r["chunk_id"])] = "pool-sonnet-5-5"
for q in qs:
    assert q["answerable"] == bool(q["qrels"]), q["id"]
with open(G / "questions-final.jsonl", "w", encoding="utf-8", newline="\n") as f:
    for q in qs:
        f.write(json.dumps(q, ensure_ascii=False) + "\n")
with open(G / "questions-dev.jsonl", "w", encoding="utf-8", newline="\n") as f:
    for q in qs:
        if q["split"] == "dev":
            f.write(json.dumps(q, ensure_ascii=False) + "\n")
with open(G / "qrels-final.csv", "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["question_id", "chunk_id", "grade", "source"])
    for q in qs:
        for c, g in q["qrels"].items():
            w.writerow([q["id"], c, g, src[(q["id"], c)]])
split = {s: [q["id"] for q in qs if q["split"] == s] for s in ("dev", "test")}
json.dump(split, open(G / "split.json", "w", encoding="utf-8"), indent=1)
n = lambda s: sum(1 for v in src.values() if v == s)
print(len(qs), "câu;", {k: len(v) for k, v in split.items()}, "| nhãn hand", n("hand"), "pool", n("pool-sonnet-5-5"))
