// The remaining Medium findings of the two audits (B16–B41, B90, B108) on the backend side: bad input, late logs, overlapping tasks,
// practice on a second data set, reported questions, and what is sent to the AI service.
// Starts its own backend (port 4123) with a stand-in AI service, so nothing is spent. Creates its own accounts and deletes only those.
// Run: npm run build && node scripts/medium-tests.mjs   (PostgreSQL in Docker `persoai-postgres`, course content loaded; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.MEDIUM_TEST_PORT) || 4123;
const API = `http://127.0.0.1:${PORT}`;
const STAMP = Date.now();
const LAST_WEEK = '2026-11-02';
const WEEK = '2026-11-09';
const TODAY = '2026-11-12';

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL  ${name}  — ${String(e.message).split('\n').slice(0, 8).join(' ')}`);
  }
}
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const id = (sql) => Number(psql(sql).split('\n')[0]);

/* The stand-in AI remembers what it was asked. */
const got = { qa: [], place: [], outline: 0 };
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const send = (status, out) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    if (path === '/qa') return got.qa.push(body), send(200, { answer: 'x', refusal: true, sources: [], evidence: [] });
    if (path === '/study/place') return got.place.push(body), send(200, { places: body.items.map(() => []) });
    if (path === '/study/outline') return got.outline++, send(200, { topics: [{ name: 'Khái niệm', chunks: ['k1'] }], llm: { model: 'stand-in', tokensIn: 1, tokensOut: 1, costUsd: 0 } });
    if (path === '/llm/json') return send(200, { data: { narrative: 'Bạn đang tiến bộ.', suggestions: [] }, model: 'stand-in', tokensIn: 0, tokensOut: 0, costUsd: 0 });
    send(path === '/health' ? 200 : 404, {});
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const start = (port, more = {}) =>
  spawn(process.execPath, ['dist/main.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      ...process.env, PORT: String(port), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-medium-0123456789',
      DEMO_TODAY: TODAY, SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '', ...more,
    },
    stdio: 'ignore',
  });
async function health(port, server) {
  for (let i = 0; i <= 100 && server.exitCode === null; i++) {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`).then((x) => x.json(), () => null);
    if (r) return r;
    await new Promise((x) => setTimeout(x, 200));
  }
  throw new Error(`Backend thử không khởi động được ở cổng ${port}.`);
}
const server = start(PORT);
const noDb = start(PORT + 1, { DATABASE_URL: 'postgresql://persoai:x@127.0.0.1:1/none' });

const users = [];
async function student(name) {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const uid = (await call('POST', '/auth/register', { email: `medium-${name}-${STAMP}@example.test`, password: 'matkhau-thu-123', displayName: name, consent: true })).json?.user?.id;
  assert.ok(uid, `không tạo được tài khoản ${name}`);
  users.push(uid);
  const s = { uid, call };
  s.goal = (course) => id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Nắm chương 1', '2026-12-31', 'high') RETURNING id`);
  s.plan = (goal, week) => id(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '${week}', 400) RETURNING id`);
  s.task = (plan, date, o = {}) =>
    id(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, status) VALUES (${plan}, '${date}', '${o.time ?? '19:00'}', ${o.minutes ?? 45}, '${o.title ?? 'Buổi học'}', 'x', 'y', '${o.status ?? 'planned'}') RETURNING id`);
  return s;
}
const OPTIONS = ['Phương án một', 'Phương án hai', 'Phương án ba', 'Phương án bốn'];

