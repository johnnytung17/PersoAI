"""RQ1: blank workbook for an independent reviewer of the relevance labels.

  python experiments/rq1_human_sheet.py <blank.xlsx>

Holds the 87 grade 2 labels of qrels-final.csv and the 12 questions without evidence. The present label, the split and
earlier reviews are not shown. The headers are those rescore_rq1.py reads, so a graded copy is scored with
  python experiments/rescore_rq1.py <results/run_id> <graded.xlsx>
Needs openpyxl (the system Python has it; the ai-service venv does not).
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

from rq2_human_sheet import ROOT, SIDE, slide_link, style

GOLD = ROOT / "experiments" / "golden"
RUNS = ("20261118-144457-1a494edb6e1f", "20261218-215841-1a494edb6e1f")  # dev, test
S1, S2 = "Nhãn đoạn slide", "Câu không có trong slide"
HEAD1 = ["Mã câu", "Câu hỏi", "Đoạn slide cần duyệt (đầy đủ)", "Mở slide", "Nhãn của bạn", "Ghi chú (nên có nếu chọn 0 hoặc 1)", "Còn thiếu", "Mã đoạn"]
HEAD2 = ["Mã câu", "Câu hỏi", "Đoạn slide gần câu hỏi nhất (do máy tìm)", "Mở slide", "Kết luận của bạn", "Nếu có: file và trang", "Còn thiếu"]
YELLOW = PatternFill("solid", fgColor="FFF4C2", bgColor="FFF4C2")


def fill(ws, head: list, groups: list, allowed: str, merged: tuple, widths: list) -> int:
    """groups: [(question, [chunk])]; `merged` columns get one cell per question."""
    ws.append(head)
    dv = DataValidation(type="list", formula1=f'"{allowed}"', allow_blank=True, showErrorMessage=True, error=f"Chọn một trong: {allowed}")
    ws.add_data_validation(dv)
    r = 2
    for q, chunks in groups:
        for k, c in enumerate(chunks):
            text = f"{c['doc']} {c['page']}:\n{c['quote']}"
            own = lambda col, v: v if k == 0 or col not in merged else None  # noqa: E731
            ws.append([own(1, q["id"]), own(2, q["question"]), text])
            slide_link(ws.cell(r + k, 4), c["doc"], c["page"])
            if 5 not in merged or k == 0:
                dv.add(f"E{r + k}")
                ws.cell(r + k, 7, f"=COUNTBLANK(E{r + k})")
            if len(head) > 7:
                ws.cell(r + k, 8, c["id"])
            ws.row_dimensions[r + k].height = min(405, max(15 * (3 + len(text) / 88), 15 * (2 + len(q["question"]) / 26 / len(chunks))))
        if len(chunks) > 1:
            for col in merged:
                ws.merge_cells(start_row=r, start_column=col, end_row=r + len(chunks) - 1, end_column=col)
        r += len(chunks)
    style(ws, r - 1, 4, (1, 5, 7))
    for col, w in zip("ABCDEFGH", widths):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "C2"
    ws.conditional_formatting.add(f"E2:E{r - 1}", FormulaRule(formula=['AND($A2<>"",ISBLANK(E2))'], fill=YELLOW))
    return r - 1


def main(out: Path) -> None:
    if out.exists():
        sys.exit(f"{out} exists already; it may hold a review.")
    lines = lambda p: map(json.loads, p.read_text(encoding="utf-8").splitlines())  # noqa: E731
    chunks = {c["id"]: c for c in lines(ROOT / "data/corpus/chunks-v1.jsonl")}
    qs = list(lines(GOLD / "questions-final.jsonl"))
    labels: dict = {}
    for x in csv.DictReader((GOLD / "qrels-final.csv").open(encoding="utf-8-sig", newline="")):
        if x["grade"] == "2":
            labels.setdefault(x["question_id"], []).append(chunks[x["chunk_id"]])
    top = {}
    for run in RUNS:
        for x in csv.DictReader((ROOT / "experiments/results" / run / "per_question.csv").open(encoding="utf-8", newline="")):
            top[x["variant"], x["qid"]] = x["top5"].split()[:3]
    near = lambda i: list(dict.fromkeys(c for p in zip(top["hybrid_rerank", i], top["hybrid", i]) for c in p))  # noqa: E731
    g1 = [(q, labels[q["id"]]) for q in qs if q["id"] in labels]
    g2 = [(q, [chunks[c] for c in near(q["id"])]) for q in qs if not q["answerable"]]
    n1 = sum(len(c) for _, c in g1)

    wb = Workbook()
    info = wb.active
    info.title = "Hướng dẫn"
    # the question id and chunk id stay on every row of sheet 1: rescore_rq1.py reads them
    last1 = fill(wb.create_sheet(S1), HEAD1, g1, "0,1,2", (2,), [8, 34, 90, 20, 11, 34, 9, 44])
    last2 = fill(wb.create_sheet(S2), HEAD2, g2, "Không có,Có trong slide", (1, 2, 5, 6, 7), [8, 34, 90, 20, 16, 34, 9])
    text = [
        ("DUYỆT NHÃN RQ1 (NGƯỜI DUYỆT ĐỘC LẬP)", None, 1),
        ("Người duyệt (họ tên)", "", 2),
        ("Ngày duyệt", "", 2),
        ("Tự đọc và duyệt, không dùng AI?", "", 2),
        ("Tiến độ", f"=\"Còn \"&(SUM('{S1}'!G2:G{last1})+SUM('{S2}'!G2:G{last2}))&\" ô cần chọn (tổng {n1 + len(g2)})\"", 0),
        ("", None, 0),
        (f"SHEET '{S1.upper()}': {n1} ĐOẠN CỦA {len(g1)} CÂU HỎI", None, 1),
        ("Câu cần tự hỏi", "Chỉ đọc riêng đoạn này, tôi có trả lời được câu hỏi không?", 0),
        ("2", "Đủ để trả lời: đoạn có định nghĩa, quy tắc hoặc ví dụ chính mà câu hỏi cần.", 0),
        ("1", "Liên quan nhưng chỉ trả lời được một phần, còn thiếu ý chính.", 0),
        ("0", "Không giúp trả lời câu hỏi.", 0),
        ("Nhiều đoạn cho một câu", "Chấm từng đoạn riêng. Hai đoạn cùng đủ ý thì cả hai được 2.", 0),
        ("", None, 0),
        (f"SHEET '{S2.upper()}': {len(g2)} CÂU HỎI", None, 1),
        ("Cách làm", "Đọc các đoạn gần nhất, rồi tìm từ khóa (cả tiếng Anh) trong 11 file slide bằng Ctrl+F trước khi kết luận.", 0),
        ("Không có", "Slide không có nội dung để trả lời, kể cả khi có nhắc tên khái niệm.", 0),
        ("Có trong slide", "Slide trả lời được. Ghi file và trang.", 0),
        ("", None, 0),
        ("LƯU Ý", None, 1),
        ("1", "Không dùng ChatGPT, Claude hay công cụ AI nào. Nhãn ban đầu được giấu để bạn đánh giá khách quan.", 0),
        ("2", "Không có tỉ lệ 0, 1, 2 nào là mong đợi. Cứ chọn đúng như bạn thấy.", 0),
        ("3", "Ô vàng là ô còn thiếu. Không sửa cột 'Mã câu' và 'Mã đoạn' vì chương trình dùng để ghép kết quả.", 0),
        ("4", "Liên kết mở slide chỉ dùng được trên máy có thư mục dự án; ở máy khác cần gửi kèm 11 file slide.", 0),
    ]
    for r, (k, v, kind) in enumerate(text, 1):
        info.append([k, v])
        for c in info[r]:
            c.alignment = Alignment(wrap_text=kind != 1, vertical="top")
            c.font = Font(name="Calibri", size=13 if kind == 1 else 11, bold=kind == 1 or c.column == 1, color="0056D2" if kind == 1 else "111827")
        if kind == 2:
            info.cell(r, 2).border = Border(top=SIDE, bottom=SIDE, left=SIDE, right=SIDE)
    info.conditional_formatting.add("B2:B4", FormulaRule(formula=['B2=""'], fill=YELLOW))
    dv = DataValidation(type="list", formula1='"Có,Không"', allow_blank=True, showErrorMessage=True, error="Chọn Có hoặc Không")
    dv.add("B4")
    info.add_data_validation(dv)
    info["B3"].number_format = "dd/mm/yyyy"
    info.column_dimensions["A"].width, info.column_dimensions["B"].width = 34, 100
    wb.save(out)
    print(out, n1, "labels,", len(g2), "questions without evidence")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
