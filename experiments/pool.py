"""Pooling for golden qrels (M1): Top-10 of A (hybrid) ∪ Top-10 of B (hybrid_rerank) per question, minus chunks already labelled.

Retrieval only (no LLM, no cost). Uses the same ai-service/rag core and the same experiments/configs as run_ab.py.
The output lists the *unlabelled* candidates, to be read and graded by hand (guide: golden/annotation-guide.md).
It records NO metrics and does not touch the config, so it is safe to run on test questions before the config is locked.

Run (from the PersoAI root):
  ai-service\\.venv\\Scripts\\python experiments\\pool.py --golden experiments\\golden\\questions-v3.jsonl --out experiments\\golden\\pool-v3.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-service"))

from rag import RagPipeline, load_config, load_corpus, make_encoder  # noqa: E402

EXP = ROOT / "experiments"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--golden", default=str(EXP / "golden" / "questions-v3.jsonl"))
    ap.add_argument("--out", default=str(EXP / "golden" / "pool-v3.json"))
    ap.add_argument("--depth", type=int, default=10)
    args = ap.parse_args()

    cfgs = {n: load_config(EXP / "configs" / f"{n}.yaml") for n in ("hybrid", "hybrid_rerank")}
    first = cfgs["hybrid"]
    chunks = load_corpus(first.path(first.corpus))
    encoder = make_encoder(first)
    pipes = {n: RagPipeline(c, chunks, encoder) for n, c in cfgs.items()}
    questions = [json.loads(l) for l in Path(args.golden).read_text(encoding="utf-8").splitlines() if l.strip()]

    out = {"depth": args.depth, "golden": Path(args.golden).name, "corpus_hash": pipes["hybrid"].corpus_hash, "questions": []}
    for q in questions:
        rank = {}
        for name, pipe in pipes.items():
            r = pipe.retrieve(q["question"], q["owner"], q["course"])
            rank[name] = [chunks[i].id for i, _ in r.ranked][: args.depth]
        pool = list(dict.fromkeys(rank["hybrid"] + rank["hybrid_rerank"]))
        unjudged = [c for c in pool if c not in q["qrels"]]
        by_id = {c.id: c for c in chunks}
        out["questions"].append({
            "id": q["id"], "split": q["split"], "question": q["question"], "answerable": q["answerable"],
            "A_top": rank["hybrid"], "B_top": rank["hybrid_rerank"], "pool_size": len(pool),
            "unjudged": [{"chunk": c, "A_rank": rank["hybrid"].index(c) + 1 if c in rank["hybrid"] else None,
                          "B_rank": rank["hybrid_rerank"].index(c) + 1 if c in rank["hybrid_rerank"] else None,
                          "quote": " ".join(by_id[c].quote.split())} for c in unjudged],
        })
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    tot = sum(len(x["unjudged"]) for x in out["questions"])
    print(f"{len(questions)} câu, {tot} ứng viên chưa có nhãn -> {args.out}")
    for x in out["questions"]:
        print(x["id"], x["split"], "ans" if x["answerable"] else "noans", "pool", x["pool_size"], "unjudged", len(x["unjudged"]))


if __name__ == "__main__":
    main()
