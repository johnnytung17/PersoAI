"""Builds golden v2 (40 questions) = v1 (d01–d20, dev) + 20 new questions t21–t40 (test candidates), and checks every label.

Run from the repo root:  python experiments/golden/build_v2.py
Writes questions-v2.jsonl and qrels-v2.csv, then runs the automatic checks (exit code 1 when one fails):
  - every grade-2 label: the quoted phrase really is in the chunk's `quote` (the phrase is listed below next to the label);
  - every unanswerable question: none of its keywords appears anywhere in the corpus (quote, before or after);
  - no duplicate questions (normalised text equal, or word overlap >= 0.6);
  - 40 questions, >= 5 unanswerable.
The labels were written by Claude from reading the chunks; they have NO independent human review yet (see annotation-guide.md).
"""

import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GOLD = ROOT / "experiments" / "golden"
CORPUS = ROOT / "data" / "corpus" / "chunks-v1.jsonl"
PREFIX = "u-tung.csdl."

# (id, question, [(chunk, grade, required phrase regex in quote or None)], unanswerable keyword regex or None)
NEW = [
    ("t21", "Hệ quản trị cơ sở dữ liệu (DBMS) là gì và để làm gì?",
     [("chapter1-introduction-b452a0.001", 2, r"Database management system \(DBMS\) is a special software application")], None),
    ("t22", "Việc lưu dữ liệu bằng các file riêng lẻ gây ra những khó khăn gì mà hệ cơ sở dữ liệu giải quyết được?",
     [("chapter1-introduction-b452a0.002", 2, r"Data redundancy and inconsistency: data is stored in multiple file formats"),
      ("chapter1-introduction-b452a0.001", 1, None)], None),
    ("t23", "Thuộc tính dẫn xuất (derived attribute) là gì? Cho ví dụ.",
     [("chapter2-session1-5f4957.005", 2, r"Derived attributes Can be computed from other attributes"),
      ("chapter2-session1-5f4957.006", 1, None)], None),
    ("t24", "Bậc (degree) của một tập quan hệ là gì, và thế nào là quan hệ nhị phân, tam phân?",
     [("chapter2-session1-5f4957.006", 2, r"degree of the relationship set is the number of entity types"),
      ("chapter2-session1-5f4957.007", 1, None)], None),
    ("t25", "Phép chiếu (project) trong đại số quan hệ làm gì với một bảng?",
     [("chapter2-session3-643857.001", 2, r"Project operation selects certain columns from the table and discards the other columns"),
      ("chapter2-session3-643857.002", 1, None)], None),
    ("t26", "Phụ thuộc hàm bắc cầu (transitive dependency) là gì?",
     [("chapter3-session1-948d47.003", 2, r"Transitive Functional Dependency Occurs when an attribute is functionally dependent on another non-prime attribute"),
      ("chapter3-session1-948d47.004", 2, r"X → Z is a transitive dependency because X determines the value of Z via Y"),
      ("chapter3-session2-9ecd3d.003", 2, r"A transitive dependency in a relation is a functional dependency between the primary key")], None),
    ("t27", "Bao đóng (closure) của một tập thuộc tính X là gì và tính như thế nào?",
     [("chapter3-session1-948d47.005", 2, r"Closure of a set of attributes X with respect to F is the set X \+ of all attributes that are functionally determined by X"),
      ("chapter3-session1-948d47.006", 2, r"X\(0\) = \{A,C\}"),
      ("chapter3-session1-948d47.007", 1, None)], None),
    ("t28", "Khi nào một quan hệ ở dạng chuẩn 3 (3NF) vẫn vi phạm BCNF?",
     [("chapter3-session2-9ecd3d.004", 2, r"For every functional dependency X-> Y, X \(called determinant\) should be the candidate key"),
      ("chapter3-session2-9ecd3d.005", 2, r"C is not a candidate key"),
      ("chapter3-session2-9ecd3d.006", 1, None)], None),
    ("t29", "Ràng buộc CHECK trong câu lệnh CREATE TABLE dùng để làm gì?",
     [("chapter4-session1-395070.004", 2, r"CHECK constraint is a kind of domain integrity Validates data when an attribute value is entered"),
      ("chapter4-session1-395070.007", 2, r"the CHECK constraint validates that the invoice date is greater than January 1, 2016"),
      ("chapter4-session1-395070.008", 1, None)], None),
    ("t30", "Có thể thêm nhiều dòng dữ liệu chỉ bằng một lệnh INSERT không?",
     [("chapter4-session1-395070.011", 2, r"You can insert more than one record at a time"),
      ("chapter4-session1-395070.012", 2, r"You can insert more than one record at a time")], None),
    ("t31", "View (bảng ảo) là gì và mệnh đề WITH CHECK OPTION có tác dụng gì?",
     [("chapter4-session2-949ca6.006", 2, r"virtual table based on a SELECT query"),
      ("chapter4-session2-949ca6.007", 2, r"WITH CHECK OPTION will cause UPDATE or INSERT statements on that view to be rejected")], None),
    ("t32", "Self join (nối bảng với chính nó) dùng trong trường hợp nào?",
     [("chapter4-session3-20294c.006", 2, r"A Self join or Recursive Join is a type of SQL join which is used to join a table to itself"),
      ("chapter4-session3-20294c.007", 2, r"list of all employees with their managers names by joining the EMP table to itself"),
      ("chapter4-session3-20294c.005", 1, None)], None),
    ("t33", "Tham số OUTPUT của stored procedure dùng để làm gì?",
     [("chapter5-session2-f6ac39.005", 2, r"Output parameters - Return values from a stored procedure"),
      ("chapter5-session2-f6ac39.006", 2, r"Output parameters - Return values from a stored procedure"),
      ("chapter5-session2-f6ac39.007", 1, None),
      ("chapter5-session2-f6ac39.004", 1, None)], None),
    ("t34", "Trigger INSTEAD OF chạy vào lúc nào và thường dùng để làm gì?",
     [("chapter5-session2-f6ac39.008", 2, r"INSTEAD OF triggers executes instead of the firing statement"),
      ("chapter5-session2-f6ac39.010", 2, r"INSTEAD OF triggers are the DML triggers that are fired instead of the triggering event"),
      ("chapter5-session2-f6ac39.011", 2, r"Instead Of Triggers are used to correctly update a complex view"),
      ("chapter5-session2-f6ac39.009", 1, None),
      ("chapter5-session2-f6ac39.012", 1, None)], None),
    # unanswerable: the topic is not in the corpus (verified by keyword over quote + before + after of all 95 chunks)
    ("t35", "Deadlock (khoá chết) xảy ra khi nào và hệ quản trị xử lý ra sao?", [], r"deadlock|dead lock"),
    ("t36", "Chỉ mục clustered khác non-clustered ở điểm nào?", [], r"clustered"),
    ("t37", "Định lý CAP trong cơ sở dữ liệu phân tán nói gì?", [], r"\bCAP\b|consistency, availability"),
    ("t38", "Con trỏ (cursor) trong T-SQL dùng để làm gì?", [], r"cursor"),
    ("t39", "Dạng chuẩn 4 (4NF) xử lý loại phụ thuộc nào?", [], r"4NF|fourth normal|multi-?valued dependenc"),
    ("t40", "Mức cô lập giao dịch READ COMMITTED khác SERIALIZABLE thế nào?", [], r"isolation level|read committed|serializable"),
]


