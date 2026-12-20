"""Builds golden v3 (60 questions) = v2 (40 questions) + 20 new test candidates t41–t60 (M1), and checks every label.

Run from the repo root:  python experiments/golden/build_v3.py
Writes questions-v3.jsonl and qrels-v3.csv (v1 and v2 files are left untouched), then runs the automatic checks
(exit code 1 when one fails). Same checks as build_v2.py, with 60 questions, 40 test and >= 8 unanswerable.
The labels were written by Claude from reading the chunks; they have NO independent human review yet (see annotation-guide.md).
Pooling Top-10 A U B (the rest of M1) is NOT done here: it needs the pipeline run and must happen after the config is locked.
"""

import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_v2 import CORPUS, GOLD, PREFIX, norm, squash  # noqa: E402

# (id, question, [(chunk, grade, required phrase regex in quote or None)], unanswerable keyword regex or None)
NEW = [
    ("t41", "Ba mức trừu tượng hóa dữ liệu (physical, logical, view) khác nhau như thế nào?",
     [("chapter1-introduction-b452a0.003", 2, r"Physical level: the lowest level of abstraction")], None),
    ("t42", "Khi chọn thuộc tính định danh (identifier) cho một thực thể cần theo những tiêu chí nào?",
     [("chapter2-session1-5f4957.004", 2, r"Will not change in value Will not be null")], None),
    ("t43", "Tham gia bắt buộc (mandatory) và tùy chọn (optional) trong một quan hệ khác nhau ở điểm nào?",
     [("chapter2-session1-5f4957.008", 2, r"Mandatory participation: all entity occurrences are involved")], None),
    ("t44", "Thực thể subtype kế thừa gì từ supertype?",
     [("chapter2-session1-5f4957.011", 2, r"The property of inheritance enables an entity subtype to inherit")], None),
    ("t45", "Subtype rời nhau (disjoint) khác subtype chồng lấn (overlapping) thế nào?",
     [("chapter2-session1-5f4957.013", 2, r"Overlapping subtypes Subtypes that contain nonunique subsets")], None),
    ("t46", "Khi chuyển ER sang mô hình quan hệ, thuộc tính đa trị được ánh xạ ra sao?",
     [("chapter2-session2-a92a8b.010", 2, r"Create a new relation R for each multivalued attribute")], None),
    ("t47", "Khi ánh xạ quan hệ 1:1 bắt buộc ở cả hai đầu thì làm thế nào?",
     [("chapter2-session2-a92a8b.007", 2, r"Combine two entity into one when the relationship is mandatory at both ends")], None),
    ("t48", "Phép giao (set-intersection) trong đại số quan hệ yêu cầu hai quan hệ thỏa điều kiện gì?",
     [("chapter2-session3-643857.005", 2, r"r, s have the same arity")], None),
    ("t49", "Hàm vô hướng (scalar function) khác hàm trả về bảng (table-valued function) trong SQL Server ở điểm nào?",
     [("chapter5-session2-f6ac39.001", 2, r"Scalar Valued Functions: returns a single value"),
      ("chapter5-session2-f6ac39.002", 1, None)], None),
    ("t50", "Có thể viết một truy vấn đại số quan hệ theo nhiều cách tương đương không?",
     [("chapter2-session3-643857.005", 2, r"There is more than one way to write a query in relational algebra"),
      ("chapter2-session3-643857.006", 2, r"however, equivalent -- they give the same result")], None),
    ("t51", "Dị thường chèn, xóa và sửa (anomaly) xảy ra khi nào trong một quan hệ chưa chuẩn hóa?",
     [("chapter3-session1-948d47.002", 2, r"Insertion.can.t enter a new employee without having the employee take a class")], None),
    ("t52", "Nhóm lệnh DDL dùng để làm gì và gồm những lệnh CREATE nào?",
     [("chapter4-session1-395070.002", 2, r"DDL statements are used to define a database")], None),
    ("t53", "Thêm ràng buộc khóa ngoại vào một bảng đã tồn tại bằng lệnh nào?",
     [("chapter4-session1-395070.009", 2, r"ALTER TABLE Product ADD CONSTRAINT FK_Product_Vendor_Vcode FOREIGN KEY")], None),
    ("t54", "DROP TABLE với tùy chọn RESTRICT và CASCADE khác nhau thế nào?",
     [("chapter4-session1-395070.009", 2, r"Default option is RESTRICT")], None),
    ("t55", "FULL JOIN trả về những dòng nào so với INNER JOIN?",
     [("chapter4-session3-20294c.009", 2, r"Full Outer Join Example: List P_Code")], None),
    ("t56", "Toán tử ANY và ALL trong truy vấn con khác nhau ra sao?",
     [("chapter4-session3-20294c.003", 2, r"is true for every value, ALL returns true")], None),
    ("t57", "CROSS JOIN của hai bảng cho ra bao nhiêu dòng?",
     [("chapter4-session3-20294c.009", 2, r"A cross join performs a relational product")], None),
    ("t58", "Biến cục bộ và biến toàn cục (global variable) trong T-SQL khác nhau thế nào?",
     [("chapter5-session1-bb7da7.002", 2, r"The global variable starts with @@")], None),
    # unanswerable: topic not in the corpus (verified by keyword over quote + before + after of all 95 chunks)
    ("t59", "SQL injection là gì và cách phòng tránh?", [], r"injection"),
    ("t60", "Kho dữ liệu (data warehouse) khác cơ sở dữ liệu giao dịch ở điểm nào?", [], r"data warehouse|\bOLAP\b|\bOLTP\b"),
]


