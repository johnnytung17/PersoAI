# RQ2 — chấm mù 40 cặp câu trả lời (A = hybrid, B = hybrid + re-rank)

Sinh ngày 18/12/2026 bằng `experiments/gen_answers.py` trên `golden/questions-test.jsonl` (prompt answer-v2 đã khoá; mọi file trong `locked-config.json` khớp sha256).

## Cách chấm (Johnny)
Có thể chấm trong Excel: `python experiments/rq2_sheet.py to-xlsx <thư mục>` tạo `cham-mu-RQ2.xlsx` (ô chọn giá trị, ô không cần chấm điền sẵn theo quy tắc dưới), chấm xong chạy `to-csv` rồi `score_rq2.py`. Đã chấm 30/12 **có công cụ AI điền giúp**, kết quả ở `scores.json`; chưa có người chấm độc lập.

**Lần chấm 01/01/2027 (số dùng trong báo cáo):** `Cham-RQ2.xlsx`, tính bằng `python experiments/rq2_human_sheet.py score <thư mục> <file>`, kết quả ở `scores-review-20270101.json`. File ghi là bản nháp do AI chấm; vẫn chưa có người chấm độc lập.

1. **Không mở `key.json` và `answers.jsonl`** trước khi chấm xong (hai file này cho biết câu nào là A, câu nào là B).
2. Mở `blind-sheet.csv` bằng Excel. Thứ tự câu hỏi và thứ tự "trả lời 1/2" đã được xáo ngẫu nhiên (seed 2026).
3. Với mỗi câu trả lời, điền:
   - `đúng (0-2)`: 0 sai, 1 đúng một phần, 2 đúng. Câu từ chối với câu có trong tài liệu thì cho 0; câu ngoài tài liệu thì để trống.
   - `có nguồn hỗ trợ (0-2)`: nội dung có khớp đoạn nguồn trích không (0 không, 1 một phần, 2 có). Câu từ chối thì để trống.
   - `từ chối hợp lý (0/1/-)`: chỉ chấm câu từ chối, hoặc câu ngoài tài liệu mà vẫn được trả lời (1 hợp lý, 0 không); còn lại để `-`.
   - `trọng tâm`, `cô đọng`, `dễ hiểu` (1-3, SDD 4.4): chỉ chấm câu có trả lời.
   - `tốt hơn`: 1, 2 hoặc `ngang`.
4. Lưu lại dạng **CSV UTF-8**, rồi chạy:
   `ai-service/.venv/Scripts/python.exe experiments/score_rq2.py experiments/results/rq2-20261218-222639`

## Số liệu tự động (chưa cần chấm, `auto-checks.json`)
| | A hybrid | B + re-rank |
|---|---|---|
| Câu có trả lời / 40 | 8 | 26 |
| Câu có trong tài liệu nhưng bị từ chối / 32 | 24 | 6 |
| Câu ngoài tài liệu vẫn được trả lời / 8 | 0 | 0 |
| Đạt hậu kiểm tự động (từ, ý, thẻ [S]) | 8/8 | 26/26 |
| Độ trễ p50 / p95 (cả LLM) | 42 ms / 2.407 ms | 2.961 ms / 5.714 ms |

- B từ chối 6 câu có trong tài liệu: t25 do điểm re-rank dưới ngưỡng (giống RQ1); t27, t28, t41, t43, t58 do hậu kiểm loại câu trả lời 2 lần liên tiếp.
- t38 "cursor" (bị trả lời nhầm ở mức truy hồi trong RQ1) lần này được LLM từ chối đúng.
- A gọi LLM ít hơn hẳn vì từ chối nhiều, nên chênh lệch độ trễ không chỉ do re-rank.
- Chi phí: $0,021. Điểm có công cụ AI điền giúp, chưa có người chấm độc lập.
