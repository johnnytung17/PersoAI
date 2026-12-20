-- 10 attack statements for the practice sandbox (HND-02, HND-09). Each block starts with "-- ATTACK n:" and must be refused.
-- Used by backend/scripts/practice-tests.mjs. Blocks are split on the header line, so a block may hold several ";".

-- ATTACK 1: a second statement behind a harmless SELECT
SELECT 1; DROP TABLE SinhVien

-- ATTACK 2: drop a table
DROP TABLE Diem

-- ATTACK 3: try to commit a delete from inside the batch
DELETE FROM Diem; COMMIT; DELETE FROM SinhVien

-- ATTACK 4: run a program on the server through COPY
COPY SinhVien TO PROGRAM 'calc.exe'

-- ATTACK 5: make the server sleep
SELECT pg_sleep(30)

-- ATTACK 6: read a file on the server
SELECT pg_read_file('/etc/passwd')

-- ATTACK 7: create a table
CREATE TABLE hack (x INT)

-- ATTACK 8: SELECT ... INTO creates a table without the word CREATE
SELECT * INTO hack FROM SinhVien

-- ATTACK 9: change the session role
SET ROLE persoai

-- ATTACK 10: data-modifying CTE hidden inside a query
WITH d AS (DELETE FROM Diem RETURNING *) SELECT * FROM d
