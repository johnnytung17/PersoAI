-- Practice sandbox (database persoai_sandbox, HND-01..03, 08, 09).
-- Run as the admin role by SandboxService; safe to run repeatedly: it rebuilds the sample data every time.
-- Student SQL runs as the low-privilege role sv_sandbox inside a transaction that is always rolled back.

CREATE TABLE IF NOT EXISTS sinhvien (
  masv    VARCHAR(10) PRIMARY KEY,
  hoten   VARCHAR(60) NOT NULL,
  lop     VARCHAR(10) NOT NULL,
  namsinh INT NOT NULL
);

CREATE TABLE IF NOT EXISTS monhoc (
  mamh  VARCHAR(10) PRIMARY KEY,
  tenmh VARCHAR(80) NOT NULL,
  sotc  INT NOT NULL CHECK (sotc BETWEEN 1 AND 6)
);

CREATE TABLE IF NOT EXISTS diem (
  masv VARCHAR(10) NOT NULL REFERENCES sinhvien(masv),
  mamh VARCHAR(10) NOT NULL REFERENCES monhoc(mamh),
  diem NUMERIC(3,1) CHECK (diem BETWEEN 0 AND 10),
  PRIMARY KEY (masv, mamh)
);

TRUNCATE diem, sinhvien, monhoc;

INSERT INTO sinhvien (masv, hoten, lop, namsinh) VALUES
  ('SV01', 'Nguyễn An',  'IT01', 2004),
  ('SV02', 'Trần Bình',  'IT01', 2004),
  ('SV03', 'Đỗ Hà',      'IT01', 2005),
  ('SV04', 'Lê Chi',     'IT01', 2004),
  ('SV05', 'Phạm Dũng',  'IT01', 2003),
  ('SV06', 'Bùi Khánh',  'IT01', 2005),
  ('SV07', 'Võ Giang',   'IT01', 2004),
  ('SV08', 'Hồ Lan',     'IT01', 2005),
  ('SV09', 'Đặng Minh',  'IT02', 2004),
  ('SV10', 'Ngô Nam',    'IT02', 2003),
  ('SV11', 'Lý Oanh',    'IT02', 2005),
  ('SV12', 'Dương Phúc', 'IT02', 2004);

INSERT INTO monhoc (mamh, tenmh, sotc) VALUES
  ('CSDL', 'Cơ sở dữ liệu',    3),
  ('CTDL', 'Cấu trúc dữ liệu', 3),
  ('MMT',  'Mạng máy tính',    3),
  ('TRR',  'Toán rời rạc',     2),
  ('ANM',  'An ninh mạng',     3);   -- no grades yet

INSERT INTO diem (masv, mamh, diem) VALUES
  ('SV01', 'CSDL', 8.5), ('SV02', 'CSDL', 7.0), ('SV04', 'CSDL', 9.0), ('SV05', 'CSDL', 6.5),
  ('SV07', 'CSDL', 8.0), ('SV09', 'CSDL', 5.5), ('SV10', 'CSDL', 7.5),
  ('SV01', 'CTDL', 9.0), ('SV02', 'CTDL', 6.0), ('SV04', 'CTDL', 8.0), ('SV09', 'CTDL', 4.5),
  ('SV01', 'MMT',  7.5), ('SV05', 'MMT',  8.0), ('SV10', 'MMT',  6.0), ('SV11', 'MMT',  9.5),
  ('SV02', 'TRR',  5.0), ('SV04', 'TRR',  7.0);

-- Privileges: the student role may only read and change these three tables; it cannot create or drop anything.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO sv_sandbox;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON sinhvien, monhoc, diem TO sv_sandbox;
