# Kết quả A/B truy hồi · 20261218-215841-1a494edb6e1f

## Cặp chính (RQ1): A = hybrid, B = hybrid_rerank (= app)

| Điều kiện | MRR@10 | nDCG@5 | Recall@5 | Recall@20 | Từ chối đúng | Từ chối nhầm | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|
| A · hybrid | 0.958 | 0.834 | 0.767 | 1.000 | 1.000 | 0.750 | 15.0 | 25.7 |
| B · hybrid_rerank | 0.953 | 0.858 | 0.825 | 1.000 | 0.875 | 0.031 | 566.6 | 610.2 |

Chênh lệch B − A, bootstrap ghép cặp 95% (10.000 lần):

- mrr@10: -0.005 [-0.062, +0.057]
- ndcg@5: +0.025 [-0.037, +0.094]
- recall@5: +0.058 [-0.023, +0.150]
- độ trễ p50: +551.6 ms; p95: +584.5 ms
- Recall@20 trùng từng câu (cùng 20 ứng viên): có

## Tham chiếu phụ (không so sánh thống kê, không dùng trả lời RQ1)

| Điều kiện | MRR@10 | nDCG@5 | Recall@5 | Recall@20 | Từ chối đúng | Từ chối nhầm | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|
| dense | 0.938 | 0.805 | 0.768 | 0.951 | 1.000 | 0.750 | 13.9 | 20.7 |
