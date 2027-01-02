// The remaining Low findings of the two audits (B50, B55, B57, B58, B61, B62, B64, B67, B69, B72, B73, B109, B111, B112, B113, B117, B118, B122, B123, B127, B128, B129), backend side.
// Starts its own backend (port 4126) with a stand-in AI service, so nothing is spent. Creates its own accounts and deletes only those.
// Run: npm run build && node scripts/low-rest-tests.mjs   (PostgreSQL in Docker `persoai-postgres`, course content loaded; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { grade, describeDiff } = require('../dist/practice/grader.js');

const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.LOW_REST_TEST_PORT) || 4126;
const API = `http://127.0.0.1:${PORT}`;
const STAMP = Date.now();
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

/* The stand-in AI: each test puts its answer in `reply` and reads what the backend sent in `sent`. */
const reply = {};
const sent = {};
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    sent[path] = raw ? JSON.parse(raw) : null;
    const out = reply[path] ? await reply[path](sent[path]) : path === '/health' ? {} : null;
    res.writeHead(out ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(out ?? {}));
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-low-rest-0123456789',
    DEMO_TODAY: TODAY, SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '',
  },
  stdio: 'ignore',
});
async function ready() {
  for (let i = 0; i <= 100 && server.exitCode === null; i++) {
    if (await fetch(`${API}/api/health`).then((x) => x.ok, () => false)) return;
    await new Promise((x) => setTimeout(x, 200));
  }
  throw new Error(`Backend thử không khởi động được ở cổng ${PORT}.`);
}

const users = [];
async function student(name, role = 'student') {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const uid = (await call('POST', '/auth/register', { email: `rest-${name}-${STAMP}@example.test`, password: 'matkhau-thu-123', displayName: name, consent: true, role })).json?.user?.id;
  assert.ok(uid, `không tạo được tài khoản ${name}`);
  users.push(uid);
  const s = { uid, call };
  s.course = async (title) => (await call('POST', '/courses', { name: title })).json.id;
  s.goal = (course, deadline = '2026-12-31') => id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Nắm chương 1', '${deadline}', 'high') RETURNING id`);
  s.plan = (goal, week = WEEK, o = {}) => id(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, ${o.version ?? 1}, '${o.status ?? 'active'}', '${week}', 400) RETURNING id`);
  s.task = (plan, date, o = {}) =>
    id(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, status, copied_from) VALUES (${plan}, '${date}', '19:00', ${o.minutes ?? 45}, '${o.title ?? 'Buổi học'}', '${o.output ?? 'x'}', 'y', '${o.status ?? 'planned'}', ${o.from ?? 'NULL'}) RETURNING id`);
  s.doc = (course, file, o = {}) =>
    id(`INSERT INTO document (owner_id, course_id, name, kind, status, created_at) VALUES ('${uid}', '${course}', '${file}', 'course', '${o.status ?? 'indexed'}', now() - interval '${o.age ?? '0 minutes'}') RETURNING id`);
  s.items = (course, n, doc = null) =>
    psql(`INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, source) SELECT '${uid}', '${course}', 'provided', 'Câu thử ${doc?.name ?? ''} số ' || i, '["Một","Hai","Ba","Bốn"]', 0,
      ${doc ? `'${JSON.stringify({ documentId: doc.id, doc: doc.name, pages: 'tr.1', quote: 'x' })}'` : 'NULL'} FROM generate_series(1, ${n}) i RETURNING id`).split('\n').map(Number);
  return s;
}
const answers = (ids, choice = 0) => ids.map((itemId) => ({ itemId, choice }));

