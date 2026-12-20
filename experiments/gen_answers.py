"""RQ2: generate the answers of conditions A (hybrid) and B (hybrid + re-rank) on the same questions, then a blind sheet.

Same generator, same prompt (answer-v2), same LLM for A and B; only retrieval differs (SRS RQ2, SDD 4.4).
Output in experiments/results/rq2-<time>/:
  answers.jsonl     every answer with its condition, sources, latency and LLM usage (NOT for the grader)
  blind-sheet.csv   for the grader: each question with "Trả lời 1" / "Trả lời 2" in random order, empty score columns
  key.json          which of 1/2 is A or B (do not open before grading is finished)
  auto-checks.json  automatic layer of SDD 4.4 (words, points, valid [S] tags, no greeting) per condition
Then grade blind-sheet.csv and run score_rq2.py.

Run from the repo root (needs ai-service/.env with ANTHROPIC_API_KEY; costs are counted against the shared cap):
  ai-service/.venv/Scripts/python.exe experiments/gen_answers.py --golden D:/.../experiments/golden/questions-test.jsonl
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import random
import sys
from datetime import datetime
from pathlib import Path
from statistics import median
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-service"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")

from llm import BudgetTracker, provider_for  # noqa: E402
from rag import PROD_CONFIG, RagPipeline, load_config, load_corpus, make_encoder, qa_llm  # noqa: E402
from rag.answer import PROMPT_VERSION, validate_answer  # noqa: E402

EXP = ROOT / "experiments"
CONDS = {"A": "hybrid", "B": "hybrid_rerank"}
SEED = 2026


def load_env(path: Path) -> None:
    """Same rule as ai-service/main.py: KEY=VALUE, keep variables already set. Values are never printed."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip().strip('"').strip("'")
        if v:
            os.environ.setdefault(k.strip(), v)


def check_lock() -> None:
    lock = json.loads((EXP / "locked-config.json").read_text(encoding="utf-8"))
    bad = [p for p, h in lock["sha256"].items() if hashlib.sha256((ROOT / p).read_bytes()).hexdigest() != h]
    if bad:
        sys.exit(f"Lỗi: file khác cấu hình đã khoá: {', '.join(bad)}")
    if lock.get("answer_prompt_version") != PROMPT_VERSION:
        sys.exit(f"Lỗi: prompt {PROMPT_VERSION} khác bản đã khoá {lock.get('answer_prompt_version')}")


def pct(xs: List[float], p: float) -> float:
    s = sorted(xs)
    if not s:
        return 0.0
    k = (len(s) - 1) * p
    f = int(k)
    return s[f] + (s[min(f + 1, len(s) - 1)] - s[f]) * (k - f)