def main() -> int:
    chunks = {c["id"]: c for c in map(json.loads, open(CORPUS, encoding="utf-8"))}
    v2 = [json.loads(l) for l in open(GOLD / "questions-v2.jsonl", encoding="utf-8")]
    questions = list(v2)
    for qid, text, labels, absent in NEW:
        questions.append({
            "id": qid, "split": "test", "question": text, "owner": "u-tung", "course": "csdl",
            "answerable": not absent,
            "qrels": {PREFIX + c: g for c, g, _ in labels},
        })
    with open(GOLD / "questions-v3.jsonl", "w", encoding="utf-8", newline="\n") as f:
        for q in questions:
            f.write(json.dumps(q, ensure_ascii=False) + "\n")
    with open(GOLD / "qrels-v3.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["question_id", "chunk_id", "grade"])
        for q in questions:
            for cid, g in q["qrels"].items():
                w.writerow([q["id"], cid, g])

    errors: list[str] = []

    def check(ok: bool, msg: str) -> None:
        print(("PASS  " if ok else "FAIL  ") + msg)
        if not ok:
            errors.append(msg)

    check(len(questions) == 60, f"60 câu (có {len(questions)})")
    ids = [q["id"] for q in questions]
    check(len(set(ids)) == len(ids), "mã câu không trùng")
    n_dev = sum(q["split"] == "dev" for q in questions)
    n_test = sum(q["split"] == "test" for q in questions)
    check((n_dev, n_test) == (20, 40), f"20 dev / 40 test (có {n_dev} / {n_test})")
    unans = [q["id"] for q in questions if not q["answerable"]]
    unans_test = [q for q in unans if q.startswith("t")]
    check(len(unans) >= 8, f"≥ 8 câu thiếu bằng chứng (có {len(unans)}: {', '.join(unans)})")
    check(len(unans_test) >= 8, f"≥ 8 câu test thiếu bằng chứng (có {len(unans_test)})")

    for qid, text, labels, absent in NEW:
        for c, g, phrase in labels:
            full = PREFIX + c
            if full not in chunks:
                check(False, f"{qid}: đoạn {c} không có trong kho")
                continue
            if g == 2:
                ok = bool(re.search(phrase, squash(chunks[full]["quote"]), re.I))
                check(ok, f"{qid} nhãn 2 {c}: cụm “{phrase[:60]}” có trong quote")
        if not absent:
            check(any(g == 2 for _, g, _ in labels), f"{qid}: có ít nhất một nhãn 2")
        else:
            hits = []
            for cid, c in chunks.items():
                for field in ("quote", "before", "after"):
                    if re.search(absent, squash(c[field]), re.I):
                        hits.append(f"{cid.split('.', 2)[-1]}[{field}]")
            check(not hits, f"{qid} thiếu bằng chứng: từ khoá /{absent}/ có {len(hits)} chỗ trong kho {hits[:3]}")

    seen = {}
    for q in questions:
        n = norm(q["question"])
        check(n not in seen, f"{q['id']} không trùng nguyên văn với {seen.get(n, '-')}")
        seen[n] = q["id"]
    worst = (0.0, "", "")
    for i, a in enumerate(questions):
        wa = set(norm(a["question"]).split())
        for b in questions[i + 1:]:
            wb = set(norm(b["question"]).split())
            j = len(wa & wb) / max(1, len(wa | wb))
            if j > worst[0]:
                worst = (j, a["id"], b["id"])
            if j >= 0.6:
                check(False, f"{a['id']} và {b['id']} giống nhau (Jaccard {j:.2f})")
    check(worst[0] < 0.6, f"cặp giống nhất {worst[1]}–{worst[2]}: Jaccard {worst[0]:.2f} < 0.6")

    grade2 = {}
    for q in questions:
        for cid, g in q["qrels"].items():
            if g == 2:
                grade2.setdefault(cid, []).append(q["id"])
    shared = {k.split(".", 2)[-1]: v for k, v in grade2.items() if len(v) > 1}
    print("INFO  đoạn là nhãn 2 của nhiều câu:", shared or "không có")
    print(f"\nTổng: {len(errors)} lỗi")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
