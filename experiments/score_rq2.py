"""RQ2: score the blind sheet after grading, using key.json to put A/B back. Paired bootstrap like RQ1.

  ai-service/.venv/Scripts/python.exe experiments/score_rq2.py experiments/results/rq2-<time>
Reads blind-sheet.csv (graded, still UTF-8 CSV; if saved from Excel keep "CSV UTF-8") and writes scores.json next to it.
Empty cells are "not graded" and left out of that metric (paired metrics need both answers of the question).
"""

from __future__ import annotations

import csv
import json
import random
import sys
from pathlib import Path
from typing import Dict, List, Optional

CRIT = ("đúng (0-2)", "có nguồn hỗ trợ (0-2)", "từ chối hợp lý (0/1/-)", "trọng tâm (1-3)", "cô đọng (1-3)", "dễ hiểu (1-3)")
RANGE = {"đúng (0-2)": (0, 2), "có nguồn hỗ trợ (0-2)": (0, 2), "từ chối hợp lý (0/1/-)": (0, 1), "trọng tâm (1-3)": (1, 3), "cô đọng (1-3)": (1, 3), "dễ hiểu (1-3)": (1, 3)}


def num(cell: str, crit: str, where: str) -> Optional[float]:
    c = (cell or "").strip().replace(",", ".")
    if c in ("", "-"):
        return None
    try:
        v = float(c)
    except ValueError:
        sys.exit(f"Lỗi: '{cell}' không phải số ở {where}")
    lo, hi = RANGE[crit]
    if not lo <= v <= hi:
        sys.exit(f"Lỗi: {v} ngoài khoảng {lo}–{hi} ở {where}")
    return v


def bootstrap(a: List[float], b: List[float], n: int = 10_000, seed: int = 13) -> Dict[str, float]:
    rng = random.Random(seed)
    d = [y - x for x, y in zip(a, b)]
    if not d:
        return {"n": 0}
    means = sorted(sum(d[rng.randrange(len(d))] for _ in d) / len(d) for _ in range(n))
    return {"n": len(d), "b_minus_a": round(sum(d) / len(d), 4), "ci95": [round(means[int(0.025 * n)], 4), round(means[int(0.975 * n) - 1], 4)]}


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    run = Path(sys.argv[1])
    key = json.loads((run / "key.json").read_text(encoding="utf-8"))["key"]
    auto = json.loads((run / "auto-checks.json").read_text(encoding="utf-8"))
    with (run / "blind-sheet.csv").open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))

    g: Dict[str, Dict[str, Dict[str, Optional[float]]]] = {"A": {}, "B": {}}
    answerable: Dict[str, bool] = {}
    refused: Dict[str, Dict[str, bool]] = {"A": {}, "B": {}}
    answers = {(json.loads(l)["cond"], json.loads(l)["qid"]): json.loads(l) for l in (run / "answers.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()}
    pref = {"A": 0, "B": 0, "ngang": 0, "trống": 0}
    for r in rows:
        qid = r["qid"]
        answerable[qid] = r["câu hỏi có trong tài liệu"].strip() == "có"
        for slot in ("1", "2"):
            cond = key[qid][slot]
            g[cond][qid] = {c: num(r[f"{c} {slot}"], c, f"{qid} cột '{c} {slot}'") for c in CRIT}
            refused[cond][qid] = answers[(cond, qid)]["refusal"]
        p = (r["tốt hơn (1/2/ngang)"] or "").strip().lower()
        pref[key[qid][p] if p in ("1", "2") else "ngang" if p == "ngang" else "trống"] += 1

    out: Dict[str, object] = {"n_questions": len(rows), "preference": pref}
    for cond in ("A", "B"):
        qs = g[cond]
        ans = [q for q in qs if answerable[q]]
        given = [q for q in qs if not refused[cond][q]]
        vals = lambda crit, sel: [qs[q][crit] for q in sel if qs[q][crit] is not None]  # noqa: E731
        correct = vals("đúng (0-2)", ans)
        support = vals("có nguồn hỗ trợ (0-2)", given)
        ref_ok = vals("từ chối hợp lý (0/1/-)", list(qs))
        rubric = [q for q in given if all(qs[q][c] is not None for c in ("trọng tâm (1-3)", "cô đọng (1-3)", "dễ hiểu (1-3)"))]
        rubric_pass = [q for q in rubric if all(qs[q][c] >= 2 for c in ("trọng tâm (1-3)", "cô đọng (1-3)", "dễ hiểu (1-3)"))]
        out[cond] = {
            "variant": auto[cond]["variant"],
            "correct_mean_answerable": round(sum(correct) / len(correct), 3) if correct else None,
            "fully_correct_rate_answerable": round(sum(1 for v in correct if v == 2) / len(correct), 3) if correct else None,
            "supported_mean_answered": round(sum(support) / len(support), 3) if support else None,
            "refusal_reasonable_rate": round(sum(ref_ok) / len(ref_ok), 3) if ref_ok else None,
            "rubric_all_ge2_rate": round(len(rubric_pass) / len(rubric), 3) if rubric else None,
            "rubric_threshold_met (≥ 0.8)": (len(rubric_pass) / len(rubric) >= 0.8) if rubric else None,
            "n_graded_correct": len(correct), "n_graded_support": len(support), "n_rubric": len(rubric),
            "latency_p50_ms": auto[cond]["latency_p50_ms"], "latency_p95_ms": auto[cond]["latency_p95_ms"],
            "auto_pass_rate": auto[cond]["auto_pass_rate"],
        }

    def paired(crit: str, only_answerable: bool) -> Dict[str, float]:
        qids = [q for q in g["A"] if (answerable[q] or not only_answerable) and g["A"][q][crit] is not None and g["B"][q][crit] is not None]
        return bootstrap([g["A"][q][crit] for q in qids], [g["B"][q][crit] for q in qids])

    out["B_minus_A"] = {"đúng (câu trả lời được)": paired("đúng (0-2)", True), "có nguồn hỗ trợ": paired("có nguồn hỗ trợ (0-2)", False)}
    out["latency_added_ms"] = {"p50": round(auto["B"]["latency_p50_ms"] - auto["A"]["latency_p50_ms"], 1), "p95": round(auto["B"]["latency_p95_ms"] - auto["A"]["latency_p95_ms"], 1)}
    out["note"] = "Độ trễ RQ2 tính cả lời gọi LLM; A gọi LLM ít hơn vì từ chối nhiều hơn, nên chênh lệch không chỉ do re-rank."
    (run / "scores.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
