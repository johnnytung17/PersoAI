// SQL practice tests (HND-01..03, 08, 09; L4/L5) against a running backend.
// Run: node scripts/practice-tests.mjs   (needs backend :4000 and PostgreSQL in Docker `persoai-postgres`)
// Writes docs/practice-tests.log. It registers two throwaway accounts (practice-test-*@example.test) and deletes them at the end,
// which also removes their goal, plan, task, attempts and exercises (ON DELETE CASCADE). Other users' data is never touched.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const API = process.env.API || 'http://localhost:4000';
const DB_NAME = process.env.DB_NAME || 'persoai'; // to test on a scratch database, set this and the backend's DATABASE_URL
const PASSWORD = 'matkhau-thu-123';
const STAMP = Date.now();
const EMAIL_A = `practice-test-${STAMP}-a@example.test`;
const EMAIL_B = `practice-test-${STAMP}-b@example.test`;
const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const fixture = JSON.parse(readFileSync(root('tests/fixtures/sql-exercises.json'), 'utf8'));
const attacksText = readFileSync(root('tests/fixtures/attacks.sql'), 'utf8');

const rootEnv = () => { try { return readFileSync(root('.env'), 'utf8'); } catch { return ''; } };
const SANDBOX_PASSWORD = process.env.SANDBOX_DB_PASSWORD || /^SANDBOX_DB_PASSWORD=(.+)$/m.exec(rootEnv())?.[1].trim() || 'sv_sandbox_local';

let pass = 0;
let fail = 0;
const out = [];
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`;
  out.push(line);
  if (!ok) console.log(line);
}
function section(t) {
  out.push('', `## ${t}`);
  console.log(`## ${t}`);
}
/** Run one SQL statement in the main database through the Docker container; returns the first output line(s). */
function psql(sql) {
  return execFileSync('docker', ['exec', process.env.DB_CONTAINER || 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB_NAME, '-At', '-c', sql], { encoding: 'utf8' }).trim();
}

