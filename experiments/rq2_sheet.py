"""RQ2 blind grading in Excel: build the workbook from blind-sheet.csv, and write the graded workbook back to it.

  python experiments/rq2_sheet.py to-xlsx experiments/results/rq2-<time>   -> cham-mu-RQ2.xlsx
  python experiments/rq2_sheet.py to-csv  experiments/results/rq2-<time>   -> blind-sheet.csv (for score_rq2.py)

Needs openpyxl (the system Python has it; the ai-service venv does not). The workbook shows one row per answer, two rows
per question, in the order of blind-sheet.csv, so it says nothing about which answer is A or B. Cells that the grading
rules in the run's README leave empty are filled with "-" and greyed; a refused answer to a question that is in the
materials gets 0 for "đúng", as the README says. to-csv keeps the ungraded sheet once as blind-sheet.blank.csv.
"""

from __future__ import annotations

import csv
import shutil
import sys
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

XLSX = "cham-mu-RQ2.xlsx"
REFUSAL = "Không đủ bằng chứng trong tài liệu"
# (csv column without the slot number, header in the workbook, allowed values)
CRIT = [
    ("đúng (0-2)", "Đúng\n0–2", "0,1,2"),
    ("có nguồn hỗ trợ (0-2)", "Có nguồn\nhỗ trợ 0–2", "0,1,2"),
    ("từ chối hợp lý (0/1/-)", "Từ chối\nhợp lý 0/1", "0,1,-"),
    ("trọng tâm (1-3)", "Trọng tâm\n1–3", "1,2,3,-"),
    ("cô đọng (1-3)", "Cô đọng\n1–3", "1,2,3,-"),
    ("dễ hiểu (1-3)", "Dễ hiểu\n1–3", "1,2,3,-"),
]
PREF, NOTE = "tốt hơn (1/2/ngang)", "ghi chú"
HEAD = ["#", "qid", "Câu hỏi", "Có trong\ntài liệu", "Trả lời", "Nội dung câu trả lời", "Đoạn nguồn được trích"] + [c[1] for c in CRIT] + ["Tốt hơn\n1/2/ngang", "Ghi chú", "Còn thiếu"]
C0 = 8  # first criterion column (H)
CP, CN, CM = C0 + len(CRIT), C0 + len(CRIT) + 1, C0 + len(CRIT) + 2  # preference, note, missing
GREY = PatternFill("solid", fgColor="E7E9EE")
TODO = PatternFill("solid", fgColor="FFF4C2")
HEADF = PatternFill("solid", fgColor="0056D2")
THIN = Side(style="thin", color="C9CED8")


def rules(in_doc: bool, refused: bool) -> dict:
    """What the README asks for each criterion of one answer: None = to grade, otherwise the fixed value."""
    if refused:
        return {"đúng (0-2)": 0 if in_doc else "-", "có nguồn hỗ trợ (0-2)": "-", "từ chối hợp lý (0/1/-)": None,
                "trọng tâm (1-3)": "-", "cô đọng (1-3)": "-", "dễ hiểu (1-3)": "-"}
    return {"đúng (0-2)": None if in_doc else "-", "có nguồn hỗ trợ (0-2)": None, "từ chối hợp lý (0/1/-)": "-" if in_doc else None,
            "trọng tâm (1-3)": None, "cô đọng (1-3)": None, "dễ hiểu (1-3)": None}