def norm(s: str) -> str:
    s = unicodedata.normalize("NFC", s).lower()
    return " ".join(re.sub(r"[^\w\s]", " ", s).split())


def squash(s: str) -> str:
    return " ".join((s or "").split())


def main() -> int:
    chunks = {c["id"]: c for c in map(json.loads, CORPUS.read_text(encoding="utf-8").splitlines() if False else open(CORPUS, encoding="utf-8"))}
    v1 = [json.loads(l) for l in open(GOLD / "questions-v1.jsonl", encoding="utf-8")]
    questions = list(v1)
    for qid, text, labels, absent in NEW:
        questions.append({
            "id": qid, "split": "test", "question": text, "owner": "u-tung", "course": "csdl",
            "answerable": not absent,
            "qrels": {PREFIX + c: g for c, g, _ in labels},
        })
    with open(GOLD / "questions-v2.jsonl", "w", encoding="utf-8", newline="\n") as f:
        for q in questions:
            f.write(json.dumps(q, ensure_ascii=False) + "\n")
    with open(GOLD / "qrels-v2.csv", "w", encoding="utf-8", newline="") as f:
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

    # 1) shape
    check(len(questions) == 40, f"40 câu (có {len(questions)})")
    ids = [q["id"] for q in questions]
    check(len(set(ids)) == len(ids), "mã câu không trùng")
    unans = [q["id"] for q in questions if not q["answerable"]]
    check(len(unans) >= 5, f"≥ 5 câu thiếu bằng chứng (có {len(unans)}: {', '.join(unans)})")

    # 2) every label points at a real chunk; grade-2 phrases are in the quote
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

    # 3) unanswerable: no keyword anywhere in the corpus
    for qid, text, labels, absent in NEW:
        if absent:
            hits = []
            for cid, c in chunks.items():
                for field in ("quote", "before", "after"):
                    if re.search(absent, squash(c[field]), re.I):
                        hits.append(f"{cid.split('.', 2)[-1]}[{field}]")
            check(not hits, f"{qid} thiếu bằng chứng: từ khoá /{absent}/ có {len(hits)} chỗ trong kho {hits[:3]}")
    for q in v1:
        if not q["answerable"]:
            check(not q["qrels"], f"{q['id']} (v1) không có nhãn")

    # 4) duplicates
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
    # same evidence used by too many questions would hide a duplicate topic: report only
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
