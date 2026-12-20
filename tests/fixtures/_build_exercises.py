# Generates sql-exercises.json (the JSON is what the app and tests read; this script only keeps it tidy and consistent).
import json
import pathlib


def ex(code, group, topic_id, kind, level, prompt, concept, ref, correct, wrong, order=False, check=None):
    d = {"code": code, "group": group, "topicId": topic_id, "kind": kind, "level": level, "prompt": prompt,
         "conceptHint": concept, "referenceSql": ref, "orderMatters": order}
    if check:
        d["checkSql"] = check
    d["correct"] = correct
    d["wrong"] = [{"sql": s, "why": w} for s, w in wrong]
    return d


CHECK_SV = "SELECT MaSV, HoTen, Lop, NamSinh FROM SinhVien ORDER BY MaSV"
CHECK_DIEM = "SELECT MaSV, MaMH, Diem FROM Diem ORDER BY MaSV, MaMH"

E = []
# ---- SELECT / WHERE (4)
E.append(ex("sel-01", "SELECT/WHERE", 2, "sql_select", "cơ bản",
  "Liệt kê MaSV và HoTen của các sinh viên lớp IT02.",
  "Dùng WHERE để lọc theo cột Lop; chuỗi ký tự đặt trong dấu nháy đơn.",
  "SELECT MaSV, HoTen FROM SinhVien WHERE Lop = 'IT02'",
  ["SELECT masv, hoten FROM sinhvien WHERE lop IN ('IT02')",
   "SELECT sv.MaSV, sv.HoTen FROM SinhVien AS sv WHERE sv.Lop LIKE 'IT02' ORDER BY sv.MaSV"],
  [("SELECT MaSV, HoTen FROM SinhVien WHERE Lop = 'IT01'", "lọc nhầm lớp IT01"),
   ("SELECT MaSV, HoTen FROM SinhVien", "thiếu điều kiện WHERE nên lấy cả lớp IT01"),
   ("SELECT HoTen, MaSV FROM SinhVien WHERE Lop = 'IT02'", "đổi thứ tự hai cột so với đề")]))
E.append(ex("sel-02", "SELECT/WHERE", 2, "sql_select", "cơ bản",
  "Liệt kê MaSV, HoTen, NamSinh của các sinh viên sinh từ năm 2004 trở về sau (NamSinh >= 2004). Sắp xếp theo NamSinh giảm dần, cùng năm thì theo MaSV tăng dần.",
  "ORDER BY có thể sắp theo nhiều cột; mỗi cột có ASC hoặc DESC riêng.",
  "SELECT MaSV, HoTen, NamSinh FROM SinhVien WHERE NamSinh >= 2004 ORDER BY NamSinh DESC, MaSV ASC",
  ["SELECT MaSV, HoTen, NamSinh FROM SinhVien WHERE NamSinh BETWEEN 2004 AND 2005 ORDER BY NamSinh DESC, MaSV",
   "SELECT masv, hoten, namsinh FROM sinhvien WHERE namsinh >= 2004 ORDER BY 3 DESC, 1"],
  [("SELECT MaSV, HoTen, NamSinh FROM SinhVien WHERE NamSinh >= 2004 ORDER BY NamSinh ASC, MaSV ASC", "sắp xếp năm sinh tăng dần thay vì giảm dần"),
   ("SELECT MaSV, HoTen, NamSinh FROM SinhVien WHERE NamSinh > 2004 ORDER BY NamSinh DESC, MaSV", "dùng > thay cho >= nên bỏ sót người sinh năm 2004"),
   ("SELECT MaSV, HoTen, NamSinh FROM SinhVien WHERE NamSinh >= 2004 ORDER BY MaSV", "sắp theo MaSV thay vì NamSinh giảm dần")], order=True))
