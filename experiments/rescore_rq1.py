"""Re-score a saved RQ1 run with the reviewed relevance labels (no model is run, the rankings are the saved ones).

  python experiments/rescore_rq1.py <review workbook> <results/run_id>

Reads the grades of docs/duyet-noi-dung/Duyet-nhan-RQ1.xlsx (sheet "Nhãn mức 2", column "Nhãn của bạn") and writes
golden/qrels-reviewed.csv plus <run>/reviewed/{metrics.json, per_question.csv, summary.md}. The locked files
(qrels-final.csv, questions-final.jsonl) stay untouched: their sha256 is in locked-config.json.

Only nDCG@5 and the strict (grade 2 only) numbers can move while every changed label stays above 0. MRR@10 and Recall
count any grade above 0, and per_question.csv keeps only the top 5, so the script stops if a label drops to 0.
First it recomputes the saved nDCG@5 with the locked labels, to prove that the formula and the rankings match the run.
"""

from __future__ import annotations

import csv
import json
import math
import random
import sys
from collections import defaultdict
from pathlib import Path

from openpyxl import load_workbook

GOLD = Path(__file__).resolve().parent / "golden"


def dcg(gains):
    return sum((2**g - 1) / math.log2(k + 2) for k, g in enumerate(gains))


def ndcg5(top, qrels):
    ideal = dcg(sorted(qrels.values(), reverse=True)[:5])
    return dcg([qrels.get(d, 0) for d in top[:5]]) / ideal if ideal else 0.0


def bootstrap(a, b, n=10_000, seed=13):  # same resampling as run_ab.py
    rng, m = random.Random(seed), len(a)
    diffs = [y - x for x, y in zip(a, b)]
    boots = sorted(sum(diffs[rng.randrange(m)] for _ in range(m)) / m for _ in range(n))
    return {"delta": sum(diffs) / m, "ci95_low": boots[int(0.025 * n)], "ci95_high": boots[int(0.975 * n) - 1]}


def main(book: Path, run: Path) -> None:
    labels = list(csv.DictReader((GOLD / "qrels-final.csv").open(encoding="utf-8-sig", newline="")))
    old = defaultdict(dict)
    for x in labels:
        old[x["question_id"]][x["chunk_id"]] = int(x["grade"])
    wb = load_workbook(book, data_only=True)
    ws = wb["Nhãn mức 2"]
    head = [str(c.value).replace("\n", " ") for c in ws[1]]
    q, c, g = head.index("Mã câu"), head.index("Mã đoạn"), head.index("Nhãn của bạn")
    graded = {(r[q], r[c]): r[g] for r in ws.iter_rows(min_row=2, values_only=True)}
    if set(graded) != {(x["question_id"], x["chunk_id"]) for x in labels if x["grade"] == "2"} or None in graded.values():
        sys.exit("The workbook does not hold exactly the grade 2 labels, or some are not reviewed.")
    w2 = wb["Câu không có trong slide"]
    if any(r[6] != "Không có" for r in w2.iter_rows(min_row=2, values_only=True)):
        sys.exit("A question marked as not in the materials was changed: the run itself has to be repeated.")
    graded = {k: int(v) for k, v in graded.items()}
    if 0 in graded.values():
        sys.exit("A label dropped to 0: MRR@10 and Recall change too, run run_ab.py again.")
    changed = sorted(k for k, v in graded.items() if v != 2)
    new = {i: {d: graded.get((i, d), v) for d, v in ds.items()} for i, ds in old.items()}

    rows = list(csv.DictReader((run / "per_question.csv").open(encoding="utf-8", newline="")))
    out, per = [], defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r["answerable"] != "True":
            continue
        i, v, top = r["qid"], r["variant"], r["top5"].split()
        if abs(ndcg5(top, old[i]) - float(r["ndcg@5"])) > 1e-4:
            sys.exit(f"{v} {i}: nDCG@5 with the locked labels does not match the saved run.")
        s = {"ndcg@5_locked": ndcg5(top, old[i]), "ndcg@5_reviewed": ndcg5(top, new[i])}
        for tag, qr in (("locked", old[i]), ("reviewed", new[i])):
            rel = {d for d, x in qr.items() if x == 2}
            if rel:
                s[f"strict_recall@5_{tag}"] = len(rel & set(top)) / len(rel)
                s[f"strict_mrr@5_{tag}"] = next((1 / (k + 1) for k, d in enumerate(top) if d in rel), 0.0)
        for k, x in s.items():
            per[v][k].append(x)
        out.append({"variant": v, "qid": i, **{k: round(x, 4) for k, x in s.items()}})
    res = {"run": run.name, "changed_labels": [list(k) for k in changed],
           "grade_counts": {t: {n: sum(x == n for d in qr.values() for x in d.values()) for n in (2, 1)} for t, qr in (("locked", old), ("reviewed", new))},
           "questions_without_grade2": [i for i, d in new.items() if 2 not in d.values()],
           "variants": {v: {k: sum(x) / len(x) for k, x in m.items()} for v, m in per.items()},
           "B_minus_A": {k: {"n": len(x), **bootstrap(x, per["hybrid_rerank"][k])} for k, x in per["hybrid"].items()},
           "note": "Labels changed after the test results were known. MRR@10, Recall@5, Recall@20, refusals and latency are those of the run."}
    dst = run / "reviewed"
    dst.mkdir(exist_ok=True)
    (dst / "metrics.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    with (dst / "per_question.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=max((list(o) for o in out), key=len))
        w.writeheader()
        w.writerows(out)
    with (GOLD / "qrels-reviewed.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["question_id", "chunk_id", "grade", "source"])
        w.writeheader()
        w.writerows({**x, "grade": new[x["question_id"]][x["chunk_id"]]} for x in labels)
    md = [f"# RQ1 với nhãn đã duyệt · {run.name}", "", f"Đổi {len(changed)} nhãn từ 2 xuống 1: " + ", ".join(f"{a} ({b.split('.')[-2]}.{b.split('.')[-1]})" for a, b in changed) + ".",
          "", "| Chỉ số | A | B | B − A [95%] |", "|---|---|---|---|"]
    for k, d in res["B_minus_A"].items():
        md.append(f"| {k} (n={d['n']}) | {res['variants']['hybrid'][k]:.4f} | {res['variants']['hybrid_rerank'][k]:.4f} | {d['delta']:+.4f} [{d['ci95_low']:+.4f}; {d['ci95_high']:+.4f}] |")
    (dst / "summary.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md), "\n", res["grade_counts"], res["questions_without_grade2"], {v: round(m["ndcg@5_reviewed"], 4) for v, m in res["variants"].items()})


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