try {
  await health(PORT, server);
  const a = await student('an');
  const course = (await a.call('POST', '/courses', { name: 'Lập trình Python' })).json.id;
  const goal = a.goal(course);
  const before = a.plan(goal, LAST_WEEK);
  const plan = a.plan(goal, WEEK);

  await check('B41 mất CSDL: /health báo degraded thay vì ok', async () => {
    assert.equal((await health(PORT + 1, noDb)).status, 'degraded');
    assert.notEqual((await health(PORT, server)).status, 'degraded');
  });

  /* ---------------- B17: bad input is 400, never 500 ---------------- */
  const t1 = a.task(plan, TODAY, { title: 'Buổi chính' });
  const edit = (task, change = {}) => a.call('PUT', `/tasks/${task}`, { title: 'Buổi chính', minutes: 45, date: TODAY, time: '19:00', ...change });
  await check('B17 ngày không có thật, số quá lớn, ký tự NUL: trả 400', async () => {
    const sent = {
      goalDate: await a.call('POST', `/goals?course=${course}`, { output: 'x', deadline: '2026-02-30', priority: 'Cao' }),
      taskDate: await edit(t1, { date: '2026-11-31' }),
      taskTime: await edit(t1, { time: '25:61' }),
      taskMinutes: await edit(t1, { minutes: 1e12 }),
      taskHalf: await edit(t1, { minutes: 10.5 }),
      logMinutes: await a.call('POST', '/logs', { taskId: t1, status: 'Xong', minutes: 12.5 }),
      nul: await a.call('POST', '/logs', { taskId: t1, status: 'Xong', minutes: 10, note: 'a\u0000b' }),
      courses: await a.call('GET', '/goals?course=a&course=b'),
      nullField: await a.call('POST', '/profile', { sourceText: 'x', fields: [null] }),
    };
    assert.deepEqual(Object.entries(sent).filter(([, r]) => r.status !== 400).map(([k, r]) => `${k}:${r.status} ${JSON.stringify(r.json)}`), []);
  });

  /* ---------------- B23, B22: editing a plan ---------------- */
  await check('B23 không dời được nhiệm vụ về ngày đã qua hay ra ngoài tuần', async () => {
    assert.equal((await edit(t1, { date: '2026-11-10' })).status, 400);
    assert.equal((await edit(t1, { date: '2026-11-17' })).status, 400);
  });
  await check('B23 nhiệm vụ của ngày đã qua vẫn sửa được nội dung khi giữ nguyên ngày', async () => {
    const old = a.task(plan, '2026-11-09', { title: 'Buổi thứ hai' });
    const r = await a.call('PUT', `/tasks/${old}`, { title: 'Buổi thứ hai, sửa', minutes: 30, date: '2026-11-09', time: '19:00' });
    assert.ok(r.status < 300, JSON.stringify(r.json));
    psql(`DELETE FROM plan WHERE goal_id = ${goal} AND status = 'draft'`);
  });
  await check('B22 hai nhiệm vụ trùng giờ: bản nháp không xác nhận được', async () => {
    a.task(plan, '2026-11-13', { title: 'Buổi sáu một', time: '20:00' });
    const two = a.task(plan, '2026-11-14', { title: 'Buổi bảy', time: '20:00' });
    const r = await a.call('PUT', `/tasks/${two}`, { title: 'Buổi bảy', minutes: 45, date: '2026-11-13', time: '20:30' });
    assert.ok(r.status < 300, JSON.stringify(r.json));
    const draft = () => id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'draft'`);
    const no = await a.call('POST', `/plan/${draft()}/confirm`);
    assert.ok(no.status >= 400 && no.status < 500, JSON.stringify(no));
    const moved = id(`SELECT id FROM task WHERE plan_id = ${draft()} AND title = 'Buổi bảy'`);
    await a.call('PUT', `/tasks/${moved}`, { title: 'Buổi bảy', minutes: 45, date: '2026-11-13', time: '20:45' });
    const yes = await a.call('POST', `/plan/${draft()}/confirm`);
    assert.ok(yes.status < 300, JSON.stringify(yes.json));
  });
  const active = id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'active' AND week_start = '${WEEK}'`);

  /* ---------------- B27: a missed task still offers another day ---------------- */
  await check('B27 nhiệm vụ đã báo bỏ lỡ mà chưa xếp lại: danh sách tuần cho xếp lại, xếp xong thì thôi', async () => {
    const lost = a.task(active, '2026-11-11', { title: 'Buổi lỡ' });
    assert.ok((await a.call('POST', `/tasks/${lost}/miss`, { reason: 'busy' })).status < 300);
    const shown = async () => (await a.call('GET', `/today?course=${course}`)).json.week.find((t) => t.title === 'Buổi lỡ');
    assert.deepEqual([(await shown()).state, (await shown()).canMakeup], ['skipped', true]);
    const slots = (await a.call('GET', `/tasks/${lost}/makeup-slots`)).json;
    assert.ok(Array.isArray(slots) && slots.length, JSON.stringify(slots));
    assert.ok((await a.call('POST', `/tasks/${lost}/makeup`, { date: slots[0].date })).status < 300);
    assert.ok(!(await shown()).canMakeup);
  });

  /* ---------------- B21, B29: logs ---------------- */
  await check('B29 ô "đã nộp đầu ra" được lưu', async () => {
    const t = a.task(before, '2026-11-06', { title: 'Buổi có đầu ra', minutes: 20 });
    await a.call('POST', '/logs', { taskId: t, status: 'Xong', minutes: 20, submitted: true });
    assert.equal(psql(`SELECT output_submitted FROM study_log WHERE task_id = ${t}`), 't');
  });
  await check('B21 nhật ký ghi muộn được tính vào tuần của nhiệm vụ, và chỉ tuần đó', async () => {
    const t = a.task(before, '2026-11-04', { title: 'Buổi ghi muộn', minutes: 55 });
    await a.call('POST', '/logs', { taskId: t, status: 'Xong', minutes: 55 });
    for (const [week, minutes, count] of [[LAST_WEEK, 75, 2], [WEEK, 0, 0]]) {
      const r = await a.call('POST', `/reports/${week}/generate?course=${course}`);
      assert.ok(r.status < 300, JSON.stringify(r.json));
      const s = JSON.parse(psql(`SELECT r.snapshot FROM report r WHERE r.user_id = '${a.uid}' AND r.period_start = '${week}' ORDER BY r.id DESC LIMIT 1`));
      assert.deepEqual([s.logged, s.logCount, s.daily.reduce((x, d) => x + d.logged, 0)], [minutes, count, minutes], week);
    }
  });

  /* ---------------- B16, B24: the student's own questions ---------------- */
  const upload = (...stems) => a.call('POST', '/study/bank', { course, filename: 'bank.json', content: JSON.stringify(stems.map((stem) => ({ stem, options: OPTIONS, key: 0 }))) });
  const practice = async () => (await a.call('POST', '/study/bank/practice', { course, count: 20 })).json.items?.map((i) => Number(i.id)) ?? [];
  const finish = (...answers) => a.call('POST', '/study/finish', { course, answers: answers.map(([itemId, choice]) => ({ itemId, choice })) });
  await upload('Câu một hỏi gì?', 'Câu hai hỏi gì?', 'Câu ba hỏi gì?', 'Câu bốn hỏi gì?');
  const [q1, q2, q3, q4] = psql(`SELECT id FROM quiz_item WHERE user_id = '${a.uid}' ORDER BY id`).split('\n').map(Number);
  await check('B16 câu đã làm hôm nay không được giao lại; nộp lẫn câu cũ vẫn lưu câu mới', async () => {
    assert.equal((await practice()).length, 4);
    await a.call('POST', '/quiz/check', { itemId: q1, choice: 0 });
    assert.ok((await finish([q1, 0])).status < 300);
    assert.ok(!(await practice()).includes(q1));
    await a.call('POST', '/quiz/check', { itemId: q2, choice: 0 });
    const r = await finish([q1, 0], [q2, 0]);
    assert.ok(r.status < 300, JSON.stringify(r.json));
    assert.deepEqual([(await finish([q1, 0], [q2, 0])).json.correct, id(`SELECT COUNT(*) FROM quiz_attempt WHERE item_id IN (${q1}, ${q2})`)], [2, 2]);
  });
  await check('B24 báo lỗi câu của chính mình: không được hỏi lại, sửa câu thì hỏi lại', async () => {
    assert.ok((await a.call('POST', '/study/flag', { itemId: q3 })).status < 300);
    assert.ok(!(await practice()).includes(q3));
    await a.call('PATCH', `/study/bank/${q3}`, { stem: 'Câu ba đã sửa hỏi gì?', options: OPTIONS, key: 1 });
    assert.ok((await practice()).includes(q3));
  });
  const shared = id(`SELECT id FROM quiz_item WHERE course_id = 'csdl' AND user_id IS NULL AND content_ref IS NOT NULL ORDER BY id LIMIT 1`);
  await check('B24 báo lỗi câu có sẵn của môn: chỉ ẩn với người báo; câu riêng của người khác thì 404', async () => {
    assert.ok((await a.call('POST', '/study/flag', { itemId: shared })).status < 300);
    assert.equal(psql(`SELECT status FROM quiz_item WHERE id = ${shared}`), 'active');
    const b = await student('binh');
    assert.equal((await b.call('POST', '/study/flag', { itemId: q4 })).status, 404);
  });

  /* ---------------- B37, B38: the quiz of a prepared lesson ---------------- */
  const c = await student('chi');
  const csdlPlan = c.plan(c.goal('csdl'), WEEK);
  const first = c.task(csdlPlan, TODAY, { title: 'Học chuẩn hoá 3NF' });
  const second = c.task(csdlPlan, TODAY, { title: 'Ôn chuẩn hoá 3NF', time: '21:00' });
  const session = async (task) => (await c.call('GET', `/quiz/session?task=${task}`)).json.items?.map((i) => Number(i.id)) ?? [];
  await check('B37 câu đã làm đúng ở buổi khác không lặp lại khi còn câu mới', async () => {
    const one = (await session(first)).slice(0, 5);
    assert.ok(one.length, 'không có câu hỏi');
    const sid = id(`INSERT INTO quiz_session (user_id, task_id, kind, planned_items, started_at) VALUES ('${c.uid}', ${first}, 'end_of_session', 5, now() - interval '1 day') RETURNING id`);
    psql(one.map((q) => `INSERT INTO quiz_attempt (session_id, item_id, choice, correct, created_at) VALUES (${sid}, ${q}, 0, true, now() - interval '1 day');`).join('\n'));
    const two = await session(second);
    assert.ok(two.length, 'không có câu hỏi');
    assert.deepEqual(two.filter((q) => one.includes(q)), []);
  });
  await check('B38 tài khoản tiếng Anh vẫn nhận câu có sẵn của môn', async () => {
    psql(`UPDATE app_user SET lang = 'en' WHERE id = '${c.uid}'`);
    assert.ok((await session(second)).length > 0);
    psql(`UPDATE app_user SET lang = 'vi' WHERE id = '${c.uid}'`);
  });

  /* ---------------- B19: SQL graded on a second data set ---------------- */
  const ex = (ref) => id(`SELECT id FROM exercise WHERE code = '${ref}'`);
  const submit = async (ref, sql) => (await c.call('POST', '/practice/submit', { exerciseId: ex(ref), sql })).json;
  await check('B19 đáp án đúng vẫn đạt', async () => {
    assert.equal((await submit('ch4-e26', 'SELECT MaSV, MaMH, Diem FROM Diem WHERE Diem > (SELECT AVG(Diem) FROM Diem)')).kind, 'pass');
  });
  await check('B19 dùng >= thay vì >, hoặc ghi sẵn kết quả: không đạt và nói rõ vì sao', async () => {
    const ge = await submit('ch4-e26', 'SELECT MaSV, MaMH, Diem FROM Diem WHERE Diem >= (SELECT AVG(Diem) FROM Diem)');
    assert.equal(ge.kind, 'fail');
    assert.match(ge.diff, /bộ dữ liệu khác/);
    const shown = (await c.call('POST', '/practice/run', { exerciseId: ex('ch4-e26'), sql: 'SELECT MaSV, MaMH, Diem FROM Diem WHERE Diem > (SELECT AVG(Diem) FROM Diem)' })).json;
    const rows = shown.rows.map((r) => `(${r.map((v) => (Number.isNaN(Number(v)) ? `'${v}'` : v)).join(',')})`);
    assert.equal((await submit('ch4-e26', `SELECT * FROM (VALUES ${rows.join(',')}) AS t(MaSV, MaMH, Diem)`)).kind, 'fail');
  });
  await check('B19 đề yêu cầu NOT EXISTS: viết cách khác thì chưa đạt', async () => {
    const other = await submit('ch4-e34', 'SELECT MaMH, TenMH FROM MonHoc WHERE MaMH NOT IN (SELECT MaMH FROM Diem)');
    assert.equal(other.kind, 'fail');
    assert.match(other.diff, /NOT EXISTS/);
    assert.equal((await submit('ch4-e34', 'SELECT MaMH, TenMH FROM MonHoc M WHERE NOT EXISTS (SELECT 1 FROM Diem D WHERE D.MaMH = M.MaMH)')).kind, 'pass');
  });

  /* ---------------- B35, B40: what the AI service is asked ---------------- */
  await check('B35 cách học và ngôn ngữ giải thích trong hồ sơ được gửi cho chat', async () => {
    psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${a.uid}', 1, '{"learning_style":"Thích học qua ví dụ","explain_language":"Tiếng Anh"}', '{}', now())`);
    await a.call('POST', '/qa/ask', { question: 'Hàm là gì?', course });
    const sent = got.qa.at(-1);
    assert.deepEqual([sent?.learning_style, sent?.explain_language], ['examples', 'en']);
  });
  await check('B40 không tìm thấy chủ đề thì không tìm lại mỗi lần mở', async () => {
    psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${a.uid}', '${course}', 'bai1.pdf', 'course', 'indexed')`);
    const task = a.task(active, '2026-11-15', { title: 'Buổi chủ nhật' });
    const open = async () => {
      const n = got.place.length;
      await a.call('GET', `/quiz/session?task=${task}`);
      await new Promise((r) => setTimeout(r, 400));
      return got.place.length - n;
    };
    assert.deepEqual([(await open()) > 0, await open()], [true, 0]);
  });

  await check('B20 xoá môn có bài SQL đến hạn ôn: không để sót lịch ôn', async () => {
    psql(`INSERT INTO exercise_review (user_id, exercise_id, due_on) VALUES ('${c.uid}', ${ex('ch4-e26')}, '${TODAY}') ON CONFLICT DO NOTHING`);
    const r = await c.call('DELETE', '/courses/csdl');
    assert.ok(r.status < 300, JSON.stringify(r.json));
    assert.equal(id(`SELECT COUNT(*) FROM exercise_review WHERE user_id = '${c.uid}'`), 0);
  });
} catch (e) {
  fail++;
  console.log(`FAIL  dừng giữa chừng — ${e.stack}`);
} finally {
  for (const s of [server, noDb]) s.kill();
  ai.close();
  if (users.length) psql(users.map((u) => `DELETE FROM app_user WHERE id = '${u}';`).join('\n'));
}
console.log(`\nTổng: ${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