E.append(ex("sel-03", "SELECT/WHERE", 2, "sql_select", "cơ bản",
  "Liệt kê MaMH và TenMH của các môn có SoTC = 3 và tên môn chứa chữ 'mạng' (không phân biệt hoa thường).",
  "LIKE phân biệt hoa thường trong PostgreSQL; ILIKE hoặc LOWER() thì không.",
  "SELECT MaMH, TenMH FROM MonHoc WHERE SoTC = 3 AND TenMH ILIKE '%mạng%'",
  ["SELECT MaMH, TenMH FROM MonHoc WHERE SoTC = 3 AND LOWER(TenMH) LIKE '%mạng%'",
   "SELECT mamh, tenmh FROM monhoc WHERE tenmh ILIKE '%mạng%' AND sotc >= 3"],
  [("SELECT MaMH, TenMH FROM MonHoc WHERE SoTC = 3 AND TenMH LIKE '%mạng%'", "LIKE phân biệt hoa thường nên bỏ sót 'Mạng máy tính'"),
   ("SELECT MaMH, TenMH FROM MonHoc WHERE SoTC = 3", "thiếu điều kiện về tên môn"),
   ("SELECT MaMH, TenMH FROM MonHoc WHERE SoTC = 3 OR TenMH ILIKE '%mạng%'", "dùng OR thay cho AND")]))
E.append(ex("sel-04", "SELECT/WHERE", 2, "sql_select", "trung bình",
  "Liệt kê MaSV và HoTen của các sinh viên có điểm môn CSDL từ 8 trở lên (bảng SinhVien và Diem). Mỗi sinh viên xuất hiện một lần.",
  "Có thể lọc bằng IN với truy vấn con, EXISTS hoặc nối bảng rồi lọc.",
  "SELECT MaSV, HoTen FROM SinhVien WHERE MaSV IN (SELECT MaSV FROM Diem WHERE MaMH = 'CSDL' AND Diem >= 8)",
  ["SELECT sv.MaSV, sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaMH = 'CSDL' AND d.Diem >= 8",
   "SELECT MaSV, HoTen FROM SinhVien sv WHERE EXISTS (SELECT 1 FROM Diem d WHERE d.MaSV = sv.MaSV AND d.MaMH = 'CSDL' AND d.Diem >= 8)"],
  [("SELECT MaSV, HoTen FROM SinhVien WHERE MaSV IN (SELECT MaSV FROM Diem WHERE MaMH = 'CSDL' AND Diem > 8)", "dùng > thay cho >= nên bỏ sót người đúng 8 điểm"),
   ("SELECT MaSV, HoTen FROM SinhVien WHERE MaSV IN (SELECT MaSV FROM Diem WHERE Diem >= 8)", "không giới hạn môn CSDL"),
   ("SELECT sv.MaSV, sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaMH = 'CTDL' AND d.Diem >= 8", "nhầm môn CTDL")]))
# ---- JOIN (4)
E.append(ex("join-01", "JOIN", 3, "sql_select", "cơ bản",
  "Liệt kê HoTen, TenMH và Diem của các sinh viên lớp IT02 (chỉ những dòng đã có điểm).",
  "Nối ba bảng: SinhVien – Diem qua MaSV, Diem – MonHoc qua MaMH.",
  "SELECT sv.HoTen, mh.TenMH, d.Diem FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV JOIN MonHoc mh ON mh.MaMH = d.MaMH WHERE sv.Lop = 'IT02'",
  ["SELECT sv.HoTen, mh.TenMH, d.Diem FROM SinhVien sv INNER JOIN Diem d ON d.MaSV = sv.MaSV INNER JOIN MonHoc mh ON mh.MaMH = d.MaMH WHERE sv.Lop = 'IT02'",
   "SELECT sv.HoTen, mh.TenMH, d.Diem FROM SinhVien sv, Diem d, MonHoc mh WHERE sv.MaSV = d.MaSV AND mh.MaMH = d.MaMH AND sv.Lop = 'IT02'"],
  [("SELECT sv.HoTen, mh.TenMH, d.Diem FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV LEFT JOIN MonHoc mh ON mh.MaMH = d.MaMH WHERE sv.Lop = 'IT02'", "LEFT JOIN thêm sinh viên chưa có điểm"),
   ("SELECT sv.HoTen, d.MaMH, d.Diem FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE sv.Lop = 'IT02'", "hiện mã môn thay vì tên môn"),
   ("SELECT sv.HoTen, mh.TenMH, d.Diem FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV JOIN MonHoc mh ON mh.MaMH = d.MaMH", "thiếu điều kiện lớp IT02")]))