try {
  await ready();
  const a = await student('an');
  const mentor = await student('mentor', 'mentor');
  const people = await Promise.all(Array.from({ length: 12 }, (_, i) => student(`sql${i}`))); // before the sign-up limit is tried below
  const course = await a.course('Lập trình Python');
  const other = await a.course('Mạng máy tính');

  /* ---------------- Plan ---------------- */
  const plan = a.plan(a.goal(course));
  const done = a.task(plan, TODAY, { title: 'Đã xong', status: 'done' });
  const edit = (taskId, o) => a.call('PUT', `/tasks/${taskId}`, { title: 'Buổi học', minutes: 45, date: TODAY, time: '19:00', ...o });

  await check('B109 Hôm nay mở môn còn việc, không mở môn đã xong', async () => {
    const p2 = a.plan(a.goal(other));
    const open = a.task(p2, TODAY, { title: 'Còn việc' });
    const t = (await a.call('GET', '/today')).json;
    assert.deepEqual([t.courseId, t.task?.id], [other, String(open)]);
    assert.equal((await a.call('GET', `/today?course=${course}`)).json.task?.id, String(done));
  });
  await check('B50 tiêu đề quá dài, 0 phút, quá 1 ngày, ngoài tuần: từ chối', async () => {
    const t = a.task(plan, '2026-11-13');
    const day = { date: '2026-11-13' };
    for (const bad of [{ title: 'x'.repeat(201) }, { minutes: 0 }, { minutes: 1441 }, { date: '2026-11-20' }]) assert.equal((await edit(t, { ...day, ...bad })).status, 400, JSON.stringify(bad).slice(0, 40));
    assert.equal((await edit(t, { ...day, title: 'x'.repeat(200) })).status, 200);
    assert.equal((await a.call('POST', `/goals?course=${course}`, { output: 'x'.repeat(100_000), deadline: '2026-12-30', priority: 'Cao' })).status, 400);
  });
  await check('B55 có việc vào ngày nghỉ của hồ sơ: cảnh báo, không chặn', async () => {
    const r = await student('nghi');
    assert.equal((await r.call('POST', '/profile', { fields: [{ key: 'weekly_budget_min', value: '400' }, { key: 'rest_days', value: 'Chủ nhật' }] })).status, 201);
    const t = r.task(r.plan(r.goal(await r.course('Toán rời rạc'))), '2026-11-13');
    assert.equal((await r.call('PUT', `/tasks/${t}`, { title: 'Buổi học', minutes: 45, date: '2026-11-15', time: '19:00' })).status, 200);
    const c = (await r.call('GET', '/courses')).json[0].id;
    const cur = (await r.call('GET', `/plan/current?course=${c}`)).json;
    assert.equal(cur.days[6].restDay, true);
    const rule = (await r.call('POST', '/plan/validate', { days: cur.days, budget: 400 })).json.checks.find((x) => x.id === 'rest');
    assert.deepEqual([rule?.ok, rule?.blocking], [false, false]);
  });

  /* ---------------- Accounts ---------------- */
  await check('B58 mentor không gọi được API học tập, vẫn dùng được phần của mentor', async () => {
    for (const p of ['/today', '/courses', '/study/overview?course=csdl', '/practice/exercises']) assert.equal((await mentor.call('GET', p)).status, 403, p);
    for (const p of ['/mentor/students', '/auth/me', '/chat/threads', '/notifications']) assert.equal((await mentor.call('GET', p)).status, 200, p);
    assert.equal((await mentor.call('POST', '/qa/ask', { question: 'x' })).status, 403);
  });
  const post = async (path, body) => {
    const res = await fetch(`${API}/api/auth/${path}`, { method: 'POST', headers: { Connection: 'close', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return [res.status, (await res.json()).message];
  };
  const account = { email: `rest-x-${STAMP}@example.test`, password: 'matkhau-thu-123', consent: true };
  await check('B61 đăng nhập để trống: báo nhập email và mật khẩu', async () => assert.deepEqual(await post('login', { email: '', password: '' }), [400, 'Hãy nhập email và mật khẩu.']));
  await check('B62 tên hiển thị chỉ có dấu cách: từ chối', async () => assert.deepEqual(await post('register', { ...account, displayName: '   ' }), [400, 'Hãy nhập tên hiển thị.']));
  await check('B73 tên chứa liên kết: từ chối', async () => assert.equal((await post('register', { ...account, displayName: 'Nhận quà tại evil.com' }))[0], 400));
  await check('B73 dò email: đăng ký lần thứ 11 với email đã có thì dừng', async () => {
    const email = `rest-an-${STAMP}@example.test`;
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await post('register', { ...account, email, displayName: 'An' }))[0]);
    assert.deepEqual(codes, [...Array(10).fill(409), 429]);
  });
  await check('B128 huỷ lời mời thì thông báo của học viên cũng mất; B73 tối đa 3 lời mời mỗi ngày', async () => {
    const email = `rest-an-${STAMP}@example.test`;
    const notes = () => Number(psql(`SELECT COUNT(*) FROM notification WHERE user_id = '${a.uid}' AND kind = 'mentor_request'`));
    for (let i = 0; i < 3; i++) {
      assert.equal((await mentor.call('POST', '/mentor/links', { email })).status, 201);
      assert.equal(notes(), 1);
      await mentor.call('DELETE', `/mentor/links/${id(`SELECT id FROM mentor_link WHERE mentor_id = '${mentor.uid}' AND student_id = '${a.uid}' ORDER BY id DESC LIMIT 1`)}`);
      assert.equal(notes(), 0);
    }
    assert.equal((await mentor.call('POST', '/mentor/links', { email })).status, 429);
  });
  await check('B73 mentor dò email không có học viên: lần thứ 11 thì dừng', async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await mentor.call('POST', '/mentor/links', { email: `khong-co-${i}-${STAMP}@example.test` })).status);
    assert.deepEqual(codes, [...Array(10).fill(404), 429]);
  });
  await check('B127 lưu hồ sơ hai lần cùng lúc chỉ tạo một phiên bản; sửa khác thì tạo bản mới', async () => {
    const save = (v) => a.call('POST', '/profile', { fields: [{ key: 'weekly_budget_min', value: v }] });
    const n = () => Number(psql(`SELECT COUNT(*) FROM profile_version WHERE user_id = '${a.uid}'`));
    await Promise.all([save('300'), save('300')]);
    assert.equal(n(), 1);
    await save('360');
    assert.equal(n(), 2);
  });
  await check('B64 "6 tiếng" ở ô tính bằng phút: chỉ ra số cần ghi', async () => {
    const r = JSON.stringify((await a.call('POST', '/profile/check', { fields: [{ key: 'weekly_budget_min', value: '6 tiếng' }] })).json);
    assert.match(r, /360/);
  });
  await check('B129 chuỗi học gửi kèm ngày của máy chủ', async () => assert.equal((await a.call('GET', '/streak')).json.today, TODAY));

  /* ---------------- SQL practice ---------------- */
  const exercise = Number(psql(`SELECT id FROM exercise ORDER BY id LIMIT 1`));
  await check('B57 gợi ý mức 3 không lộ mã việc nội bộ', async () => assert.doesNotMatch((await a.call('POST', '/practice/hint', { exerciseId: exercise, level: 3 })).json.text, /N8/));
  await check('B69 đổi thứ tự cột: nói đúng lỗi', async () => {
    const answer = { columns: ['ma', 'ten'], rows: [[1, 'An'], [2, 'Bình']] };
    const swapped = grade({ columns: ['ten', 'ma'], rows: [['An', 1], ['Bình', 2]] }, answer, false);
    assert.equal(swapped.passed, false);
    assert.match(describeDiff(swapped.diff, 2, 2), /các cột chưa đúng thứ tự/);
    assert.equal(grade({ columns: ['ten', 'ma'], rows: [['An', 2], ['Bình', 1]] }, answer, false).diff.columnsSwapped ?? false, false);
  });
  await check('B122 thông báo lỗi SQL rất dài được cắt khi lưu', async () => {
    const r = await a.call('POST', '/practice/submit', { exerciseId: exercise, sql: `SELECT CAST(string_agg('${'x'.repeat(100)}', '') AS INT) FROM SinhVien a CROSS JOIN SinhVien b` });
    const stored = Number(psql(`SELECT COALESCE(MAX(length(diff->>'error')), 0) FROM exercise_attempt WHERE user_id = '${a.uid}'`));
    assert.ok(stored > 100 && stored < 600 && r.json.message.length < 600, `lưu ${stored} ký tự, trả về ${r.json.message?.length}`);
  });
  await check('B72 12 người chạy SQL chậm cùng lúc: không ai bị lỗi 500', async () => {
    const slow = `SELECT COUNT(*) FROM SinhVien a ${Array.from({ length: 11 }, (_, i) => `CROSS JOIN SinhVien b${i}`).join(' ')}`;
    const replies = await Promise.all(people.map((p) => p.call('POST', '/practice/run', { exerciseId: exercise, sql: slow })));
    const codes = replies.map((r) => r.status);
    assert.ok(replies.some((r) => r.json.timeout), `không có câu nào chạy quá giờ: ${JSON.stringify(replies[0].json).slice(0, 200)}`);
    assert.ok(codes.every((c) => c < 500 || c === 503), codes.join(' '));
  });

  /* ---------------- Questions and chat ---------------- */
  await check('B111 AI trả thiếu "lines": báo AI chưa đọc được, không lỗi 500', async () => {
    reply['/study/text'] = () => ({ warnings: [] });
    const r = await a.call('POST', '/study/bank', { course, filename: 'cau-hoi.pdf', contentB64: Buffer.from('x').toString('base64') });
    assert.deepEqual([r.status, r.json.message], [502, 'AI chưa đọc được file này. Bạn thử lại nhé.']);
  });
  await check('B118 không có câu đúng kỹ năng đã chọn: trả câu kỹ năng khác và báo rõ', async () => {
    const doc = a.doc(course, 'bai-giang.pdf');
    const topic = id(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ('${course}', '${a.uid}', 'Vòng lặp', 'generated') RETURNING id`);
    psql(`INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) VALUES ('${a.uid}', ${topic}, ${doc}, '{c1}')`);
    let skill = 'remember';
    reply['/study/quiz'] = () => ({ items: [{ topic: 'Vòng lặp', stem: `Câu ${skill}?`, options: ['a', 'b', 'c', 'd'], key: 0, hint: '', whyCorrect: 'x', whyWrong: ['', 'x', 'x', 'x'], skill, source: { doc: 'bai-giang.pdf', pages: 'tr.1', page: 1, quote: 'x' } }], dropped: {}, model: 'x', tokensIn: 0, tokensOut: 0, costUsd: 0 });
    const ask = async () => (await a.call('POST', '/study/quiz', { course, count: 1, documentIds: [doc], skill: 'apply' })).json;
    assert.equal((await ask()).otherSkill, true);
    skill = 'apply';
    assert.equal((await ask()).otherSkill, false);
  });
  await check('B67 tìm bằng chứng: gửi kèm đoạn tài liệu câu hỏi đã được xếp vào', async () => {
    const [item] = a.items(course, 1);
    psql(`UPDATE quiz_item SET place = '{"chunk":"doan-7"}' WHERE id = ${item}; INSERT INTO quiz_check (user_id, item_id, day, choice) VALUES ('${a.uid}', ${item}, '${TODAY}', 0)`);
    reply['/study/evidence'] = () => ({ verdict: 'none', model: 'x', tokensIn: 0, tokensOut: 0, costUsd: 0 });
    await a.call('POST', '/study/evidence', { itemId: item });
    assert.equal(sent['/study/evidence']?.chunk, 'doan-7');
  });
  await check('B123 độ trễ chat tính cả hai lượt tìm', async () => {
    reply['/qa'] = async () => (await new Promise((r) => setTimeout(r, 400)), { answer: 'x', refusal: true, sources: [], rankingBefore: [], rankingAfter: [], config: 'x', latencyMs: 5 });
    assert.ok((await a.call('POST', '/qa/ask', { question: 'Vòng lặp là gì?', course })).json.latencyMs >= 400);
  });

  /* ---------------- Ready-made content ---------------- */
  const loaded = Number(psql(`SELECT COUNT(*) FROM quiz_item WHERE content_ref IS NOT NULL`)) > 0;
  if (loaded) {
    await check('B112 câu hỏi mẫu có kỹ năng và vị trí trong slide, câu trùng không còn được hỏi', async () => {
      assert.equal(psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id IS NULL AND content_ref IS NULL AND status = 'active' AND (skill IS NULL OR place IS NULL)`), '0');
      assert.equal(psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id IS NULL AND content_ref IS NULL AND status = 'active' AND stem LIKE '%ngay sau WHERE?'`), '0');
    });
    await check('B113 câu chỉ hỏi một sự kiện trong slide có nhãn "nhớ"', async () => assert.equal(psql(`SELECT string_agg(DISTINCT skill, ',') FROM quiz_item WHERE content_ref IN ('ch1-s1-q07', 'ch2-s2-q08', 'ch4-s2-q16', 'ch5-s2-q21')`), 'remember'));
  } else console.log('SKIP  B112, B113: chưa nạp nội dung môn CSDL');
} finally {
  if (users.length) {
    const list = users.map((u) => `'${u}'`).join(',');
    psql(`DELETE FROM report WHERE user_id IN (${list}); DELETE FROM goal WHERE user_id IN (${list}); DELETE FROM retest_item WHERE user_id IN (${list}); DELETE FROM review_card WHERE user_id IN (${list});
          DELETE FROM quiz_session WHERE user_id IN (${list}); DELETE FROM quiz_item WHERE user_id IN (${list}); DELETE FROM topic WHERE owner_id IN (${list}); DELETE FROM document WHERE owner_id IN (${list});
          DELETE FROM course WHERE owner_id IN (${list}); DELETE FROM app_user WHERE id IN (${list});`);
  }
  server.kill();
  ai.close();
}
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
