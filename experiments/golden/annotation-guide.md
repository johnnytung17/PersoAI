# Hướng dẫn gán nhãn (golden v1)

Corpus: `data/corpus/chunks-v1.jsonl` (95 đoạn từ 11 PDF slide môn Cơ sở dữ liệu). Mỗi dòng của `qrels-v1.csv`: `question_id, chunk_id, grade`.

## Thang điểm theo đoạn nguồn
| Điểm | Nghĩa |
|---|---|
| 2 | Đoạn tự nó đủ để trả lời câu hỏi (có định nghĩa/quy tắc/ví dụ chính). Phải trích được một cụm từ khoá trong `quote`. |
| 1 | Đoạn liên quan hoặc bổ sung một phần (khái niệm kề cận, ví dụ minh hoạ), không đủ để trả lời một mình. |
| 0 | Không liên quan — không ghi vào file (mặc định). |

## Quy tắc
- Chấm theo nội dung `quote` của đoạn, không theo `before`/`after` (chỉ là ngữ cảnh lân cận, hai đoạn liền nhau chồng nhau 50–80 token).
- Hai đoạn chồng nhau cùng chứa câu trả lời thì cả hai được 2.
- `answerable: false` (không có dòng qrels): đã tra toàn kho (quote, before, after) và không có nội dung trả lời; hệ thống phải từ chối. Với 4 câu hiện có, các từ khoá ACID, B-tree, MongoDB, ROW_NUMBER, PARTITION BY không xuất hiện trong kho.
- Câu hỏi viết tiếng Việt, kho tiếng Anh: đây là chủ ý, vì app hỏi đáp bằng tiếng Việt trên tài liệu tiếng Anh.
- Tập dev (d01–d20) dùng để khoá prompt và ngưỡng; tập test 40 câu soạn riêng ở L6/M1, không chỉnh theo kết quả test.

## Trạng thái nhãn
- Nhãn soạn lần đầu bởi Claude (đọc đoạn nguồn) và kiểm tự động: mọi nhãn 2 có cụm từ khoá nằm trong `quote`; mọi câu thiếu bằng chứng đã tra từ khoá trên toàn kho.
- **Chưa có người duyệt độc lập.** Johnny cần xem lại tối thiểu các nhãn 2 và 4 câu `answerable: false` trước khi dùng cho số liệu luận văn; ghi tên người duyệt và ngày vào đây.

## Bản v2 (16/11, việc L6): 40 câu
- `questions-v2.jsonl` = 20 câu dev của v1 (d01–d20, giữ nguyên) + 20 câu mới t21–t40 (`split: "test"`, ứng viên cho tập test). `qrels-v2.csv` gộp nhãn của cả hai.
- 14 câu mới có bằng chứng (t21–t34) và 6 câu thiếu bằng chứng (t35–t40: deadlock, clustered index, định lý CAP, cursor, 4NF, mức cô lập giao dịch). Cộng với v1, bộ v2 có 10 câu thiếu bằng chứng.
- Sinh lại và kiểm bằng `python experiments/golden/build_v2.py` (log: `docs/golden-v2-check.log`): mỗi nhãn 2 có một cụm từ nằm trong `quote`; mỗi câu thiếu bằng chứng đã tra từ khoá trên `quote`, `before`, `after` của cả 95 đoạn; không có hai câu trùng nhau (Jaccard từ < 0,6).
- Vì mỗi đoạn dài khoảng 2.000 ký tự và hai đoạn liền nhau chồng nhau, một sự kiện có thể nằm ở 2–3 đoạn (đều nhãn 2). Một số đoạn là nhãn 2 của hai câu (liệt kê trong log).
- Chưa chạy pipeline trên t21–t40 để không chỉnh prompt, ngưỡng hay cấu hình theo tập test (M1 sẽ khoá cấu hình trước khi xem kết quả test).
- Ghi chú về d17 (ACID): kho có câu "Atomicity of updates" ở `chapter1-introduction-b452a0.002` (một lý do cần hệ CSDL) nhưng không nêu bốn tính chất ACID, nên câu vẫn là thiếu bằng chứng; người duyệt nên xem lại ranh giới này.
- **Vẫn chưa có người duyệt độc lập** cho nhãn của t21–t40 (cùng điều kiện như v1).

