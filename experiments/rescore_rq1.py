"""Re-score a saved RQ1 run with the reviewed relevance labels (no model is run, the rankings are the saved ones).

  python experiments/rescore_rq1.py <results/run_id> <review workbook> [<review workbook> ...]

Reads the column "Nhãn của bạn" of the workbooks in docs/duyet-noi-dung (Duyet-nhan-RQ1.xlsx: grade 2 labels and the
unanswerable questions, Duyet-nhan-RQ1-muc1.xlsx: grade 1 labels) and writes golden/qrels-reviewed.csv plus
<run>/reviewed/{metrics.json, per_question.csv, summary.md}. The locked files (qrels-final.csv, questions-final.jsonl)
stay untouched: their sha256 is in locked-config.json.

per_question.csv keeps only the top 5 of each ranking. That is enough as long as a relevant chunk is still in the top 5
(MRR@10) and Recall@20 was 1 before a label dropped to 0 (it stays 1). Otherwise the top 20 is read from
<run>/reviewed/top20.json ({variant: {question: [chunk ids]}}), written by
  ai-service/.venv/Scripts/python.exe experiments/rescore_rq1.py --top20 <results/run_id> dense
which runs that retrieval again and stops unless the top 5 of every question equals the saved one.
A question that a reviewer found in the slides ("Có trong slide") stops the script, unless it is named with
  --in-picture t39
which is only right when the answer is in a picture of a slide, so that no indexed chunk holds it: the question then
stays out of the ranking metrics as before, and metrics.json and summary.md name it.
First it recomputes the saved metrics with the locked labels, to prove that the formulas and the rankings match the run.
"""

from __future__ import annotations

import csv
import json
import math
import random
import re
import sys
from collections import defaultdict
from pathlib import Path

GOLD = Path(__file__).resolve().parent / "golden"


def dcg(gains):
    return sum((2**g - 1) / math.log2(k + 2) for k, g in enumerate(gains))


def ndcg5(top, qrels):
    ideal = dcg(sorted(qrels.values(), reverse=True)[:5])
    return dcg([qrels.get(d, 0) for d in top[:5]]) / ideal if ideal else 0.0


def scores(top, qrels, saved, dropped, top20):
    """MRR@10, nDCG@5, Recall@5 and Recall@20 of one question; saved = its row in the run, dropped = a label went to 0."""
    rel = {d for d, x in qrels.items() if x > 0}
    hits = [k for k, d in enumerate(top[:5]) if d in rel]
    if dropped and (not hits or float(saved["recall@20"]) < 1):
        if not top20:
            sys.exit(f"{saved['variant']} {saved['qid']}: the saved top 5 is not enough, run --top20 {saved['variant']} first.")
        hits10 = [k for k, d in enumerate(top20[:10]) if d in rel]
        saved = {"mrr@10": 1 / (hits10[0] + 1) if hits10 else 0.0, "recall@20": len(rel & set(top20)) / len(rel)}
    s = {"mrr@10": 1 / (hits[0] + 1) if hits else float(saved["mrr@10"]), "ndcg@5": ndcg5(top, qrels),
         "recall@5": len(hits) / len(rel), "recall@20": float(saved["recall@20"])}
    strict = {d for d, x in qrels.items() if x == 2}
    if strict:
        s["strict_recall@5"] = len(strict & set(top[:5])) / len(strict)
        s["strict_mrr@5"] = next((1 / (k + 1) for k, d in enumerate(top[:5]) if d in strict), 0.0)
    return s


def bootstrap(a, b, n=10_000, seed=13):  # same resampling as run_ab.py
    rng, m = random.Random(seed), len(a)
    diffs = [y - x for x, y in zip(a, b)]
    boots = sorted(sum(diffs[rng.randrange(m)] for _ in range(m)) / m for _ in range(n))
    return {"delta": sum(diffs) / m, "ci95_low": boots[int(0.025 * n)], "ci95_high": boots[int(0.975 * n) - 1]}


def save_top20(run: Path, variant: str) -> None:
    root = GOLD.parents[1]
    sys.path.insert(0, str(root / "ai-service"))
    from rag import RagPipeline, load_config

    pipe = RagPipeline(load_config(GOLD.parent / "configs" / f"{variant}.yaml"))
    saved = {r["qid"]: r["top5"].split() for r in csv.DictReader((run / "per_question.csv").open(encoding="utf-8", newline="")) if r["variant"] == variant}
    got = {}
    for q in map(json.loads, (GOLD / "questions-test.jsonl").read_text(encoding="utf-8").splitlines()):
        got[q["id"]] = [pipe.chunks[i].id for i, _ in pipe.retrieve(q["question"], q["owner"], q["course"]).ranked]
        if got[q["id"]][:5] != saved[q["id"]]:
            sys.exit(f"{variant} {q['id']}: the top 5 differs from the saved run.")
    path = run / "reviewed" / "top20.json"
    path.parent.mkdir(exist_ok=True)
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    path.write_text(json.dumps({**data, variant: got}, indent=1), encoding="utf-8")
    print(f"{path}: {variant}, {len(got)} questions, top 5 equal to the saved run")