def to_xlsx(run: Path) -> None:
    rows = list(csv.DictReader((run / "blind-sheet.csv").open(encoding="utf-8-sig", newline="")))
    wb = Workbook()
    guide = wb.active
    guide.title = "Hướng dẫn"
    ws = wb.create_sheet("Chấm")
    ws.append(HEAD)
    for i, c in enumerate(ws[1], 1):
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = HEADF
        c.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center")
    ws.row_dimensions[1].height = 34
    widths = [4, 6, 30, 9, 7, 62, 52] + [10] * len(CRIT) + [10, 24, 9]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    dv = {v: DataValidation(type="list", formula1=f'"{v}"', allow_blank=True, showErrorMessage=True,
                            errorTitle="Giá trị không hợp lệ", error=f"Chọn một trong: {v}") for _, _, v in CRIT}
    dvp = DataValidation(type="list", formula1='"1,2,ngang"', allow_blank=True, showErrorMessage=True, error="Chọn 1, 2 hoặc ngang")
    for d in [*dv.values(), dvp]:
        ws.add_data_validation(d)

    r = 2
    for n, q in enumerate(rows, 1):
        in_doc = q["câu hỏi có trong tài liệu"].strip() == "có"
        for slot in ("1", "2"):
            ans, src = q[f"trả lời {slot}"], q[f"nguồn {slot}"]
            refused = ans.strip().startswith(REFUSAL)
            fixed = rules(in_doc, refused)
            ws.append([n if slot == "1" else None, q["qid"], q["câu hỏi"] if slot == "1" else None, q["câu hỏi có trong tài liệu"] if slot == "1" else None,
                       int(slot), ans, src])
            for k, (col, _, allowed) in enumerate(CRIT):
                cell = ws.cell(r, C0 + k)
                old = q[f"{col} {slot}"].strip()
                if fixed[col] is not None:
                    cell.value, cell.fill = fixed[col], GREY
                    cell.font = Font(color="6B7280")
                else:
                    cell.value = int(old) if old.isdigit() else (old or None)
                    dv[allowed].add(cell)
                cell.alignment = Alignment(horizontal="center", vertical="top")
            # cells still to fill in this row (and the preference, counted on the first row of the pair)
            todo = ",".join(f"{get_column_letter(C0 + k)}{r}" for k, (col, _, _) in enumerate(CRIT) if fixed[col] is None)
            pref = f'+(${get_column_letter(CP)}{r}="")' if slot == "1" else ""
            ws.cell(r, CM, f"=COUNTBLANK({todo}){pref}" if todo else (f"=0{pref}" if pref else 0))
            for c in range(1, CM + 1):
                cell = ws.cell(r, c)
                cell.border = Border(top=THIN if slot == "1" else None, bottom=THIN, left=THIN, right=THIN)
                if c < C0:
                    cell.alignment = Alignment(wrap_text=True, vertical="top")
            lines = max(len(ans) / 70, len(src) / 58, len(q["câu hỏi"]) / 32 if slot == "1" else 0)
            ws.row_dimensions[r].height = min(400, max(30, 15 * (lines + 1)))
            r += 1
        top = r - 2
        for c in (1, 3, 4, CP, CN):
            ws.merge_cells(start_row=top, start_column=c, end_row=top + 1, end_column=c)
            ws.cell(top, c).alignment = Alignment(wrap_text=True, vertical="top", horizontal="center" if c in (1, 4, CP) else "left")
        pc = ws.cell(top, CP)
        old = q[PREF].strip()
        pc.value = int(old) if old in ("1", "2") else (old or None)
        dvp.add(pc)
        ws.cell(top, CN).value = q[NOTE] or None
    last = r - 1
    # yellow = still to grade
    rng = f"{get_column_letter(C0)}2:{get_column_letter(CP)}{last}"
    ws.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISBLANK({get_column_letter(C0)}2),$E2<>"")'], fill=TODO))
    ws.conditional_formatting.add(f"{get_column_letter(CM)}2:{get_column_letter(CM)}{last}", FormulaRule(formula=[f"{get_column_letter(CM)}2>0"], fill=TODO))
    ws.freeze_panes = "F2"
    ws.auto_filter.ref = f"A1:{get_column_letter(CM)}{last}"

    m = get_column_letter(CM)
    text = [
        ("Chấm mù RQ2: 40 câu hỏi × 2 câu trả lời (A = hybrid, B = hybrid + re-rank, đã xáo, không biết câu nào của hệ nào)", True),
        ("", False),
        ("Tiến độ", True),
        (f'="Còn "&SUM(\'Chấm\'!{m}2:{m}{last})&" ô cần chấm"', False),
        ("", False),
        ("Cách chấm", True),
        ("• Mỗi câu hỏi có 2 dòng (Trả lời 1, Trả lời 2). Chỉ chấm các ô trắng/vàng; ô xám đã điền sẵn theo quy tắc, không cần sửa.", False),
        ("• Ô vàng = chưa chấm. Cột 'Còn thiếu' ở cuối mỗi dòng đếm số ô còn trống của dòng đó.", False),
        ("• Đúng (0–2): 0 sai, 1 đúng một phần, 2 đúng. Câu trong tài liệu mà bị từ chối đã điền sẵn 0. Câu ngoài tài liệu không chấm.", False),
        ("• Có nguồn hỗ trợ (0–2): nội dung có khớp đoạn nguồn được trích (cột G) không: 0 không, 1 một phần, 2 có.", False),
        ("• Từ chối hợp lý (0/1): chấm câu bị từ chối, và câu ngoài tài liệu mà vẫn có trả lời. 1 hợp lý, 0 không.", False),
        ("• Trọng tâm, Cô đọng, Dễ hiểu (1–3, SDD 4.4): chỉ chấm câu có trả lời. 1 kém, 2 đạt, 3 tốt.", False),
        ("• Tốt hơn: so hai câu trả lời của cùng câu hỏi: 1, 2 hoặc ngang.", False),
        ("• Ô chỉ nhận giá trị trong danh sách (mũi tên bên phải ô). Không mở key.json và answers.jsonl trước khi chấm xong.", False),
        ("", False),
        ("Chấm xong", True),
        ("Lưu file này (giữ dạng .xlsx), rồi chạy hai lệnh trong thư mục D:\\Workspace\\PersoAI:", False),
        (f"python experiments/rq2_sheet.py to-csv {run.as_posix()}", False),
        (f"ai-service/.venv/Scripts/python.exe experiments/score_rq2.py {run.as_posix()}", False),
        ("Lệnh thứ hai ghi scores.json; số liệu đó dùng để điền Bảng 3.8 của báo cáo.", False),
    ]
    for t, bold in text:
        guide.append([t])
        guide.cell(guide.max_row, 1).font = Font(bold=bold, size=13 if bold else 11)
        guide.cell(guide.max_row, 1).alignment = Alignment(wrap_text=True, vertical="top")
    guide.column_dimensions["A"].width = 110
    guide["A4"].font = Font(bold=True, color="B45309", size=12)
    wb.active = 1
    out = run / XLSX
    wb.save(out)
    print(out, f"{len(rows)} câu hỏi, {last - 1} dòng")