E.append(ex("join-02", "JOIN", 3, "sql_select", "trung bình",
  "Liệt kê MaSV và HoTen của các sinh viên chưa có điểm môn nào.",
  "LEFT JOIN giữ mọi sinh viên; những người không khớp có cột bên Diem là NULL.",
  "SELECT sv.MaSV, sv.HoTen FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaSV IS NULL",
  ["SELECT MaSV, HoTen FROM SinhVien sv WHERE NOT EXISTS (SELECT 1 FROM Diem d WHERE d.MaSV = sv.MaSV)",
   "SELECT MaSV, HoTen FROM SinhVien WHERE MaSV NOT IN (SELECT MaSV FROM Diem)"],
  [("SELECT sv.MaSV, sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaSV IS NULL", "INNER JOIN rồi lọc NULL luôn trả về rỗng"),
   ("SELECT sv.MaSV, sv.HoTen FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV", "không lọc nên lấy cả người đã có điểm"),
   ("SELECT sv.MaSV, sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV", "chỉ lấy người đã có điểm (ngược đề)")]))
E.append(ex("join-03", "JOIN", 3, "sql_select", "trung bình",
  "Liệt kê các cặp sinh viên khác nhau cùng lớp IT02, mỗi cặp một lần (MaSV1 < MaSV2): hai cột MaSV1 và MaSV2.",
  "Tự nối (self join): nối bảng SinhVien với chính nó, điều kiện a.MaSV < b.MaSV để mỗi cặp chỉ xuất hiện một lần.",
  "SELECT a.MaSV AS MaSV1, b.MaSV AS MaSV2 FROM SinhVien a JOIN SinhVien b ON a.Lop = b.Lop AND a.MaSV < b.MaSV WHERE a.Lop = 'IT02'",
  ["SELECT a.MaSV, b.MaSV FROM SinhVien a, SinhVien b WHERE a.Lop = b.Lop AND a.MaSV < b.MaSV AND a.Lop = 'IT02'",
   "SELECT a.MaSV, b.MaSV FROM SinhVien a CROSS JOIN SinhVien b WHERE a.MaSV < b.MaSV AND a.Lop = 'IT02' AND b.Lop = 'IT02'"],
  [("SELECT a.MaSV, b.MaSV FROM SinhVien a JOIN SinhVien b ON a.Lop = b.Lop AND a.MaSV <> b.MaSV WHERE a.Lop = 'IT02'", "dùng <> nên mỗi cặp xuất hiện hai lần"),
   ("SELECT a.MaSV, b.MaSV FROM SinhVien a JOIN SinhVien b ON a.Lop = b.Lop AND a.MaSV < b.MaSV", "thiếu điều kiện lớp IT02 nên lấy cả lớp IT01"),
   ("SELECT a.MaSV, b.MaSV FROM SinhVien a JOIN SinhVien b ON a.Lop = b.Lop AND a.MaSV <= b.MaSV WHERE a.Lop = 'IT02'", "dùng <= nên có cả cặp một sinh viên với chính mình")]))
