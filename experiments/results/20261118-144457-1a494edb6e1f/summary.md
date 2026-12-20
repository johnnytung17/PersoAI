# Kết quả A/B truy hồi · 20261118-144457-1a494edb6e1f

## Cặp chính (RQ1): A = hybrid, B = hybrid_rerank (= app)

| Điều kiện | MRR@10 | nDCG@5 | Recall@5 | Recall@20 | Từ chối đúng | Từ chối nhầm | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|
| A · hybrid | 1.000 | 0.876 | 0.724 | 1.000 | 1.000 | 0.688 | 13.9 | 18.7 |
| B · hybrid_rerank | 0.969 | 0.857 | 0.721 | 1.000 | 1.000 | 0.000 | 561.5 | 568.1 |

Chênh lệch B − A, bootstrap ghép cặp 95% (10.000 lần):

- mrr@10: -0.031 [-0.094, +0.000]
- ndcg@5: -0.019 [-0.087, +0.041]
- recall@5: -0.003 [-0.071, +0.065]
- độ trễ p50: +547.7 ms; p95: +549.4 ms
- Recall@20 trùng từng câu (cùng 20 ứng viên): có

## Tham chiếu phụ (không so sánh thống kê, không dùng trả lời RQ1)

| Điều kiện | MRR@10 | nDCG@5 | Recall@5 | Recall@20 | Từ chối đúng | Từ chối nhầm | p50 (ms) | p95 (ms) |
|---|---|---|---|---|---|---|---|---|
| dense | 1.000 | 0.830 | 0.598 | 0.895 | 1.000 | 0.688 | 13.8 | 18.9 |