def main(run: Path, books: list, in_picture: set) -> None:
    labels = list(csv.DictReader((GOLD / "qrels-final.csv").open(encoding="utf-8-sig", newline="")))
    old = defaultdict(dict)
    for x in labels:
        old[x["question_id"]][x["chunk_id"]] = int(x["grade"])
    from openpyxl import load_workbook  # the system Python has it, the ai-service venv does not

    graded, found = {}, set()
    for book in books:
        for ws in load_workbook(book, data_only=True):
            head = [str(c.value).replace("\n", " ") for c in ws[1]]
            rows = list(ws.iter_rows(min_row=2, values_only=True))
            if "Nhãn của bạn" in head:
                q, c, g = head.index("Mã câu"), head.index("Mã đoạn"), head.index("Nhãn của bạn")
                # a chunk id is one word: ignore anything pasted after it in the cell
                graded.update({(r[q], re.match(r"[\w.-]+", r[c]).group(0)): r[g] for r in rows if r[q]})
            elif "Kết luận của bạn" in head:
                q, g = head.index("Mã câu"), head.index("Kết luận của bạn")
                found |= {r[q] for r in rows if r[q] and r[g] != "Không có"}
    if found != in_picture:
        sys.exit(f"Questions marked as not in the materials were changed: {sorted(found)}, named with --in-picture: {sorted(in_picture)}. "
                 "If the indexed text holds the answer, the run itself has to be repeated.")
    if not set(graded) <= {(x["question_id"], x["chunk_id"]) for x in labels} or not set(graded.values()) <= {0, 1, 2}:
        sys.exit("The workbooks hold unknown labels, or some labels are not reviewed.")
    new = {i: {d: int(graded.get((i, d), v)) for d, v in ds.items()} for i, ds in old.items()}
    changed = [(i, d, v, new[i][d]) for i, ds in old.items() for d, v in ds.items() if new[i][d] != v]

    extra = run / "reviewed" / "top20.json"
    top20 = json.loads(extra.read_text(encoding="utf-8")) if extra.exists() else {}
    out, per = [], defaultdict(lambda: defaultdict(list))
    for r in csv.DictReader((run / "per_question.csv").open(encoding="utf-8", newline="")):
        if r["answerable"] != "True":
            continue
        i, v, top = r["qid"], r["variant"], r["top5"].split()
        row = {"variant": v, "qid": i}
        for tag, qr, dropped in (("locked", old[i], False), ("reviewed", new[i], 0 in new[i].values())):
            s = scores(top, qr, r, dropped, top20.get(v, {}).get(i))
            if tag == "locked" and any(abs(s[k] - float(r[k])) > 1e-4 for k in ("mrr@10", "ndcg@5", "recall@5")):
                sys.exit(f"{v} {i}: the metrics with the locked labels do not match the saved run.")
            for k, x in s.items():
                per[v][f"{k}_{tag}"].append(x)
                row[f"{k}_{tag}"] = round(x, 4)
        out.append(row)
    a, b = per["hybrid"], per["hybrid_rerank"]
    res = {"run": run.name, "reviewed_labels": len(graded), "all_labels": len(labels),
           "changed_labels": [{"question": i, "chunk": d, "from": x, "to": y} for i, d, x, y in changed],
           "answer_only_in_a_picture": sorted(in_picture),
           "grade_counts": {t: {n: sum(x == n for d in qr.values() for x in d.values()) for n in (2, 1, 0)} for t, qr in (("locked", old), ("reviewed", new))},
           "questions_without_grade2": [i for i, d in new.items() if 2 not in d.values()],
           "variants": {v: {k: sum(x) / len(x) for k, x in m.items()} for v, m in per.items()},
           "B_minus_A": {k: {"n": len(x), **bootstrap(x, b[k])} for k, x in a.items()},
           "B_better_worse_equal": {k: [sum(y - x > 1e-9 for x, y in zip(a[k], b[k])), sum(x - y > 1e-9 for x, y in zip(a[k], b[k])),
                                        sum(abs(x - y) <= 1e-9 for x, y in zip(a[k], b[k]))] for k in a if k.endswith("_reviewed")},
           "note": "Labels changed after the test results were known. Refusals and latency are those of the run."}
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
        w.writerows({**x, "grade": new[x["question_id"]][x["chunk_id"]]} for x in labels if new[x["question_id"]][x["chunk_id"]])
    md = [f"# RQ1 với nhãn đã duyệt · {run.name}", "", f"Đã duyệt {len(graded)}/{len(labels)} nhãn, đổi {len(changed)} nhãn:", ""]
    md += [f"- {i} · {d.split('csdl.')[1]}: {x} → {y}" for i, d, x, y in changed]
    if in_picture:
        md += ["", f"Câu {', '.join(sorted(in_picture))}: đáp án chỉ nằm trong hình của slide, không có trong văn bản đã lập chỉ mục; vẫn để ngoài các chỉ số xếp hạng."]
    md += ["", "| Chỉ số | Dense | A | B | B − A [95%] |", "|---|---|---|---|---|"]
    for k, d in res["B_minus_A"].items():
        md.append(f"| {k} | " + " | ".join(f"{res['variants'][v][k]:.4f}" for v in ("dense", "hybrid", "hybrid_rerank"))
                  + f" | {d['delta']:+.4f} [{d['ci95_low']:+.4f}; {d['ci95_high']:+.4f}] |")
    (dst / "summary.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md), "\n", res["grade_counts"], res["questions_without_grade2"], res["B_better_worse_equal"])


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if sys.argv[1] == "--top20":
        save_top20(Path(sys.argv[2]), sys.argv[3])
        sys.exit()
    args, pictures = sys.argv[1:], set()
    if "--in-picture" in args:
        k = args.index("--in-picture")
        pictures = set(args[k + 1].split(","))
        del args[k:k + 2]
    main(Path(args[0]), [Path(x) for x in args[1:]], pictures)
