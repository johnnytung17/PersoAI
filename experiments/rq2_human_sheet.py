"""RQ2: independent human grading of all 80 results: the answers that were given, and the refusals.

  python experiments/rq2_human_sheet.py make  <results/rq2-...> <blank.xlsx>
  python experiments/rq2_human_sheet.py score <results/rq2-...> <graded.xlsx> [<graded by a second person>.xlsx]

make writes one block per given answer in a shuffled order, one row per cited chunk with its full text, no system name
and no earlier score. A refusal is always the same sentence, so the second sheet asks once per refused question whether
the slides hold the answer; it shows the union of the top 3 chunks of both systems in the RQ1 run, for every question. The row code is mapped back with the same seed, so nothing in the workbook tells A from B.
score prints the metrics per system and, for two graders, their agreement. It changes no file.
Needs openpyxl (the system Python has it; the ai-service venv does not).
"""

from __future__ import annotations

import csv
import json
import random
import sys
from pathlib import Path

from score_rq2 import bootstrap  # the same paired bootstrap as the first grading

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parents[1]
SEED = 20261231
CRIT = [("Đúng\n(0/1/2)", "0,1,2"), ("Có nguồn\n(0/1/2)", "0,1,2"), ("Trọng tâm\n(1/2/3)", "1,2,3"), ("Cô đọng\n(1/2/3)", "1,2,3"), ("Dễ hiểu\n(1/2/3)", "1,2,3")]
HEAD = ["Mã", "Câu hỏi", "Câu trả lời cần chấm", "Đoạn slide được trích (đầy đủ)", "Mở slide"] + [c[0] for c in CRIT] + ["Ghi chú (bắt buộc nếu dưới mức cao nhất)", "Còn thiếu"]
C0 = 6
SHEET, INFO, SHEET2 = "Chấm", "Hướng dẫn", "Câu bị từ chối"
HEAD2 = ["Mã", "Câu hỏi bị hệ thống từ chối", "Đoạn slide gần câu hỏi nhất (do máy tìm)", "Mở slide", "Slide có đủ để\ntrả lời không?", "Nếu Có: thấy ở đoạn/trang nào", "Còn thiếu"]
RQ1_RUN = ROOT / "experiments" / "results" / "20261218-215841-1a494edb6e1f"
SIDE = Side(style="thin", color="C9CED8")