E.append(ex("join-04", "JOIN", 3, "sql_select", "nâng cao",
  "Liệt kê HoTen của các sinh viên có điểm ở cả hai môn CSDL và CTDL. Mỗi tên xuất hiện một lần.",
  "Cần hai dòng điểm khác nhau của cùng một sinh viên: nối bảng Diem hai lần với hai bí danh.",
  "SELECT sv.HoTen FROM SinhVien sv JOIN Diem a ON a.MaSV = sv.MaSV AND a.MaMH = 'CSDL' JOIN Diem b ON b.MaSV = sv.MaSV AND b.MaMH = 'CTDL'",
  ["SELECT HoTen FROM SinhVien WHERE MaSV IN (SELECT MaSV FROM Diem WHERE MaMH = 'CSDL') AND MaSV IN (SELECT MaSV FROM Diem WHERE MaMH = 'CTDL')",
   "SELECT sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaMH IN ('CSDL', 'CTDL') GROUP BY sv.MaSV, sv.HoTen HAVING COUNT(DISTINCT d.MaMH) = 2"],
  [("SELECT sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaMH IN ('CSDL', 'CTDL')", "IN nghĩa là một trong hai môn và còn lặp tên"),
   ("SELECT sv.HoTen FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV WHERE d.MaMH = 'CSDL' OR d.MaMH = 'CTDL'", "OR nghĩa là một trong hai môn"),
   ("SELECT sv.HoTen FROM SinhVien sv JOIN Diem a ON a.MaSV = sv.MaSV AND a.MaMH = 'CSDL'", "chỉ xét môn CSDL")]))
# ---- GROUP BY / HAVING (4)
E.append(ex("grp-01", "GROUP BY/HAVING", 4, "sql_select", "cơ bản",
  "Đếm số sinh viên của mỗi lớp: hai cột Lop và SoSV.",
  "GROUP BY Lop rồi dùng hàm tổng hợp COUNT.",
  "SELECT Lop, COUNT(*) AS SoSV FROM SinhVien GROUP BY Lop",
  ["SELECT lop, COUNT(masv) FROM sinhvien GROUP BY lop",
   "SELECT Lop, COUNT(1) AS SoSV FROM SinhVien GROUP BY 1"],
  [("SELECT Lop, COUNT(*) AS SoSV FROM SinhVien GROUP BY Lop HAVING COUNT(*) > 4", "HAVING loại mất lớp IT02 (4 sinh viên)"),
   ("SELECT Lop, COUNT(DISTINCT NamSinh) AS SoSV FROM SinhVien GROUP BY Lop", "đếm số năm sinh khác nhau chứ không phải số sinh viên"),
   ("SELECT NamSinh, COUNT(*) AS SoSV FROM SinhVien GROUP BY NamSinh", "gom theo năm sinh thay vì lớp")]))
E.append(ex("grp-02", "GROUP BY/HAVING", 4, "sql_select", "cơ bản",
  "Tính điểm trung bình của từng môn đã có điểm, làm tròn 2 chữ số thập phân: hai cột MaMH và DiemTB.",
  "AVG tính trung bình theo nhóm; ROUND(giá_trị, 2) làm tròn 2 chữ số.",
  "SELECT MaMH, ROUND(AVG(Diem), 2) AS DiemTB FROM Diem GROUP BY MaMH",
  ["SELECT mamh, ROUND(SUM(diem) / COUNT(diem), 2) FROM diem GROUP BY mamh",
   "SELECT d.MaMH, ROUND(AVG(d.Diem), 2) AS DiemTB FROM Diem d GROUP BY d.MaMH ORDER BY d.MaMH"],
  [("SELECT MaMH, AVG(Diem) AS DiemTB FROM Diem GROUP BY MaMH", "chưa làm tròn 2 chữ số"),
   ("SELECT MaMH, ROUND(AVG(Diem), 1) AS DiemTB FROM Diem GROUP BY MaMH", "làm tròn 1 chữ số thay vì 2"),
   ("SELECT MaSV, ROUND(AVG(Diem), 2) AS DiemTB FROM Diem GROUP BY MaSV", "gom theo sinh viên thay vì môn")]))
