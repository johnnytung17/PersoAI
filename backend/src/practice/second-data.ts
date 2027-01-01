/**
 * The second data set a submission is graded on. It replaces the sample rows inside the same transaction that is rolled back
 * afterwards, so nothing is stored. A query that only fits the rows on the screen (results typed in, > instead of >=) gives a
 * different result here than the reference solution.
 *
 * What the rows have to keep: no grade is NULL and no two CSDL grades are equal (exercises that sort by grade name no second key),
 * names are unique, and the rows that exercises insert (SV13, SV20, SV21, HDH, SV06–TRR, IT02–ANM) do not exist yet.
 * What they are for: grades equal to a limit (6, 7, 8), to the average of all grades (7.0) or of their own subject (TRR, MMT),
 * a tie for the oldest student, a subject with exactly 4 grades averaging 7, subjects and students without grades.
 */
export const SECOND_DATA = `
DELETE FROM diem; DELETE FROM sinhvien; DELETE FROM monhoc;
INSERT INTO sinhvien (masv, hoten, lop, namsinh) VALUES
  ('SV01', 'Nguyễn An', 'IT01', 2004), ('SV02', 'Trần Bình', 'IT02', 2004), ('SV04', 'Lê Chi', 'IT01', 2002),
  ('SV05', 'Phạm Dũng', 'IT01', 2003), ('SV06', 'Bùi Khánh', 'IT01', 2005), ('SV08', 'Hồ Lan', 'IT02', 2005),
  ('SV09', 'Đặng Minh', 'IT02', 2002), ('SV10', 'Ngô Nam', 'IT02', 2003), ('SV11', 'Lý Oanh', 'IT01', 2006),
  ('SV14', 'Lương Tâm', 'IT03', 2004), ('SV15', 'Vũ Quỳnh', 'IT02', 2004), ('SV16', 'Mai Sơn', 'IT03', 2005);
INSERT INTO monhoc (mamh, tenmh, sotc) VALUES
  ('CSDL', 'Cơ sở dữ liệu', 3), ('CTDL', 'Cấu trúc dữ liệu', 4), ('MMT', 'Mạng máy tính', 3), ('TRR', 'Toán rời rạc', 2),
  ('ANM', 'An ninh mạng', 3), ('QTM', 'Quản trị mạng', 3), ('LTM', 'Lập trình mạng', 4);
INSERT INTO diem (masv, mamh, diem) VALUES
  ('SV01', 'CSDL', 8.0), ('SV02', 'CSDL', 7.0), ('SV04', 'CSDL', 9.5), ('SV05', 'CSDL', 6.5), ('SV09', 'CSDL', 7.5), ('SV10', 'CSDL', 6.0), ('SV14', 'CSDL', 5.0),
  ('SV01', 'CTDL', 8.0), ('SV02', 'CTDL', 5.0), ('SV04', 'CTDL', 9.0), ('SV05', 'CTDL', 6.0),
  ('SV04', 'MMT', 8.0), ('SV10', 'MMT', 6.5), ('SV11', 'MMT', 5.0),
  ('SV04', 'TRR', 5.5), ('SV05', 'TRR', 7.5), ('SV09', 'TRR', 6.5),
  ('SV05', 'LTM', 7.0), ('SV09', 'LTM', 7.5), ('SV15', 'LTM', 9.0);
`;
