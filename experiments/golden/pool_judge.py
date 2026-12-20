"""Label the pooled-but-unlabelled candidates (M1) with Claude Sonnet 5.5, one call per answerable question.

Input : experiments/golden/pool-v3.json (from experiments/pool.py)
Output: experiments/golden/qrels-pool-v3.csv  (question_id, chunk_id, grade, phrase_verified) — only grades 1 and 2
        docs/pool-judge-v3.log

Rules (same scale as annotation-guide.md): 2 = the chunk alone answers the question, and the judge must quote a verbatim phrase;
the program checks the phrase is really in the chunk and downgrades the grade to 1 when it is not. 1 = related. 0 = not written.
Unanswerable questions are skipped: they were checked by keyword over the whole corpus (build_v2/v3).
The labels are made by an LLM and have NO independent human review. Cost is recorded by the shared BudgetTracker (data/llm-spend.json).

Run (from the PersoAI root):  ai-service\\.venv\\Scripts\\python experiments\\golden\\pool_judge.py
"""

from __future__ import annotations

import csv
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ai-service"))

from llm import BudgetTracker, parse_json_object, provider_for  # noqa: E402

GOLD = ROOT / "experiments" / "golden"

SYSTEM = (
    "Bạn chấm mức liên quan giữa một câu hỏi về môn Cơ sở dữ liệu (tiếng Việt) và các đoạn slide tiếng Anh. "
    "Chấm từng đoạn một, độc lập, nghiêm khắc:\n"
    "- 2: bản thân đoạn đó đủ để trả lời đúng trọng tâm câu hỏi (có định nghĩa, quy tắc hoặc ví dụ chính của đúng khái niệm được hỏi; đoạn chỉ chứa mục lục, tiêu đề, bài tập hoặc khái niệm khác thì không). Bắt buộc trích một cụm 4–15 từ NGUYÊN VĂN từ đoạn làm bằng chứng.\n"
    "- 1: đoạn liên quan hoặc bổ sung một phần (khái niệm kề cận, ví dụ minh hoạ) nhưng không đủ trả lời một mình.\n"
    "- 0: không liên quan. Chỉ vì đoạn nhắc từ khoá chung (SELECT, table, key…) chưa đủ để chấm 1.\n"
    'Chỉ trả JSON: {"judgments":[{"i":<số thứ tự đoạn>,"grade":0|1|2,"phrase":"<cụm nguyên văn, chỉ khi grade=2, ngược lại để rỗng>"}]} '
    "Chỉ liệt kê các đoạn được chấm 1 hoặc 2; đoạn không liệt kê mặc định là 0. Nếu không có đoạn nào, trả {\"judgments\":[]}."
)


def squash(s: str) -> str:
    return " ".join((s or "").split())


def load_env() -> None:
    p = ROOT / "ai-service" / ".env"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                if v.strip():
                    os.environ.setdefault(k.strip(), v.strip())


def main() -> int:
    load_env()
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("Thiếu ANTHROPIC_API_KEY")
        return 1
    pool = json.loads((GOLD / "pool-v3.json").read_text(encoding="utf-8"))
    prov = provider_for("feedback", BudgetTracker())  # Claude Sonnet 5.5: the Haiku run (qa) over-graded (e.g. gave 2 to unrelated chunks)
    rows, log, downgraded, cost = [], [], 0, 0.0
    for q in pool["questions"]:
        if not q["answerable"] or not q["unjudged"]:
            continue
        cands = q["unjudged"]
        body = f"Câu hỏi: {q['question']}\n\n" + "\n\n".join(f"[{i}] {squash(c['quote'])[:2300]}" for i, c in enumerate(cands, 1))
        data = None
        for attempt in range(3):
            r = prov.complete(SYSTEM, body, json_mode=True, max_tokens=6000)
            cost += r.cost_usd
            try:
                data = parse_json_object(r.text)
                break
            except Exception as e:  # noqa: BLE001  retry on malformed JSON
                print(f"{q['id']}: JSON lỗi lần {attempt + 1}: {e}", flush=True)
        if data is None:
            log.append(f"{q['id']}: BỎ QUA (JSON lỗi 3 lần)")
            continue
        seen = set()
        for j in data.get("judgments", []):
            i, g = int(j["i"]), int(j["grade"])
            if not 1 <= i <= len(cands) or g not in (0, 1, 2):
                continue
            seen.add(i)
            cid, text = cands[i - 1]["chunk"], squash(cands[i - 1]["quote"])
            ok = ""
            if g == 2:
                phrase = squash(j.get("phrase", ""))
                ok = "yes" if phrase and phrase.lower() in text.lower() else "no"
                if ok == "no":
                    g, downgraded = 1, downgraded + 1
            if g:
                rows.append((q["id"], cid, g, ok))
        miss = len(cands) - len(seen)
        log.append(f"{q['id']}: {len(cands)} đoạn, nhãn2={sum(1 for x in rows if x[0]==q['id'] and x[2]==2)}, nhãn1={sum(1 for x in rows if x[0]==q['id'] and x[2]==1)}, không liệt kê (=0)={miss}, ${r.cost_usd:.4f}")
        print(log[-1], flush=True)
    with open(GOLD / "qrels-pool-v3.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["question_id", "chunk_id", "grade", "phrase_verified"])
        w.writerows(rows)
    log.append(f"TỔNG: {len(rows)} nhãn mới, {downgraded} nhãn 2 bị hạ xuống 1 vì cụm trích không có trong đoạn, chi phí ${cost:.4f}")
    (ROOT / "docs" / "pool-judge-v3.log").write_text("\n".join(log) + "\n", encoding="utf-8")
    print(log[-1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