def src_text(sources: List[Dict[str, Any]]) -> str:
    return "\n".join(f"[{s['tag']}] {s['doc']} {s['page']}: {s['quote'][:220]}" for s in sources) or "(không có nguồn)"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--golden", required=True)
    ap.add_argument("--limit", type=int, default=0, help="chỉ chạy N câu đầu (thử)")
    args = ap.parse_args()

    load_env(ROOT / "ai-service" / ".env")
    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("Lỗi: chưa có ANTHROPIC_API_KEY trong ai-service/.env")
    check_lock()

    golden = Path(args.golden).resolve()
    questions = [json.loads(l) for l in golden.read_text(encoding="utf-8").splitlines() if l.strip()]
    if args.limit:
        questions = questions[: args.limit]
    cfgs = {c: load_config(EXP / "configs" / f"{n}.yaml") for c, n in CONDS.items()}
    if cfgs["B"].behaviour() != load_config(PROD_CONFIG).behaviour():
        sys.exit("Lỗi: hybrid_rerank.yaml khác config/prod.yaml")
    chunks = load_corpus(cfgs["A"].path(cfgs["A"].corpus))
    encoder = make_encoder(cfgs["A"])
    pipes = {c: RagPipeline(cfg, chunks, encoder) for c, cfg in cfgs.items()}

    tracker = BudgetTracker()
    provider = provider_for("qa", tracker)
    spent0 = tracker.spent_usd
    cache: Dict[str, Dict[str, Any]] = {}

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out = EXP / "results" / f"rq2-{stamp}"
    out.mkdir(parents=True)
    rows: List[Dict[str, Any]] = []
    for c, pipe in pipes.items():
        for q in questions[:2]:  # warm-up, retrieval only
            pipe.retrieve(q["question"], q["owner"], q["course"])
        for q in questions:
            prep = qa_llm.prepare(pipe, q["question"], q["owner"], q["course"])
            r = qa_llm.respond(pipe, prep, q["question"], provider, cache)
            if r.get("llm", {}).get("budgetExceeded"):
                sys.exit("Dừng: chạm trần chi phí LLM. Không có kết quả RQ2 đầy đủ.")
            rows.append({
                "cond": c, "variant": CONDS[c], "qid": q["id"], "question": q["question"], "answerable": q["answerable"],
                "answer": r["answer"], "refusal": r["refusal"], "sources": r["sources"],
                "directAnswer": r.get("directAnswer"), "points": r.get("points"),
                "latency_ms": r["latencyMs"], "llm": r.get("llm"),
            })
            print(f"{c} {q['id']} refusal={r['refusal']} {r['latencyMs']:.0f}ms", flush=True)

    with (out / "answers.jsonl").open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    # Automatic layer (SDD 4.4): only for answers that were not refusals and came from the LLM.
    auto: Dict[str, Any] = {}
    for c in CONDS:
        mine = [r for r in rows if r["cond"] == c]
        checked = [r for r in mine if not r["refusal"] and r["directAnswer"] is not None]
        ok = [r for r in checked if not validate_answer({"direct_answer": r["directAnswer"], "points": r["points"], "example": None,
                                                         "insufficient_evidence": False, "followups": []},
                                                        [s["tag"] for s in r["sources"]] + [f"S{k}" for k in range(1, 6)], r["question"])]
        lat = [r["latency_ms"] for r in mine]
        auto[c] = {
            "variant": CONDS[c], "n": len(mine), "answered": len(checked), "auto_pass": len(ok),
            "auto_pass_rate": round(len(ok) / len(checked), 3) if checked else None,
            "refused_answerable": sum(1 for r in mine if r["answerable"] and r["refusal"]),
            "answered_unanswerable": sum(1 for r in mine if not r["answerable"] and not r["refusal"]),
            "latency_p50_ms": round(median(lat), 1), "latency_p95_ms": round(pct(lat, 0.95), 1),
        }
    auto["llm_cost_usd"] = round(tracker.spent_usd - spent0, 4)
    auto["prompt_version"] = PROMPT_VERSION
    auto["golden"] = str(golden.relative_to(ROOT)).replace("\\", "/")
    auto["golden_sha256"] = hashlib.sha256(golden.read_bytes()).hexdigest()
    (out / "auto-checks.json").write_text(json.dumps(auto, ensure_ascii=False, indent=1), encoding="utf-8")

    # Blind sheet: A/B order drawn per question with a fixed seed; the key is written to a separate file.
    rng = random.Random(SEED)
    by = {(r["cond"], r["qid"]): r for r in rows}
    key: Dict[str, Dict[str, str]] = {}
    order = [q["id"] for q in questions]
    rng.shuffle(order)  # questions in random order too, so the grader cannot follow the file order
    cols = ["qid", "câu hỏi", "câu hỏi có trong tài liệu",
            "trả lời 1", "nguồn 1", "trả lời 2", "nguồn 2"]
    score_cols = [f"{k} {n}" for n in (1, 2) for k in ("đúng (0-2)", "có nguồn hỗ trợ (0-2)", "từ chối hợp lý (0/1/-)", "trọng tâm (1-3)", "cô đọng (1-3)", "dễ hiểu (1-3)")]
    with (out / "blind-sheet.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(cols + score_cols + ["tốt hơn (1/2/ngang)", "ghi chú"])
        for qid in order:
            first, second = ("A", "B") if rng.random() < 0.5 else ("B", "A")
            key[qid] = {"1": first, "2": second}
            a1, a2 = by[(first, qid)], by[(second, qid)]
            w.writerow([qid, a1["question"], "có" if a1["answerable"] else "không",
                        a1["answer"], src_text(a1["sources"]), a2["answer"], src_text(a2["sources"])] + [""] * (len(score_cols) + 2))
    (out / "key.json").write_text(json.dumps({"seed": SEED, "key": key}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nXong: {out.relative_to(ROOT)}  chi phí {auto['llm_cost_usd']} USD")
    print(json.dumps({c: auto[c] for c in CONDS}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
