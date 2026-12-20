"""K8: smoke test of BGE-reranker-v2-m3 and the real Claude. Writes docs/model-smoke.json and docs/chi-phi.csv.

Run from ai-service:  python -I scripts/smoke_models.py
Needs: the reranker model in data/models/, ANTHROPIC_API_KEY (read from ai-service/.env). Makes real API calls, so it costs money (a few cents).
"""
import csv, json, os, random, statistics, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
for line in (HERE / ".env").read_text(encoding="utf-8").splitlines():
    k, _, v = line.strip().partition("=")
    if k and not k.startswith("#") and v.strip():
        os.environ.setdefault(k.strip(), v.strip().strip("'\""))

import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer

from llm import BudgetTracker, LLMAdapter, provider_for, parse_json_object
from rag.answer import evidence_from_chunks, generate_answer
from rag.corpus import load_corpus

corpus = load_corpus(ROOT / "data" / "corpus" / "chunks-v1.jsonl")
by_id = {c.id: c for c in corpus}
golden = [json.loads(l) for l in (ROOT / "experiments" / "golden" / "questions-v1.jsonl").read_text(encoding="utf-8").splitlines()]
answerable = [q for q in golden if q["answerable"]]
result = {"date": time.strftime("%Y-%m-%d %H:%M"), "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None}

# ---------------------------------------------------------------- reranker
snap = next((ROOT / "data" / "models" / "models--BAAI--bge-reranker-v2-m3" / "snapshots").iterdir())
tok = AutoTokenizer.from_pretrained(snap)
t0 = time.time()
model = AutoModelForSequenceClassification.from_pretrained(snap, torch_dtype=torch.float16).cuda().eval()
load_s = round(time.time() - t0, 1)
torch.cuda.reset_peak_memory_stats()
rng = random.Random(13)


def score(q, texts, max_len=512):
    enc = tok([q] * len(texts), texts, padding=True, truncation=True, max_length=max_len, return_tensors="pt").to("cuda")
    with torch.no_grad():
        out = model(**enc).logits.view(-1).float()
    torch.cuda.synchronize()
    return out.cpu().tolist()


lat, hit = [], []
for rep in range(3):  # run 0 = warm-up (the first 3 runs are dropped per the plan)
    for q in answerable:
        rel = [by_id[c] for c, g in q["qrels"].items() if g > 0]
        rest = [c for c in corpus if c.id not in q["qrels"]]
        cands = (rel + rng.sample(rest, 20 - len(rel)))[:20]
        texts = [" ".join(x for x in (c.before, c.quote, c.after) if x) for c in cands]
        t = time.perf_counter()
        s = score(q["question"], texts)
        dt = (time.perf_counter() - t) * 1000
        if len(lat) >= 3 or rep > 0:
            lat.append(dt)
        if rep == 0:
            best = cands[max(range(20), key=lambda i: s[i])].id
            hit.append(q["qrels"].get(best, 0) == 2)
lat.sort()
p = lambda xs, f: xs[min(len(xs) - 1, int(round(f * (len(xs) - 1))))]
result["reranker"] = {
    "model": "BAAI/bge-reranker-v2-m3", "dtype": "fp16", "pairs_per_call": 20, "max_length": 512,
    "load_seconds": load_s, "calls_measured": len(lat), "p50_ms": round(p(lat, .5)), "p95_ms": round(p(lat, .95)), "max_ms": round(lat[-1]),
    "peak_vram_mb": round(torch.cuda.max_memory_allocated() / 2**20), "nfr01_p95_le_2000ms": p(lat, .95) <= 2000,
    "sanity_top1_is_grade2": f"{sum(hit)}/{len(hit)} (20 ứng viên = đoạn liên quan + đoạn ngẫu nhiên; chỉ để kiểm model chạy đúng, không phải chỉ số RQ)",
}
del model
torch.cuda.empty_cache()

# ---------------------------------------------------------------- LLM
tracker = BudgetTracker()
spent0 = tracker._load()
qa = provider_for("qa", tracker)
ad = LLMAdapter(qa)
qa_rows = []
for q in answerable[:6]:
    ev = evidence_from_chunks([by_id[c] for c, g in sorted(q["qrels"].items(), key=lambda x: -x[1])[:3]])
    t = time.perf_counter()
    out = generate_answer(ad, q["question"], ev)
    qa_rows.append({"id": q["id"], "latency_s": round(time.perf_counter() - t, 2), "attempts": out.get("attempts"), "refusal": out.get("refusal"),
                    "json_valid_after_checks": "points" in out})
calls = [c for c in ad.calls if not c.cache_hit] if hasattr(ad.calls[0], "cache_hit") else ad.calls
qa_in = [c.input_tokens for c in ad.calls]; qa_out = [c.output_tokens for c in ad.calls]; qa_cost = [c.cost_usd for c in ad.calls]
fb = provider_for("feedback", tracker)
t = time.perf_counter()
r = fb.complete("Bạn là trợ giảng SQL. Chỉ trả JSON.", 'Nhận xét bài nộp sau cho đề "liệt kê khách hàng có trên 3 đơn". Trả JSON {"dung": true|false, "nhan_xet": "<=40 từ"}.\nBài: SELECT MaKH FROM DonHang GROUP BY MaKH HAVING COUNT(*) > 3;', max_tokens=800)
fb_valid = True
try:
    parse_json_object(r.text)
except Exception:
    fb_valid = False
fb_s = round(time.perf_counter() - t, 2)
result["llm"] = {
    "qa_model": qa.model, "qa_calls": len(qa_rows), "qa_all_valid_json": all(x["json_valid_after_checks"] for x in qa_rows), "qa_retries": sum((x["attempts"] or 1) - 1 for x in qa_rows),
    "qa_latency_s_mean": round(statistics.mean(x["latency_s"] for x in qa_rows), 2), "qa_latency_s_max": max(x["latency_s"] for x in qa_rows),
    "qa_tokens_in_mean": round(statistics.mean(qa_in)), "qa_tokens_out_mean": round(statistics.mean(qa_out)), "qa_cost_usd_mean": round(statistics.mean(qa_cost), 6),
    "feedback_model": fb.model, "feedback_valid_json": fb_valid, "feedback_latency_s": fb_s, "feedback_tokens_in": r.input_tokens, "feedback_tokens_out": r.output_tokens, "feedback_cost_usd": round(r.cost_usd, 6),
    "spent_this_run_usd": round(tracker._load() - spent0, 6), "spent_total_usd": round(tracker._load(), 6), "cap_usd": tracker.cap_usd,
    "per_question": qa_rows,
}
(ROOT / "docs" / "model-smoke.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

# ---------------------------------------------------------------- cost estimate (ASSUMPTIONS stated in the assumption column)
qa_c = result["llm"]["qa_cost_usd_mean"]; fb_c = result["llm"]["feedback_cost_usd"]
rows = [
    ("Chạy đánh giá 80 câu x 3 lần (dev+test)", "qa Haiku 5.5", 80 * 3, qa_c, "giả định: sinh câu trả lời cho mọi câu, 3 lần lặp"),
    ("Chỉnh prompt trên 20 câu dev", "qa Haiku 5.5", 20 * 10, qa_c, "giả định: 10 vòng chỉnh"),
    ("Pilot hỏi đáp", "qa Haiku 5.5", 10 * 7 * 15, qa_c, "giả định: 10 người x 7 ngày x 15 câu/ngày"),
    ("Sinh quiz", "quiz Haiku 5.5", 10 * 7 * 2, qa_c * 2, "giả định: giá/lần gấp 2 lần hỏi đáp"),
    ("Nhận xét bài nộp", "feedback Sonnet 5.5", 10 * 5 * 3, fb_c, "giả định: 10 người x 5 bài x 3 lần"),
]
sub = sum(n * c for _, _, n, c, _ in rows)
with (ROOT / "docs" / "chi-phi.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f); w.writerow(["hạng mục", "model", "số lần gọi (giả định)", "USD/lần (đo thật)", "USD", "ghi chú"])
    for a, b, n, c, note in rows: w.writerow([a, b, n, f"{c:.6f}", f"{n * c:.4f}", note])
    w.writerow(["Cộng", "", sum(r[2] for r in rows), "", f"{sub:.4f}", ""])
    w.writerow(["Dự phòng 30%", "", "", "", f"{sub * 0.3:.4f}", "giả định"])
    w.writerow(["Tổng dự toán đến 13/12", "", "", "", f"{sub * 1.3:.4f}", f"trần đã chốt ${tracker.cap_usd:g}; đã chi từ đầu: ${tracker._load():.4f}"])
print(json.dumps({k: result[k] for k in ("gpu", "reranker")}, ensure_ascii=False, indent=1))
print(json.dumps({k: v for k, v in result["llm"].items() if k != "per_question"}, ensure_ascii=False, indent=1))
print("dự toán:", round(sub * 1.3, 4))