E.append(ex("grp-03", "GROUP BY/HAVING", 4, "sql_select", "trung bình",
  "Liệt kê các môn có ít nhất 4 sinh viên có điểm và điểm trung bình từ 7 trở lên: hai cột MaMH và SoSV (số sinh viên có điểm).",
  "Điều kiện trên kết quả của hàm tổng hợp phải đặt trong HAVING, không phải WHERE.",
  "SELECT MaMH, COUNT(*) AS SoSV FROM Diem GROUP BY MaMH HAVING COUNT(*) >= 4 AND AVG(Diem) >= 7",
  ["SELECT MaMH, COUNT(Diem) FROM Diem GROUP BY MaMH HAVING AVG(Diem) >= 7 AND COUNT(Diem) >= 4",
   "SELECT t.MaMH, t.n AS SoSV FROM (SELECT MaMH, COUNT(*) AS n, AVG(Diem) AS tb FROM Diem GROUP BY MaMH) t WHERE t.n >= 4 AND t.tb >= 7"],
  [("SELECT MaMH, COUNT(*) AS SoSV FROM Diem GROUP BY MaMH HAVING COUNT(*) >= 4", "thiếu điều kiện điểm trung bình (lấy cả CTDL)"),
   ("SELECT MaMH, COUNT(*) AS SoSV FROM Diem GROUP BY MaMH HAVING COUNT(*) > 4 AND AVG(Diem) >= 7", "dùng > 4 nên bỏ sót môn đúng 4 sinh viên"),
   ("SELECT MaMH, COUNT(*) AS SoSV FROM Diem WHERE Diem >= 7 GROUP BY MaMH HAVING COUNT(*) >= 4", "lọc từng điểm bằng WHERE chứ không lọc trung bình nhóm")]))
E.append(ex("grp-04", "GROUP BY/HAVING", 4, "sql_select", "nâng cao",
  "Với mỗi sinh viên (kể cả sinh viên chưa có điểm), cho MaSV và số môn đã có điểm (cột SoMon, bằng 0 nếu chưa có).",
  "LEFT JOIN để giữ mọi sinh viên; COUNT(cột của bảng Diem) không đếm NULL còn COUNT(*) thì có.",
  "SELECT sv.MaSV, COUNT(d.MaMH) AS SoMon FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV GROUP BY sv.MaSV",
  ["SELECT MaSV, (SELECT COUNT(*) FROM Diem d WHERE d.MaSV = sv.MaSV) AS SoMon FROM SinhVien sv",
   "SELECT sv.MaSV, COUNT(d.Diem) FROM SinhVien sv LEFT OUTER JOIN Diem d ON sv.MaSV = d.MaSV GROUP BY sv.MaSV ORDER BY sv.MaSV"],
  [("SELECT sv.MaSV, COUNT(*) AS SoMon FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV GROUP BY sv.MaSV", "COUNT(*) đếm cả dòng NULL nên người chưa có điểm ra 1"),
   ("SELECT sv.MaSV, COUNT(d.MaMH) AS SoMon FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV GROUP BY sv.MaSV", "INNER JOIN làm mất sinh viên chưa có điểm"),
   ("SELECT d.MaSV, COUNT(*) AS SoMon FROM Diem d GROUP BY d.MaSV", "chỉ gồm sinh viên đã có điểm")]))