def given(run: Path) -> list:
    rows = [json.loads(x) for x in (run / "answers.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
    rows = sorted((r for r in rows if not r["refusal"]), key=lambda r: (r["qid"], r["cond"]))
    random.Random(SEED).shuffle(rows)
    return [(f"C{i:02d}", r) for i, r in enumerate(rows, 1)]


def refusals(run: Path) -> list:
    """[(code, question, {systems that refused it})], one item per question."""
    by_q: dict = {}
    for x in map(json.loads, (run / "answers.jsonl").read_text(encoding="utf-8").splitlines()):
        if x["refusal"]:
            by_q.setdefault(x["qid"], (x, set()))[1].add(x["cond"])
    items = [by_q[q] for q in sorted(by_q)]
    random.Random(SEED + 1).shuffle(items)
    return [(f"T{i:02d}", x, c) for i, (x, c) in enumerate(items, 1)]


def slide_link(cell, doc: str, page: str) -> None:
    page = page.removeprefix("tr.")
    cell.value = f"{doc.removesuffix('.pdf')}\ntrang {page}"
    cell.hyperlink = (ROOT / "data" / "raw" / doc).as_uri() + f"#page={page.split('–')[0]}"


def refusal_sheet(wb: Workbook, items: list, yellow: PatternFill) -> int:
    ws = wb.create_sheet(SHEET2)
    ws.append(HEAD2)
    chunks = {c["id"]: c for c in map(json.loads, (ROOT / "data/corpus/chunks-v1.jsonl").read_text(encoding="utf-8").splitlines())}
    with (RQ1_RUN / "per_question.csv").open(encoding="utf-8", newline="") as f:
        top = {(x["variant"], x["qid"]): x["top5"].split()[:3] for x in csv.DictReader(f)}
    dv = DataValidation(type="list", formula1='"Có,Không"', allow_blank=True, showErrorMessage=True, error="Chọn Có hoặc Không")
    ws.add_data_validation(dv)
    r = 2
    for code, x, _ in items:
        ids = list(dict.fromkeys(i for pair in zip(top["hybrid_rerank", x["qid"]], top["hybrid", x["qid"]]) for i in pair))
        for k, i in enumerate(ids):
            c = chunks[i]
            text = f"{c['doc']} {c['page']}:\n{c['quote']}"
            ws.append([code if k == 0 else None, x["question"] if k == 0 else None, text])
            slide_link(ws.cell(r + k, 4), c["doc"], c["page"])
            ws.row_dimensions[r + k].height = min(405, 15 * (3 + len(text) / 88))
        ws.cell(r, 7, f"=COUNTBLANK(E{r})")
        dv.add(f"E{r}")
        for col in (1, 2, 5, 6, 7):
            ws.merge_cells(start_row=r, start_column=col, end_row=r + len(ids) - 1, end_column=col)
        r += len(ids)
    for i, w in enumerate([7, 34, 90, 20, 16, 34, 9], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    style(ws, r - 1, 4, (1, 5, 7))
    ws.freeze_panes = "C2"
    ws.conditional_formatting.add(f"E2:E{r - 1}", FormulaRule(formula=['AND($A2<>"",ISBLANK(E2))'], fill=yellow))
    ws.conditional_formatting.add(f"F2:F{r - 1}", FormulaRule(formula=['AND($E2="Có",F2="")'], fill=yellow))
    return r - 1


def style(ws, last: int, link: int, centered) -> None:
    for row in ws.iter_rows(min_row=1, max_row=last):
        for c in row:
            head = c.row == 1
            c.alignment = Alignment(wrap_text=True, vertical="center" if head else "top", horizontal="center" if head or c.column in centered else "left")
            c.border = Border(top=SIDE, bottom=SIDE, left=SIDE, right=SIDE)
            c.font = Font(name="Calibri", size=11, bold=head, color="FFFFFF" if head else "0056D2" if c.column == link else "111827", underline="single" if not head and c.column == link else None)
            if head:
                c.fill = PatternFill("solid", fgColor="0056D2")
    ws.row_dimensions[1].height = 48
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "1:1"


def make(run: Path, out: Path) -> None:
    if out.exists():
        sys.exit(f"{out} exists already; it may hold scores.")
    wb = Workbook()
    info, ws = wb.active, wb.create_sheet(SHEET)
    info.title = INFO
    ws.append(HEAD)
    items = given(run)
    last = 1 + sum(len(x["sources"]) for _, x in items)
    rules = []
    for k, (_, allowed) in enumerate(CRIT):
        dv = DataValidation(type="list", formula1=f'"{allowed}"', allow_blank=True, showErrorMessage=True, errorTitle="Giá trị không hợp lệ", error=f"Chọn một trong: {allowed}")
        dv.add(f"{get_column_letter(C0 + k)}2:{get_column_letter(C0 + k)}{last}")
        rules.append(dv)
        ws.add_data_validation(dv)
    a, z, note, miss = (get_column_letter(C0 + k) for k in (0, 4, 5, 6))
    r = 2
    for code, x in items:
        n = len(x["sources"])
        for k, src in enumerate(x["sources"]):
            text = f"[{src['tag']}] {src['doc']} {src['page']}:\n{src['quote']}"
            ws.append([code, x["question"], x["answer"], text] if k == 0 else [None, None, None, text])
            slide_link(ws.cell(r + k, 5), src["doc"], src["page"])
            ws.row_dimensions[r + k].height = min(405, 15 * (3 + max(len(text) / 80, len(x["answer"]) / 44 / n, len(x["question"]) / 24 / n)))
        ws.cell(r, C0 + 6, f"=COUNTBLANK({a}{r}:{z}{r})")
        if n > 1:
            for c in (1, 2, 3, *range(C0, C0 + 7)):
                ws.merge_cells(start_row=r, start_column=c, end_row=r + n - 1, end_column=c)
        r += n
    for i, w in enumerate([7, 28, 50, 82, 20, 10, 10, 11, 10, 10, 34, 9], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    style(ws, last, 5, (1, *range(C0, C0 + 5), C0 + 6))
    ws.freeze_panes = "D2"
    yellow = PatternFill("solid", fgColor="FFF4C2", bgColor="FFF4C2")
    ws.conditional_formatting.add(f"{a}2:{z}{last}", FormulaRule(formula=[f'AND($A2<>"",ISBLANK({a}2))'], fill=yellow))
    low = f'AND(OR(AND(F2<>"",F2<2),AND(G2<>"",G2<2),AND(H2<>"",H2<3),AND(I2<>"",I2<3),AND(J2<>"",J2<3)),{note}2="")'
    ws.conditional_formatting.add(f"{note}2:{note}{last}", FormulaRule(formula=[low], fill=yellow))
    refused = refusals(run)
    last2 = refusal_sheet(wb, refused, yellow)
    total = len(items) * 5 + len(refused)
    n_ref = sum(len(c) for _, _, c in refused)

    text = [
        ("CHẤM CÂU TRẢ LỜI RQ2 (NGƯỜI CHẤM ĐỘC LẬP)", None, 1),
        ("Người chấm (họ tên)", "", 2),
        ("Ngày chấm", "", 2),
        ("Tự đọc và chấm, không dùng AI?", "", 2),
        ("Tiến độ", f"=\"Còn \"&(SUM('{SHEET}'!{miss}2:{miss}{last})+SUM('{SHEET2}'!G2:G{last2}))&\" ô cần chấm (tổng {total})\"", 0),
        ("", None, 0),
        ("GỒM NHỮNG GÌ", None, 1),
        ("Tổng", f"40 câu hỏi × 2 hệ thống = {len(items) + n_ref} kết quả: {len(items)} câu trả lời và {n_ref} lần từ chối.", 0),
        (f"Sheet '{SHEET}'", f"{len(items)} câu trả lời, mỗi câu 5 ô điểm.", 0),
        (f"Sheet '{SHEET2}'", f"{len(refused)} câu hỏi, đại diện cho {n_ref} lần từ chối. Mọi lần từ chối đều là cùng một câu thông báo nên mỗi câu hỏi chỉ cần chấm một lần.", 0),
        ("", None, 0),
        ("CÁCH CHẤM CÂU TRẢ LỜI", None, 1),
        ("Đúng (0/1/2)", "Nội dung có trả lời đúng câu hỏi không? 0 = sai; 1 = đúng một phần hoặc thiếu ý chính; 2 = đúng và đủ ý chính.", 0),
        ("Có nguồn (0/1/2)", "Đối chiếu từng ý với đoạn slide ở cột D. 0 = không có trong đoạn; 1 = chỉ một phần ý có; 2 = mọi ý đều có.", 0),
        ("Trọng tâm (1/2/3)", "1 = lạc ý; 2 = đúng ý nhưng có chỗ thừa hoặc lệch; 3 = trả lời thẳng vào câu hỏi.", 0),
        ("Cô đọng (1/2/3)", "1 = dài dòng hoặc lặp; 2 = chấp nhận được; 3 = gọn, không thừa.", 0),
        ("Dễ hiểu (1/2/3)", "1 = khó hiểu với sinh viên mới học; 2 = hiểu được; 3 = rõ ràng.", 0),
        ("", None, 0),
        ("CÁCH CHẤM CÂU BỊ TỪ CHỐI", None, 1),
        ("Slide có đủ không?", "Có = slide có đủ nội dung để trả lời, tức là hệ thống từ chối nhầm. Không = slide không có, tức là từ chối hợp lý.", 0),
        ("Cách đọc", "Đọc lần lượt các đoạn; thấy đoạn trả lời được thì chọn Có, ghi trang và dừng. Nếu không đoạn nào trả lời được, nên tìm thêm từ khóa trong file slide (Ctrl+F) rồi mới chọn Không.", 0),
        ("", None, 0),
        ("LƯU Ý", None, 1),
        ("1", "Đọc câu hỏi, đọc câu trả lời, rồi đọc đoạn slide trước khi cho điểm. Không dùng ChatGPT, Claude hay công cụ AI nào.", 0),
        ("2", "Cho điểm đúng như bạn thấy. Điểm thấp cũng có ích như điểm cao; cho điểm dưới mức cao nhất thì ghi ngắn lý do.", 0),
        ("3", "Có câu hỏi xuất hiện hai lần vì có hai câu trả lời khác nguồn gốc. Chấm từng dòng riêng, không cần sửa cho khớp nhau.", 0),
        ("4", "Ô vàng là ô còn thiếu. Liên kết mở slide chỉ mở được trên máy có thư mục dự án; ở máy khác thì đọc đoạn slide có sẵn trong file.", 0),
        ("5", "Nếu có hai người chấm, mỗi người dùng một bản sao của file trống này và không xem điểm của nhau.", 0),
    ]
    for r, (k, v, kind) in enumerate(text, 1):
        info.append([k, v])
        for c in info[r]:
            c.alignment = Alignment(wrap_text=True, vertical="top")
            c.font = Font(name="Calibri", size=13 if kind == 1 else 11, bold=kind == 1 or c.column == 1, color="0056D2" if kind == 1 else "111827")
        if kind == 2:
            info.cell(r, 2).border = Border(top=SIDE, bottom=SIDE, left=SIDE, right=SIDE)
    info.conditional_formatting.add("B2:B4", FormulaRule(formula=['B2=""'], fill=yellow))
    dv = DataValidation(type="list", formula1='"Có,Không"', allow_blank=True, showErrorMessage=True, error="Chọn Có hoặc Không")
    dv.add("B4")
    info.add_data_validation(dv)
    info["B3"].number_format = "dd/mm/yyyy"
    info.column_dimensions["A"].width, info.column_dimensions["B"].width = 34, 100
    wb.save(out)
    print(out, len(items), "answers,", len(refused), "refused questions for", n_ref, "refusals")


def read(book: Path, items: list, refused: list) -> tuple:
    wb = load_workbook(book, data_only=True)
    rows = {r[0]: r for r in wb[SHEET].iter_rows(min_row=2, values_only=True) if r[0]}
    got = {}
    for code, x in items:
        r = rows.get(code)
        if not r or r[2] != x["answer"]:
            sys.exit(f"{book.name} {code}: the row is missing or its answer was changed.")
        marks = r[C0 - 1:C0 + 4]
        for m, (name, allowed) in zip(marks, CRIT):
            if m is None or str(m) not in allowed.split(","):
                sys.exit(f"{book.name} {code}: {name.split()[0]} is empty or not one of {allowed}: {m!r}")
        got[code] = [int(m) for m in marks]
    rows2 = {x[0]: x for x in wb[SHEET2].iter_rows(min_row=2, values_only=True) if x[0]}
    for code, x, _ in refused:
        if code not in rows2 or rows2[code][1] != x["question"] or rows2[code][4] not in ("Có", "Không"):
            sys.exit(f"{book.name} {code}: the row is missing or changed, or the choice is empty.")
        got[code] = rows2[code][4]
    info = wb[INFO]
    return got, {"grader": info["B2"].value, "date": str(info["B3"].value), "no_ai": info["B4"].value}


def score(run: Path, books: list) -> None:
    items, refused = given(run), refusals(run)
    all_rows = [json.loads(x) for x in (run / "answers.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
    answerable = sum(r["answerable"] for r in all_rows if r["cond"] == "A")
    out, marks = [], []
    for b in books:
        got, who = read(b, items, refused)
        marks.append(got)
        res = {**who, "file": b.name}
        for cond in ("A", "B"):
            m = [got[c] for c, x in items if x["cond"] == cond]
            res[cond] = {"answers": len(m), "correct_mean_answerable (refused = 0)": round(sum(x[0] for x in m) / answerable, 3),
                         "correct_mean_given": round(sum(x[0] for x in m) / len(m), 3), "supported_mean_given": round(sum(x[1] for x in m) / len(m), 3),
                         "rubric_all_ge2": f"{sum(min(x[2:]) >= 2 for x in m)}/{len(m)}"}
            res[cond]["refusal_reasonable"] = f"{sum(got[c] == 'Không' for c, _, s in refused if cond in s)}/{sum(cond in s for _, _, s in refused)}"
        mark = {(x["cond"], x["qid"]): got[c] for c, x in items}
        qids = [r["qid"] for r in all_rows if r["cond"] == "A" and r["answerable"]]
        res["B_minus_A_correct (refused = 0)"] = bootstrap(*([mark.get((c, q), [0])[0] for q in qids] for c in ("A", "B")))
        both = [q for q in qids if ("A", q) in mark and ("B", q) in mark]
        res["both_answered"] = {"n": len(both), "A_B_correct": [sum(mark[c, q][0] for q in both) / len(both) for c in ("A", "B")]}
        res["below_top"] = {n.split("\n")[0]: [f"{c} {x['qid']} {x['cond']}: {got[c][k]}" for c, x in items if got[c][k] < int(a[-1])] for k, (n, a) in enumerate(CRIT)}
        res["differs_from_question_set"] = [x["qid"] for c, x, _ in refused if (got[c] == "Có") != x["answerable"]]
        out.append(res)
    if len(marks) == 2:
        out.append({"same_mark": {n.split("\n")[0]: f"{sum(marks[0][c][k] == marks[1][c][k] for c, _ in items)}/{len(items)}" for k, (n, _) in enumerate(CRIT)},
                    "same_refusal": f"{sum(marks[0][c] == marks[1][c] for c, _, _ in refused)}/{len(refused)}"})
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) < 4 or sys.argv[1] not in ("make", "score"):
        sys.exit(__doc__)
    if sys.argv[1] == "make":
        make(Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        score(Path(sys.argv[2]), [Path(x) for x in sys.argv[3:]])