def to_csv(run: Path) -> None:
    ws = load_workbook(run / XLSX, data_only=False)["Chấm"]
    path = run / "blind-sheet.csv"
    rows = list(csv.DictReader(path.open(encoding="utf-8-sig", newline="")))
    fields = list(rows[0].keys())
    by_q = {q["qid"]: q for q in rows}
    val = lambda v: "" if v is None else str(int(v)) if isinstance(v, float) and v.is_integer() else str(v).strip()  # noqa: E731
    top = {}
    for r in range(2, ws.max_row + 1):
        qid, slot = ws.cell(r, 2).value, ws.cell(r, 5).value
        if not qid:
            continue
        slot = str(slot)
        if slot == "1":
            top[qid] = r
        for k, (col, _, _) in enumerate(CRIT):
            by_q[qid][f"{col} {slot}"] = val(ws.cell(r, C0 + k).value)
    for qid, r in top.items():
        by_q[qid][PREF] = val(ws.cell(r, CP).value)
        by_q[qid][NOTE] = val(ws.cell(r, CN).value)
    blank = run / "blind-sheet.blank.csv"
    if not blank.exists():
        shutil.copy(path, blank)
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    empty = sum(1 for q in rows for k in fields if k.split(" ")[0] in {"đúng", "có", "từ", "trọng", "cô", "dễ", "tốt"} and k != "câu hỏi có trong tài liệu" and not q[k])
    print(path, f"(ô trống: {empty})")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("to-xlsx", "to-csv"):
        sys.exit(__doc__)
    (to_xlsx if sys.argv[1] == "to-xlsx" else to_csv)(Path(sys.argv[2]))