# ---- DML (3)
E.append(ex("dml-01", "DML", 2, "sql_dml", "cơ bản",
  "Thêm một sinh viên mới: MaSV = 'SV13', HoTen = 'Trần Hải', Lop = 'IT02', NamSinh = 2005.",
  "INSERT INTO bảng (các cột) VALUES (các giá trị tương ứng).",
  "INSERT INTO SinhVien (MaSV, HoTen, Lop, NamSinh) VALUES ('SV13', 'Trần Hải', 'IT02', 2005)",
  ["INSERT INTO SinhVien VALUES ('SV13', 'Trần Hải', 'IT02', 2005)",
   "INSERT INTO sinhvien (hoten, masv, namsinh, lop) VALUES ('Trần Hải', 'SV13', 2005, 'IT02')"],
  [("INSERT INTO SinhVien (MaSV, HoTen, Lop, NamSinh) VALUES ('SV13', 'Trần Hải', 'IT01', 2005)", "sai lớp"),
   ("INSERT INTO SinhVien (MaSV, HoTen, Lop, NamSinh) VALUES ('SV13', 'Trần Hải', 'IT02', 2004)", "sai năm sinh"),
   ("INSERT INTO SinhVien (MaSV, HoTen, Lop, NamSinh) VALUES ('SV13', 'Trần Hải', 'IT02', 2005), ('SV14', 'Mai Linh', 'IT02', 2005)", "thêm thừa một sinh viên")],
  check=CHECK_SV))
E.append(ex("dml-02", "DML", 2, "sql_dml", "trung bình",
  "Cộng thêm 0,5 điểm cho mọi điểm môn CSDL đang dưới 7 (các môn khác giữ nguyên).",
  "UPDATE bảng SET cột = biểu_thức WHERE điều_kiện; không có WHERE thì cập nhật mọi dòng.",
  "UPDATE Diem SET Diem = Diem + 0.5 WHERE MaMH = 'CSDL' AND Diem < 7",
  ["UPDATE diem SET diem = LEAST(diem + 0.5, 10) WHERE mamh = 'CSDL' AND diem < 7",
   "UPDATE Diem d SET Diem = d.Diem + 0.5 WHERE d.Diem < 7 AND d.MaMH = 'CSDL'"],
  [("UPDATE Diem SET Diem = Diem + 0.5 WHERE Diem < 7", "thiếu điều kiện môn CSDL nên đổi cả môn khác"),
   ("UPDATE Diem SET Diem = Diem + 1 WHERE MaMH = 'CSDL' AND Diem < 7", "cộng 1 điểm thay vì 0,5"),
   ("UPDATE Diem SET Diem = Diem + 0.5 WHERE MaMH = 'CSDL'", "thiếu điều kiện điểm dưới 7")],
  check=CHECK_DIEM))
E.append(ex("dml-03", "DML", 2, "sql_dml", "cơ bản",
  "Xoá khỏi bảng Diem mọi dòng điểm dưới 6.",
  "DELETE FROM bảng WHERE điều_kiện; nhớ WHERE, nếu không sẽ xoá hết.",
  "DELETE FROM Diem WHERE Diem < 6",
  ["DELETE FROM diem WHERE diem <= 5.5",
   "DELETE FROM Diem d WHERE d.Diem < 6"],
  [("DELETE FROM Diem WHERE Diem <= 6", "dùng <= nên xoá cả điểm 6,0"),
   ("DELETE FROM Diem WHERE Diem < 5", "ngưỡng 5 nên còn sót điểm 5,0 và 5,5"),
   ("DELETE FROM Diem", "thiếu WHERE nên xoá toàn bộ")],
  check=CHECK_DIEM))

data = {
    "version": 1,
    "database": "persoai_sandbox",
    "note": "Bộ 15 bài SQL chuẩn (SELECT/WHERE 4, JOIN 4, GROUP BY/HAVING 4, DML 3). Mỗi bài có ≥ 2 lời giải đúng khác đáp án mẫu và ≥ 2 lời giải sai; "
            "sandbox ở backend/db/sandbox/schema.sql. Bộ chấm so kết quả: cột theo vị trí (bỏ qua tên), dòng như tập hợp; bài có ORDER BY thì xét cả thứ tự.",
    "exercises": E,
}
out = pathlib.Path(__file__).with_name("sql-exercises.json")
out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(len(E), "exercises;", sum(len(e["correct"]) for e in E), "correct;", sum(len(e["wrong"]) for e in E), "wrong")