## Bản v3 (18/11, việc M1): 60 câu
- `questions-v3.jsonl` = v2 (40 câu) + 18 câu có bằng chứng (t41–t58) + 2 câu thiếu bằng chứng (t59 SQL injection, t60 kho dữ liệu/OLAP/OLTP), tất cả `split: "test"`. Tổng 20 dev / 40 test; test có 8 câu thiếu bằng chứng (t35–t40, t59, t60). `qrels-v3.csv` gộp nhãn.
- Sinh lại và kiểm bằng `python experiments/golden/build_v3.py` (log: `docs/golden-v3-check.log`, 0 lỗi): cùng các kiểm tra như v2. v1/v2 giữ nguyên.
- Nhãn vẫn do Claude soạn khi đọc đoạn nguồn, **chưa có người duyệt độc lập** (t41–t60 cũng vậy).
- **M1 chưa xong:** còn pooling Top-10 A ∪ B bổ sung nhãn (cần chạy pipeline), chạy dev để chọn chunk/prompt, và khoá cấu hình (checksum) trước khi xem kết quả test. Chưa có `split.json`, `locked-config.json`.

## Bản final (18/11, việc M1): pooling + khoá
- Pooling Top-10 A ∪ B (`experiments/pool.py` → `pool-v3.json`): 696 cặp (câu, đoạn) chưa có nhãn ở 48 câu có bằng chứng. Câu thiếu bằng chứng không pooling vì đã tra từ khoá trên cả kho.
- Gán nhãn bằng Claude Sonnet 5.5 (`pool_judge.py` → `qrels-pool-v3.csv`, log `docs/pool-judge-v3.log`, ~$0,75): 127 nhãn mới (21 nhãn 2, 106 nhãn 1). Nhãn 2 buộc có cụm nguyên văn nằm trong đoạn (chương trình kiểm). Lần chạy đầu bằng Haiku 5.5 chấm quá tay nên bỏ.
- `finalize.py` gộp thành `questions-final.jsonl`, `qrels-final.csv` (cột `source`: `hand` hoặc `pool-sonnet-5-5`; nhãn tay luôn thắng), `split.json` (20 dev / 40 test).
- **Hạn chế:** nhãn pooling do LLM chấm, chưa người duyệt; đoạn dài ~2.000 ký tự nên nhiều đoạn chứa ý phụ. Cần Johnny rà mẫu (đặc biệt 21 nhãn 2 mới) trước khi dùng số liệu cho luận văn.
- Khoá cấu hình: `experiments/locked-config.json` (SHA-256 của config, kho, golden, mã rag/llm, phiên bản prompt, snapshot mô hình).

## Rà soát nhãn (31/12)
- Rà 221 nhãn và 12 câu `answerable: false` trong Excel, có công cụ AI hỗ trợ và sau khi đã biết kết quả test. 13 nhãn đổi: 2 → 1 ở d03 (2 nhãn), d04, d05, d08, t21, t45, t52; 1 → 2 ở d10, d11; 1 → 0 ở t41, t43, t48. 12 câu thiếu bằng chứng giữ nguyên.
- Nhãn d11 (`chapter4-session2-949ca6.002`): đã trả về mức 1 ngày 01/01/2027, đoạn chỉ giải thích BETWEEN, không có IN và LIKE.
- Nạp lại 01/01/2027 (thay cho lần 31/12): còn 9 nhãn đổi: 2 → 1 ở d03 (2 nhãn), d05, d08, t45, t52; 1 → 2 ở d10; 1 → 0 ở t41, t48. Câu t39 (4NF) có đáp án trong một sơ đồ của slide (`Chapter3_session2.pdf` tr. 4), hình không được lập chỉ mục nên vẫn để ngoài các chỉ số xếp hạng (`--in-picture t39`).
- Nhãn sau rà soát: `qrels-reviewed.csv` (82 nhãn 2, 137 nhãn 1). `qrels-final.csv` giữ nguyên vì đã khoá sha256. Tính lại RQ1: `python experiments/rescore_rq1.py <thư mục kết quả> <file Excel>...`.
- **Vẫn chưa có người duyệt độc lập.**