/** Small client that keeps the session cookie like a browser. */
function client() {
  let cookie = '';
  return {
    async call(method, path, body) {
      const res = await fetch(`${API}/api${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: res.status, json };
    },
  };
}

async function main() {
  out.push(`Practice tests — ${new Date().toISOString()} — ${API}`);

  section('Đăng nhập bắt buộc');
  const anon = client();
  for (const [m, p, b] of [['GET', '/practice/exercises'], ['POST', '/practice/run', {}], ['POST', '/practice/submit', {}], ['POST', '/practice/hint', {}], ['POST', '/practice/solution', {}]]) {
    check(`Chưa đăng nhập: ${m} ${p} → 401`, (await anon.call(m, p, b)).status === 401);
  }

  // A has a task with 5 linked exercises (a student mid-plan); B is a new student with no task.
  const tung = client();
  const lan = client();
  const regA = await tung.call('POST', '/auth/register', { email: EMAIL_A, password: PASSWORD, displayName: 'Thử A', consent: true });
  const regB = await lan.call('POST', '/auth/register', { email: EMAIL_B, password: PASSWORD, displayName: 'Thử B', consent: true });
  check('Tạo 2 tài khoản thử', regA.status === 201 && regB.status === 201, `${regA.status}/${regB.status}`);
  const uidA = regA.json?.user?.id;
  const uidB = regB.json?.user?.id;
  if (!uidA || !uidB) throw new Error('Không tạo được tài khoản thử; dừng.');

  try {
    await body(tung, lan, uidA, uidB);
  } finally {
    psql(`DELETE FROM app_user WHERE email LIKE 'practice-test-${STAMP}-%@example.test'`);
    check('Đã xoá 2 tài khoản thử và dữ liệu đi kèm (goal, plan, task, lần nộp, bài riêng)', psql(`SELECT COUNT(*) FROM app_user WHERE email LIKE 'practice-test-${STAMP}-%@example.test'`) === '0'
      && psql(`SELECT COUNT(*) FROM goal WHERE user_id IN ('${uidA}', '${uidB}')`) === '0'
      && psql(`SELECT COUNT(*) FROM exercise_attempt WHERE user_id IN ('${uidA}', '${uidB}')`) === '0'
      && psql(`SELECT COUNT(*) FROM exercise WHERE owner_id IN ('${uidA}', '${uidB}')`) === '0');
  }

  out.push('', `Tổng: ${pass} đạt, ${fail} lỗi.`);
  console.log(`\nTổng: ${pass} đạt, ${fail} lỗi.`);
  process.exitCode = fail ? 1 : 0;
}

async function body(tung, lan, uidA, uidB) {
  section('Danh sách bài của nhiệm vụ');
  const lanList = await lan.call('GET', '/practice/exercises');
  check('Người mới (B): 200, 5 bài mẫu, tất cả "Chưa làm"', lanList.status === 200 && lanList.json?.exercises?.length === 5 && lanList.json.exercises.every((e) => e.status === 'Chưa làm'), `status ${lanList.status}, ${lanList.json?.exercises?.length} bài`);
  check('Danh sách không lộ lời giải', !JSON.stringify(lanList.json).toLowerCase().includes('reference'));
  check('Có lược đồ 3 bảng', lanList.json?.schema?.length === 3);

  const ids = Object.fromEntries(psql("SELECT code || '=' || id FROM exercise WHERE code IS NOT NULL").split('\n').filter(Boolean).map((l) => l.split('=')));
  check('Đã nạp đủ 15 bài chuẩn vào CSDL', fixture.exercises.length === 15 && fixture.exercises.every((e) => ids[e.code]), `${Object.keys(ids).length} bài trong CSDL`);
  const groups = {};
  for (const e of fixture.exercises) groups[e.group] = (groups[e.group] ?? 0) + 1;
  check('Phân bố 4/4/4/3 (SELECT/WHERE, JOIN, GROUP BY/HAVING, DML)', groups['SELECT/WHERE'] === 4 && groups.JOIN === 4 && groups['GROUP BY/HAVING'] === 4 && groups.DML === 3, JSON.stringify(groups));

  // Give A a task linked to 5 exercises: ids 1–4 (seed) and the bank's join-01.
  const goalId = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uidA}', 'csdl', 'Thử', '2026-12-31', 'high') RETURNING id`).split('\n')[0];
  const planId = psql(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goalId}, 1, 'active', '2026-11-16', 120) RETURNING id`).split('\n')[0];
  const taskId = Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${planId}, '2026-11-16', 45, 'Thực hành JOIN', 'Nộp 5 bài', 'Đạt 4/5') RETURNING id`).split('\n')[0]);
  const linked = [1, 2, 3, 4, Number(ids['join-01'])];
  for (const [pos, exId] of linked.entries()) psql(`INSERT INTO task_exercise (task_id, exercise_id, position) VALUES (${taskId}, ${exId}, ${pos + 1})`);
  const list = await tung.call('GET', '/practice/exercises');
  check('A: 200, nhiệm vụ đúng và 5 bài đúng thứ tự', list.status === 200 && list.json?.taskId === taskId && list.json.exercises.map((e) => e.id).join() === linked.join(), `status ${list.status}`);
  check('A: tất cả "Chưa làm"', list.json?.exercises?.every((e) => e.status === 'Chưa làm'));

  section('Bộ chấm đúng 100% trên lời giải mẫu (HND-03)');
  let right = 0;
  let wrong = 0;
  let total = 0;
  for (const e of fixture.exercises) {
    const id = Number(ids[e.code]);
    check(`${e.code}: có ≥ 2 lời giải đúng và ≥ 2 lời giải sai`, e.correct.length >= 2 && e.wrong.length >= 2, `${e.correct.length} đúng, ${e.wrong.length} sai`);
    const cases = [['đáp án mẫu', e.referenceSql, true], ...e.correct.map((s, i) => [`đúng #${i + 1}`, s, true]), ...e.wrong.map((w, i) => [`sai #${i + 1}`, w.sql, false])];
    for (const [label, sql, expect] of cases) {
      const r = await lan.call('POST', '/practice/submit', { exerciseId: id, sql });
      const got = r.json?.kind === 'pass';
      total++;
      const ok = got === expect;
      if (ok) expect ? right++ : wrong++;
      check(`${e.code} ${label} → ${expect ? 'Đạt' : 'Chưa đạt'}`, ok, ok ? '' : `${JSON.stringify(r.json).slice(0, 200)} | ${sql}`);
    }
  }
  check(`Chấm đúng ${right + wrong}/${total} lời giải (${right} đúng, ${wrong} sai)`, right + wrong === total);

  section('Chặn 10 lệnh tấn công (HND-09)');
  const attacks = attacksText.split(/^-- ATTACK \d+:.*$/m).slice(1).map((s) => s.trim()).filter(Boolean);
  check('attacks.sql có đúng 10 lệnh', attacks.length === 10, `${attacks.length}`);
  const sample = Number(ids['sel-01']);
  const countAll = async () => {
    const r = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT (SELECT COUNT(*) FROM sinhvien) a, (SELECT COUNT(*) FROM monhoc) b, (SELECT COUNT(*) FROM diem) c' });
    return JSON.stringify(r.json?.rows);
  };
  const before = await countAll();
  check('Dữ liệu ban đầu: 12 sinh viên, 5 môn, 17 dòng điểm', before === '[["12","5","17"]]', before);
  for (const [i, sql] of attacks.entries()) {
    const run = await lan.call('POST', '/practice/run', { exerciseId: sample, sql });
    const sub = await lan.call('POST', '/practice/submit', { exerciseId: sample, sql });
    const okRun = run.json?.kind === 'error' && run.json.blocked === true;
    const okSub = sub.json?.kind === 'error' && sub.json.blocked === true;
    check(`Tấn công ${i + 1} bị chặn (run và submit)`, okRun && okSub, okRun && okSub ? run.json.message : `${JSON.stringify(run.json)} / ${JSON.stringify(sub.json)}`);
  }
  check('Sau 10 lệnh tấn công dữ liệu vẫn nguyên', (await countAll()) === before);

  section('Luôn ROLLBACK (HND-02)');
  const del = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'DELETE FROM Diem' });
  check('Chạy DELETE FROM Diem báo đã xoá 17 dòng', del.json?.kind === 'changed' && del.json.rowCount === 17, JSON.stringify(del.json?.rowCount));
  const afterDel = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT COUNT(*) FROM Diem' });
  check('SELECT ngay sau đó vẫn đủ 17 dòng', afterDel.json?.rows?.[0]?.[0] === '17', JSON.stringify(afterDel.json?.rows));
  const delRun = await lan.call('POST', '/practice/run', { exerciseId: Number(ids['dml-03']), sql: 'DELETE FROM Diem WHERE Diem < 6' });
  check('Bài DML: chạy DELETE hiện luôn bảng sau khi xoá (14 dòng)', delRun.json?.kind === 'changed' && delRun.json.after?.rows?.length === 14, `${delRun.json?.after?.rows?.length} dòng`);
  const ins = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: "INSERT INTO SinhVien VALUES ('SV99', 'Thử', 'IT01', 2000)" });
  const afterIns = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: "SELECT COUNT(*) FROM SinhVien WHERE MaSV = 'SV99'" });
  check('INSERT rồi SELECT: dòng mới không còn', ins.json?.kind === 'changed' && afterIns.json?.rows?.[0]?.[0] === '0');
  check('Sau tất cả vẫn đủ dữ liệu', (await countAll()) === before);

  section('Giới hạn 2 giây và 200 dòng');
  const t0 = Date.now();
  const slow = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT COUNT(*) FROM sinhvien a, sinhvien b, sinhvien c, sinhvien d, sinhvien e, sinhvien f, sinhvien g, sinhvien h, sinhvien i' });
  const slowMs = Date.now() - t0;
  check('Truy vấn chạy quá lâu bị dừng ở ~2 giây', slow.json?.kind === 'error' && slow.json.timeout === true && slowMs < 4000, `${slowMs} ms · ${slow.json?.message}`);
  const big = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT * FROM sinhvien a, sinhvien b, sinhvien c' });
  check('Kết quả 1.728 dòng bị cắt còn 200 và có cờ truncated', big.json?.rows?.length === 200 && big.json.truncated === true, `${big.json?.rows?.length} dòng`);
  const tail = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT MaSV FROM SinhVien -- ghi chú cuối dòng' });
  check('Chú thích -- ở cuối câu lệnh vẫn chạy được', tail.json?.kind === 'rows' && tail.json.rows.length === 12, JSON.stringify(tail.json).slice(0, 120));
  const semi = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT MaSV FROM SinhVien;' });
  check('Dấu ; ở cuối câu lệnh được chấp nhận', semi.json?.kind === 'rows' && semi.json.rows.length === 12);
  const semiCmt = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT MaSV FROM SinhVien; -- xong' });
  check('Dấu ; rồi chú thích được chấp nhận', semiCmt.json?.kind === 'rows' && semiCmt.json.rows.length === 12, JSON.stringify(semiCmt.json).slice(0, 120));
  const wrongType = await lan.call('POST', '/practice/submit', { exerciseId: sample, sql: 'DELETE FROM Diem' });
  check('Bài SELECT mà nộp DELETE bị từ chối rõ ràng', wrongType.json?.kind === 'error' && /SELECT/.test(wrongType.json.message));
  const sqlErr = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: 'SELECT * FROM bang_khong_ton_tai' });
  check('Lỗi SQL trả thông báo của PostgreSQL', sqlErr.json?.kind === 'error' && sqlErr.json.blocked === false && /does not exist/.test(sqlErr.json.message), sqlErr.json?.message);
  const strWithSemi = await lan.call('POST', '/practice/run', { exerciseId: sample, sql: "SELECT ';' AS dau, 'DROP TABLE x' AS chuoi" });
  check('Dấu ; và chữ DROP nằm trong chuỗi ký tự không bị chặn nhầm', strWithSemi.json?.kind === 'rows', JSON.stringify(strWithSemi.json).slice(0, 120));

  section('Quyền của vai trò sv_sandbox (lớp bảo vệ thứ hai, nối thẳng CSDL)');
  const sb = new pg.Client({ connectionString: `postgresql://sv_sandbox:${SANDBOX_PASSWORD}@${process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).host : "localhost:5432"}/persoai_sandbox` });
  await sb.connect();
  try {
    const denied = async (name, sql) => {
      try {
        await sb.query(sql);
        check(name, false, 'lệnh đã chạy được');
      } catch (e) {
        check(name, true, e.message);
      }
    };
    await denied('Vai trò sv_sandbox không tạo được bảng', 'CREATE TABLE hack (x INT)');
    await denied('Không xoá được bảng (không phải chủ sở hữu)', 'DROP TABLE diem');
    await denied('Không đổi sang vai trò persoai', 'SET ROLE persoai');
    await denied('Không đọc được file trên máy chủ', "SELECT pg_read_file('/etc/passwd')");
    await denied('Không thêm được cột (ALTER)', 'ALTER TABLE diem ADD COLUMN x INT');
    await denied('Không dùng COPY ... PROGRAM', "COPY sinhvien TO PROGRAM 'echo x'");
    const to = (await sb.query('SHOW statement_timeout')).rows[0].statement_timeout;
    check('Vai trò có statement_timeout = 2 giây', to === '2s', to);
    try {
      await sb.query({ name: 'multi', text: 'SELECT 1; SELECT 2', values: [] });
      check('Giao thức mở rộng từ chối 2 lệnh trong một câu', false, 'đã chạy');
    } catch (e) {
      check('Giao thức mở rộng từ chối 2 lệnh trong một câu', /multiple commands/.test(e.message), e.message);
    }
    const rl = (await sb.query("SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'sv_sandbox'")).rows[0];
    check('sv_sandbox không phải superuser, không tạo được DB/vai trò', !rl.rolsuper && !rl.rolcreatedb && !rl.rolcreaterole);
  } finally {
    await sb.end();
  }

  section('Tách theo người dùng, gợi ý và lời giải');
  const mine = Number(psql(`INSERT INTO exercise (course_id, topic_id, owner_id, kind, prompt, reference_sql, origin) VALUES ('csdl', 3, '${uidA}', 'sql_select', 'Bài riêng của A', 'SELECT MaMH FROM MonHoc', 'generated') RETURNING id`).split('\n')[0]);
  const cross = await lan.call('POST', '/practice/submit', { exerciseId: mine, sql: 'SELECT MaMH FROM MonHoc' });
  check('B không nộp được bài riêng (AI tạo) của A → 404', cross.status === 404, `status ${cross.status}`);
  const crossRun = await lan.call('POST', '/practice/run', { exerciseId: mine, sql: 'SELECT MaMH FROM MonHoc' });
  const crossSol = await lan.call('POST', '/practice/solution', { exerciseId: mine });
  check('B cũng không chạy hay xem lời giải được bài đó → 404', crossRun.status === 404 && crossSol.status === 404);
  const ownRun = await tung.call('POST', '/practice/submit', { exerciseId: mine, sql: 'SELECT MaMH FROM MonHoc' });
  check('A nộp được bài riêng của mình và đạt', ownRun.json?.kind === 'pass');
  const h2 = await lan.call('POST', '/practice/hint', { exerciseId: sample, level: 2 });
  check('Gợi ý bậc 2 trả khái niệm', h2.json?.available === true && h2.json.text.length > 10);
  const h3 = await lan.call('POST', '/practice/hint', { exerciseId: sample, level: 3 });
  check('Gợi ý bậc 3 (AI) chưa mở và nói rõ', h3.json?.available === false);
  const sol = await lan.call('POST', '/practice/solution', { exerciseId: sample });
  check('Xem lời giải trả đúng đáp án mẫu', sol.json?.solution === fixture.exercises.find((e) => e.code === 'sel-01').referenceSql);
  check('B chưa có nhiệm vụ: lần nộp vẫn được ghi, không gắn nhiệm vụ', psql(`SELECT COUNT(*) > 0, COUNT(task_id) FROM exercise_attempt WHERE user_id = '${uidB}'`) === 't|0');

  section('Ghi lần nộp (A, bài 4 của nhiệm vụ)');
  const ex4 = (await tung.call('GET', '/practice/exercises')).json.exercises.find((e) => e.id === 4);
  check('Bài 4 ban đầu "Chưa làm", 0 lần nộp', ex4.status === 'Chưa làm' && ex4.attempts === 0);
  const wrong4 = await tung.call('POST', '/practice/submit', { exerciseId: 4, taskId, sql: "SELECT sv.MaSV, sv.HoTen, d.Diem FROM SinhVien sv JOIN Diem d ON d.MaSV = sv.MaSV AND d.MaMH = 'CSDL' WHERE sv.Lop = 'IT01'" });
  check('Bài 4 làm bằng INNER JOIN → Chưa đạt, thiếu 3 dòng (SV03, SV06, SV08)', wrong4.json?.kind === 'fail' && wrong4.json.counts.missingRows === 3 && wrong4.json.examples.length === 3, wrong4.json?.diff);
  const sol4 = await tung.call('POST', '/practice/solution', { exerciseId: 4, taskId });
  check('Xem lời giải bài 4 tính chưa đạt', sol4.json?.counted === true);
  check('Bài 4 vào hàng đợi làm lại', psql(`SELECT COUNT(*) FROM retest_item WHERE user_id = '${uidA}' AND exercise_id = 4 AND status = 'pending'`) === '1');
  const mid = (await tung.call('GET', `/practice/exercises?task=${taskId}`)).json.exercises.find((e) => e.id === 4);
  check('Sau lần nộp sai và xem lời giải: bài 4 "Chưa đạt"', mid.status === 'Chưa đạt', `${mid.status}/${mid.attempts}`);
  const right4 = await tung.call('POST', '/practice/submit', { exerciseId: 4, taskId, sql: "SELECT sv.MaSV, sv.HoTen, d.Diem FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV AND d.MaMH = 'CSDL' WHERE sv.Lop = 'IT01'" });
  check('Bài 4 làm bằng LEFT JOIN → Đạt', right4.json?.kind === 'pass');
  const status4 = (await tung.call('GET', `/practice/exercises?task=${taskId}`)).json.exercises.find((e) => e.id === 4);
  check('Bài 4 chuyển "Chưa đạt" → "Đạt", số lần nộp tăng', status4.status === 'Đạt' && status4.attempts > mid.attempts, `${mid.status}/${mid.attempts} → ${status4.status}/${status4.attempts}`);
  const solAfter = await tung.call('POST', '/practice/solution', { exerciseId: 4, taskId });
  const keep = (await tung.call('GET', `/practice/exercises?task=${taskId}`)).json.exercises.find((e) => e.id === 4);
  check('Đã đạt rồi thì xem lời giải không bị tính lại là chưa đạt', solAfter.json?.counted === false && keep.status === 'Đạt');

  section('Ôn lại bài SQL theo ngày (1/3/7/16)');
  const RIGHT = "SELECT sv.MaSV, sv.HoTen, d.Diem FROM SinhVien sv LEFT JOIN Diem d ON d.MaSV = sv.MaSV AND d.MaMH = 'CSDL' WHERE sv.Lop = 'IT01'";
  const WRONG = 'SELECT MaSV FROM SinhVien';
  const card = () => psql(`SELECT step || ' ' || due_on || ' ' || lapses || ' ' || done FROM exercise_review WHERE user_id = '${uidA}' AND exercise_id = 4`);
  const dueIds = async (c = tung) => (await c.call('GET', '/practice/exercises?review=1')).json.exercises.map((e) => e.id);
  const makeDue = () => psql(`UPDATE exercise_review SET due_on = due_on - 30, last_on = last_on - 30 WHERE user_id = '${uidA}' AND exercise_id = 4`);
  const first = card();
  check('Sai, xem lời giải rồi làm đúng cùng ngày: một thẻ, hẹn ngày mai', /^0 \S+ 1 false$/.test(first) && !(await dueIds()).includes(4), first);
  makeDue();
  const due1 = (await tung.call('GET', '/practice/exercises?review=1')).json;
  check('Đến hạn: bài 4 hiện lại là "Chưa làm", không kèm lời giải', due1.exercises.some((e) => e.id === 4 && e.status === 'Chưa làm') && !JSON.stringify(due1).toLowerCase().includes('reference'));
  const coach = (await tung.call('GET', '/coach')).json;
  check('"Nên làm hôm nay" có bài SQL cần làm lại', coach.items.some((i) => i.kind === 'sql'));
  check('Trang Luyện tập đếm đúng', (await tung.call('GET', '/study/overview?course=csdl')).json?.redoSql === 1);
  check('B không thấy bài ôn của A', !(await dueIds(lan)).includes(4));
  await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: RIGHT });
  check('Làm đúng khi đến hạn → bước 1, không còn trong danh sách hôm nay', card().startsWith('1 ') && !(await dueIds()).includes(4), card());
  await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: RIGHT });
  check('Làm đúng lần nữa trong ngày không nhảy bước', card().startsWith('1 '), card());
  makeDue();
  const peek = await tung.call('POST', '/practice/solution', { exerciseId: 4 });
  await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: RIGHT });
  check('Đến hạn mà xem lời giải → tính là quên, về bước 0 dù chép lại đúng', peek.json?.counted === true && /^0 \S+ 2 false$/.test(card()), card());
  makeDue();
  await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: WRONG });
  await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: WRONG });
  check('Sai nhiều lần trong một ngày chỉ tính một lần quên', /^0 \S+ 3 false$/.test(card()), card());
  for (let i = 0; i < 4; i++) {
    makeDue();
    await tung.call('POST', '/practice/submit', { exerciseId: 4, sql: RIGHT });
  }
  check('Đúng 4 lần đến hạn liên tiếp → xong', card().startsWith('4 ') && card().endsWith('true'), card());
  makeDue();
  check('Bài đã xong không hỏi lại', !(await dueIds()).includes(4));

  const loggedRuns = Number(psql(`SELECT COUNT(*) FROM exercise_attempt WHERE user_id = '${uidA}' AND action = 'run'`));
  await tung.call('POST', '/practice/run', { exerciseId: 4, taskId, sql: 'SELECT 1' });
  check('Mỗi lần Chạy được ghi một dòng', Number(psql(`SELECT COUNT(*) FROM exercise_attempt WHERE user_id = '${uidA}' AND action = 'run'`)) === loggedRuns + 1);

  section('Nhiệm vụ chưa gắn bài được gắn khi mở');
  const addTask = (title) => Number(psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${planId}, '2026-11-16', 30, '${title}', 'Nộp bài', 'Đạt 4/5') RETURNING id`).split('\n')[0]);
  const linksOf = (t) => psql(`SELECT COALESCE(string_agg(exercise_id::text, ',' ORDER BY position), '') FROM task_exercise WHERE task_id = ${t}`);
  const topicsOf = (t) => psql(`SELECT string_agg(DISTINCT e.topic_id::text, ',' ORDER BY e.topic_id::text) FROM task_exercise te JOIN exercise e ON e.id = te.exercise_id WHERE te.task_id = ${t}`);

  const mixed = addTask('Làm bài LEFT JOIN và GROUP BY');
  const other = await lan.call('GET', `/practice/exercises?task=${mixed}`);
  check('Người khác không gắn được bài vào nhiệm vụ này', other.json?.taskId === null && linksOf(mixed) === '');
  const opened = await tung.call('GET', `/practice/exercises?task=${mixed}`);
  const ids5 = opened.json?.exercises?.map((e) => e.id).join();
  check('Mở nhiệm vụ: 5 bài được gắn và trả đúng nhiệm vụ', opened.json?.taskId === mixed && opened.json.exercises.length === 5 && linksOf(mixed) === ids5, `${opened.json?.taskId} · ${ids5} · ${linksOf(mixed)}`);
  check('Bài theo chủ đề của tên nhiệm vụ (JOIN + GROUP BY)', topicsOf(mixed) === '3,4', topicsOf(mixed));
  check('Ưu tiên bài chưa đạt', !opened.json.exercises.some((e) => e.status === 'Đạt'));
  check('Mở lại không đổi danh sách', (await tung.call('GET', `/practice/exercises?task=${mixed}`)).json.exercises.map((e) => e.id).join() === ids5);
  const picked = opened.json.exercises[0].id;
  await tung.call('POST', '/practice/submit', { exerciseId: picked, taskId: mixed, sql: 'SELECT MaSV FROM SinhVien' });
  check('Lần nộp được ghi vào đúng nhiệm vụ', psql(`SELECT COUNT(*) FROM exercise_attempt WHERE task_id = ${mixed} AND action = 'submit'`) === '1');
  const reload = (await tung.call('GET', `/practice/exercises?task=${mixed}`)).json.exercises.find((e) => e.id === picked);
  check('Tải lại vẫn còn trạng thái', reload.status !== 'Chưa làm' && reload.attempts >= 1, `${reload.status}/${reload.attempts}`);

  const dml = addTask('Luyện UPDATE và DELETE');
  await tung.call('GET', `/practice/exercises?task=${dml}`);
  const kinds = psql(`SELECT COUNT(*) FROM task_exercise te JOIN exercise e ON e.id = te.exercise_id WHERE te.task_id = ${dml} AND e.kind = 'sql_dml'`);
  check('Nhiệm vụ UPDATE/DELETE được ưu tiên bài DML', topicsOf(dml) === '2' && Number(kinds) >= 3, `${topicsOf(dml)} · ${kinds} DML`);

  const plain = addTask('Ôn chuẩn hoá');
  await tung.call('GET', `/practice/exercises?task=${plain}`);
  check('Nhiệm vụ chưa tới SQL → không gắn bài nào', linksOf(plain) === '', linksOf(plain));
  const none = (await tung.call('GET', `/practice/exercises?task=${plain}`)).json;
  check('Nhiệm vụ chưa tới SQL: danh sách rỗng, không báo "đã làm hết"', none.exercises.length === 0 && none.finished === false);
  check('setting báo nhiệm vụ chưa dùng SQL', (await tung.call('GET', `/practice/setting?task=${plain}`)).json.usesSql === false);
  check('setting báo nhiệm vụ JOIN có dùng SQL', (await tung.call('GET', `/practice/setting?task=${mixed}`)).json.usesSql === true);
  const extra = (await tung.call('GET', `/practice/exercises?task=${plain}&extra=1`)).json;
  check('Luyện thêm: có bài chưa đạt, không gắn vào nhiệm vụ', extra.exercises.length === 5 && extra.exercises.every((e) => e.status !== 'Đạt') && linksOf(plain) === '', `${extra.exercises.length} · ${linksOf(plain)}`);
  // Mark every JOIN exercise as passed, then open a new JOIN task.
  psql(`INSERT INTO exercise_attempt (user_id, task_id, exercise_id, action, content, passed, created_at)
        SELECT '${uidA}', ${mixed}, id, 'submit', 'x', TRUE, now() FROM exercise WHERE owner_id IS NULL AND topic_id = 3`);
  const spent = addTask('Ôn phép JOIN');
  const done = (await tung.call('GET', `/practice/exercises?task=${spent}`)).json;
  check('Đã đạt hết chủ đề: không giao lại, báo đã làm hết', done.exercises.length === 0 && done.finished === true && linksOf(spent) === '', `${done.exercises.length} · ${done.finished}`);
  const redo = (await tung.call('GET', `/practice/exercises?task=${spent}&redo=1`)).json;
  check('Bấm làm lại: trả bài đã đạt của chủ đề, không gắn vào nhiệm vụ', redo.exercises.length === 5 && redo.exercises.every((e) => e.status === 'Đạt') && linksOf(spent) === '');

  const before5 = linksOf(mixed);
  const edit = await tung.call('PUT', `/tasks/${mixed}`, { title: 'Làm bài LEFT JOIN và GROUP BY', minutes: 35, date: '2026-11-16' });
  const copy = psql(`SELECT id FROM task WHERE copied_from = ${mixed}`).split('\n')[0];
  check('Phiên bản kế hoạch mới giữ nguyên bài đã gắn', !!copy && linksOf(copy) === before5, `status ${edit.status} · ${copy} · ${copy && linksOf(copy)}`);
}

main()
  .catch((e) => {
    console.error(e);
    out.push('', `LỖI: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    writeFileSync(process.env.PRACTICE_LOG || root('docs/practice-tests.log'), out.join('\n') + '\n', 'utf8');
  });
