// The Low findings of the two audits about wrong or lost data (B47–B54, B56, B66, B70, B71, B110, B114, B119, B120, B125), backend side.
// Starts its own backend (port 4125) with a stand-in AI service, so nothing is spent. Creates its own accounts and deletes only those.
// Run: npm run build && node scripts/low-data-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parseBankLines } = require('../dist/study/question-bank.js');
const { quizGoal } = require('../dist/quiz/goal.js');

const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.LOW_TEST_PORT) || 4125;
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

/* The stand-in AI answers what the test puts here. */
const reply = { ingest: { doc: 'x', chunks: 3, warnings: [] }, json: () => ({}) };
const removed = [];
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (status, out) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(typeof out === 'string' ? out : JSON.stringify(out));
    if (path === '/ingest' && req.method === 'DELETE') return removed.push(new URL(req.url, 'http://x').searchParams.get('doc')), send(200, { removed: 1 });
    if (path === '/ingest') return send(200, reply.ingest);
    if (path === '/llm/json') {
      const out = reply.json(JSON.parse(raw));
      return send(200, typeof out === 'string' ? out : { data: out, model: 'stand-in', tokensIn: 0, tokensOut: 0, costUsd: 0 });
    }
    if (path === '/study/place') return send(200, { places: JSON.parse(raw).items.map(() => []) });
    send(path === '/health' ? 200 : 404, {});
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-low-data-0123456789',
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
async function student(name) {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const uid = (await call('POST', '/auth/register', { email: `low-${name}-${STAMP}@example.test`, password: 'matkhau-thu-123', displayName: name, consent: true })).json?.user?.id;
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
  const course = await a.course('Lập trình Python');
  const other = await a.course('Mạng máy tính');
  const plan = a.plan(a.goal(course));

  /* ---------------- Quiz results ---------------- */
  const finish = (taskId, list) => a.call('POST', '/quiz/finish', { taskId, kind: 'end_of_session', answers: list });
  const attempts = (task) => Number(psql(`SELECT COUNT(*) FROM quiz_attempt x JOIN quiz_session s ON s.id = x.session_id WHERE s.task_id = ${task}`));
  const perfect = async () => (await a.call('GET', '/achievements')).json.totals.perfectQuizzes;
  await check('B47 câu của môn khác không được nộp cho nhiệm vụ', async () => {
    const t = a.task(plan, TODAY);
    assert.equal((await finish(t, answers(a.items(other, 2)))).status, 400);
    assert.equal(attempts(t), 0);
  });
  await check('B47 nộp lại câu đã làm của cùng nhiệm vụ không tính thêm', async () => {
    const t = a.task(plan, TODAY);
    const ids = a.items(course, 6);
    assert.ok((await finish(t, answers(ids.slice(0, 5)))).status < 300);
    const r = await finish(t, answers(ids, 1)); // five repeated (now wrong), one new
    assert.ok(r.status < 300);
    assert.equal(attempts(t), 6);
    assert.equal(r.json.results.filter((x) => x.correct).length, 5);
  });
  await check('B47 bài 1 câu đúng không phải "bài đúng hết"; bài 5 câu thì phải', async () => {
    const n = await perfect();
    await finish(a.task(plan, TODAY), answers(a.items(course, 1)));
    assert.equal(await perfect(), n);
    await finish(a.task(plan, TODAY), answers(a.items(course, 5)));
    assert.equal(await perfect(), n + 1);
  });

  /* ---------------- B48: the day in Vietnam ---------------- */
  await check('B48 ngày của hồ sơ và phiên bản kế hoạch lấy theo giờ Việt Nam', async () => {
    const v = await student('gio');
    const c = await v.course('Giải tích');
    const p = v.plan(v.goal(c));
    psql(`UPDATE plan SET created_at = '2026-11-09T20:30:00Z' WHERE id = ${p};
          INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${v.uid}', 1, '{}', '{}', '2026-11-09T20:30:00Z')`);
    assert.equal((await v.call('GET', `/plan/current?course=${c}`)).json.versions[0].date, '10/11');
    const prof = (await v.call('GET', '/profile')).json;
    assert.deepEqual([prof.confirmedAt, prof.history[0].date], ['10/11/2026', '10/11/2026']);
  });

  /* ---------------- B49: finished tasks ---------------- */
  await check('B49 đổi tên nhiệm vụ đã xong ở phiên bản mới không tăng số nhiệm vụ xong', async () => {
    const s = await student('dem');
    const g = s.goal(await s.course('Vật lý'));
    const v1 = s.task(s.plan(g, WEEK, { status: 'superseded' }), '2026-11-10', { status: 'done', title: 'Tên cũ' });
    const v2 = s.task(s.plan(g, WEEK, { version: 2, status: 'discarded' }), '2026-11-10', { status: 'done', title: 'Tên cũ', from: v1 });
    const p3 = s.plan(g, WEEK, { version: 3 });
    s.task(p3, '2026-11-10', { status: 'done', title: 'Tên mới', from: v2 });
    s.task(p3, '2026-11-11', { status: 'done', title: 'Buổi khác' });
    assert.equal((await s.call('GET', '/achievements')).json.totals.tasksDone, 2);
  });

  /* ---------------- B51: a goal past its deadline ---------------- */
  await check('B51 mục tiêu quá hạn hiện đúng trạng thái và nhường chỗ cho mục tiêu mới', async () => {
    const s = await student('han');
    const c = await s.course('Kinh tế');
    const old = s.goal(c, '2026-11-11');
    s.task(s.plan(old), '2026-11-10', { title: 'Nhiệm vụ cũ' });
    const list = async () => (await s.call('GET', `/goals?course=${c}`)).json.map((g) => g.status);
    assert.deepEqual(await list(), ['Đã quá hạn']);
    const add = () => s.call('POST', `/goals?course=${c}`, { output: 'Thi cuối kỳ', deadline: '2026-12-20', priority: 'Cao' });
    assert.ok((await add()).status < 300);
    assert.deepEqual(await list(), ['Đang theo đuổi', 'Đã kết thúc']);
    assert.equal((await add()).status, 400, 'mục tiêu còn hạn vẫn giữ chỗ');
    // The new goal's plan is the one on screen, and the old one is still there.
    const fresh = id(`SELECT id FROM goal WHERE user_id = '${s.uid}' AND status = 'active'`);
    s.task(s.plan(fresh), TODAY, { title: 'Nhiệm vụ mới' });
    const today = (await s.call('GET', `/today?course=${c}`)).json;
    assert.equal(today.task.title, 'Nhiệm vụ mới');
    assert.equal(today.courses.length, 1);
    assert.equal(Number(psql(`SELECT COUNT(*) FROM plan WHERE goal_id = ${old}`)), 1);
    assert.equal((await s.call('PUT', `/goals/${old}`, { output: 'Mở lại', deadline: '2026-12-20', priority: 'Cao' })).status, 400);
  });
  await check('B51 dời hạn một mục tiêu quá hạn thì theo đuổi tiếp', async () => {
    const s = await student('doi');
    const c = await s.course('Kinh tế');
    const g = s.goal(c, '2026-11-11');
    const r = await s.call('PUT', `/goals/${g}`, { output: 'Thi lại', deadline: '2026-12-20', priority: 'Cao' });
    assert.equal(r.json[0].status, 'Đang theo đuổi');
  });

  /* ---------------- B52: SQL without a task ---------------- */
  await check('B52 bài SQL làm khi chưa có nhiệm vụ vẫn được lưu', async () => {
    const s = await student('sql');
    const ex = (await s.call('GET', '/practice/exercises')).json.exercises[0];
    const r = await s.call('POST', '/practice/submit', { exerciseId: ex.id, sql: 'SELECT 1' });
    assert.ok(r.status < 300, `submit trả ${r.status}`);
    const after = (await s.call('GET', '/practice/exercises?redo=1')).json.exercises.find((e) => e.id === ex.id);
    assert.equal(after.attempts, 1);
    assert.equal(psql(`SELECT COUNT(*), COUNT(task_id) FROM exercise_attempt WHERE user_id = '${s.uid}'`), '1|0');
  });

  /* ---------------- B53: a copy of everything ---------------- */
  await check('B53 bản tải dữ liệu có lịch ôn và hàng đợi làm lại', async () => {
    const [q] = a.items(course, 1);
    await finish(a.task(plan, TODAY), answers([q], 1));
    const out = (await a.call('GET', '/account/export')).json;
    assert.ok(out.questionsToReview?.length > 0, 'thiếu lịch ôn câu hỏi');
    assert.ok(out.redoQueue?.length > 0, 'thiếu hàng đợi làm lại');
    assert.ok(Array.isArray(out.sqlToReview) && Array.isArray(out.reportedQuestions));
    psql(`DELETE FROM retest_item WHERE user_id = '${a.uid}'`);
  });

  /* ---------------- B54, B125: the study log ---------------- */
  await check('B54 học bù một nhiệm vụ đã báo lỡ thì bỏ lý do lỡ', async () => {
    const t = a.task(plan, TODAY, { status: 'skipped' });
    psql(`UPDATE task SET miss_reason = 'sick', miss_note = 'sốt' WHERE id = ${t}`);
    assert.ok((await a.call('POST', '/logs', { taskId: t, status: 'Xong', minutes: 30 })).status < 300);
    assert.equal(psql(`SELECT status, miss_reason IS NULL, miss_note IS NULL FROM task WHERE id = ${t}`), 'done|t|t');
  });
  await check('B125 nhật ký để trống số phút bị từ chối, không lưu thành 0', async () => {
    const t = a.task(plan, TODAY);
    for (const minutes of ['', null, undefined, '  ']) assert.equal((await a.call('POST', '/logs', { taskId: t, status: 'Xong', minutes })).status, 400, `minutes = ${JSON.stringify(minutes)}`);
    assert.equal(psql(`SELECT COUNT(*) FROM study_log WHERE task_id = ${t}`), '0');
    assert.ok((await a.call('POST', '/logs', { taskId: t, status: 'Bỏ qua', minutes: null })).status < 300, 'bỏ qua thì không cần số phút');
  });

  /* ---------------- B56, B120: the weekly report ---------------- */
  await check('B56 không tạo báo cáo cho tuần chưa tới', async () => {
    assert.equal((await a.call('POST', `/reports/2026-11-16/generate?course=${course}`)).status, 400);
    assert.equal(psql(`SELECT COUNT(*) FROM report WHERE user_id = '${a.uid}' AND period_start = '2026-11-16'`), '0');
  });
  await check('B120 gợi ý tách nhiệm vụ làm hai buổi không được đưa ra (phần 2 sẽ mất)', async () => {
    const s = await student('tach');
    const c = await s.course('Hoá học');
    const p = s.plan(s.goal(c));
    const t = s.task(p, TODAY, { title: 'Ôn phản ứng', minutes: 90 });
    const u = s.task(p, '2026-11-13', { title: 'Đọc chương 2', minutes: 60 });
    await s.call('POST', '/logs', { taskId: s.task(p, TODAY), status: 'Xong', minutes: 30 });
    reply.json = () => ({
      narrative: 'Bạn đã học một buổi.',
      suggestions: [
        { title: 'Tách nhiệm vụ thành hai buổi', reason: 'Nhiệm vụ dài', evidence: ['minutes'], taskId: t, title_new: 'Ôn phản ứng (phần 1)', minutes_new: 45, date_new: null },
        { title: 'Giảm thời gian đọc', reason: 'Tuần này còn ít giờ', evidence: ['minutes'], taskId: u, title_new: null, minutes_new: 45, date_new: null },
      ],
    });
    const r = await s.call('POST', `/reports/${WEEK}/generate?course=${c}`);
    assert.deepEqual(r.json?.suggestions?.map((x) => x.title), ['Giảm thời gian đọc'], JSON.stringify(r.json).slice(0, 300));
  });

  /* ---------------- B66: figures of the survey ---------------- */
  const extract = async (out) => {
    reply.json = () => out;
    const r = await a.call('POST', '/profile/extract', { text: 'Mình học mỗi ngày 90 phút trừ cuối tuần. Mỗi buổi 45 phút. À không, mỗi buổi 60 phút.' });
    return { ...r, budget: r.json?.fields?.find((f) => f.key === 'weekly_budget_min')?.value };
  };
  const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6'];
  await check('B66 "90 phút mỗi ngày trừ cuối tuần" là 450 phút/tuần, do code nhân', async () => {
    assert.equal((await extract({ fields: { weekly_budget_min: null }, daily: { minutes: 90, days: DAYS } })).budget, '450');
  });
  await check('B66 số liệu mâu thuẫn được báo cho sinh viên', async () => {
    const r = await extract({
      fields: { weekly_budget_min: '630', session_length_min: '60' },
      daily: { minutes: 90, days: DAYS },
      conflicts: [{ key: 'session_length_min', said: ['Mỗi buổi 45 phút', 'mỗi buổi 60 phút'] }, { key: 'rest_days', said: ['câu bịa một', 'câu bịa hai'] }],
    });
    const notes = r.json.notes?.map((n) => n.key).sort();
    assert.deepEqual(notes, ['session_length_min', 'weekly_budget_min']);
  });

  /* ---------------- B70, B71: documents ---------------- */
  await check('B70 tài liệu kẹt "đang xử lý" sau khi backend tắt được báo lỗi, xoá và tải lại được', async () => {
    const stuck = a.doc(other, 'ket.pdf', { status: 'processing', age: '20 minutes' });
    a.doc(other, 'dang-chay.pdf', { status: 'processing', age: '1 minute' });
    const list = (await a.call('GET', `/documents?course=${other}`)).json;
    const of = (name) => list.find((d) => d.name === name);
    assert.ok(of('ket.pdf').error, 'chưa báo lỗi');
    assert.ok(!of('dang-chay.pdf').error, 'file đang xử lý thật không bị đụng');
    assert.ok((await a.call('DELETE', `/documents/${stuck}`)).status < 300);
    assert.ok(removed.includes('ket.pdf'), 'phần đã vào chỉ mục phải được gỡ');
  });
  await check('B71 dịch vụ AI trả lời rác khi nạp tài liệu: báo lỗi, không ghi "đã lập chỉ mục"', async () => {
    const upload = async (name) => (await a.call('POST', `/documents?course=${other}`, { name, kind: 'Tài liệu môn', contentB64: 'eA==' })).json.find((d) => d.name === name);
    reply.ingest = '<html>oops</html>';
    assert.ok((await upload('rac.txt')).error);
    reply.ingest = { doc: 'tot.txt', chunks: 2, warnings: [] };
    assert.equal((await upload('tot.txt')).status, 'Đã lập chỉ mục');
  });
  await check('B71 AI trả lời sai dạng khi trích hồ sơ: báo thử lại (502), không phải lỗi 500', async () => {
    for (const out of ['<html>', '{"data":null}', '{"data":"x"}', '[]']) assert.equal((await extract(out)).status, 502, out);
  });

  /* ---------------- B110, B114: what a task asks for ---------------- */
  await check('B110 "Thi thử 50 câu" được 40 câu (mức tối đa) và nói rõ', async () => {
    a.items(course, 45);
    const s = (await a.call('GET', `/quiz/session?task=${a.task(plan, TODAY, { title: 'Thi thử 50 câu' })}`)).json;
    assert.deepEqual([s.want, s.asked, s.items.length], [40, 50, 40]);
    const small = (await a.call('GET', `/quiz/session?task=${a.task(plan, TODAY, { title: 'Thi thử 30 câu' })}`)).json;
    assert.deepEqual([small.want, small.asked], [30, null]);
    assert.equal(quizGoal({ title: 'Thi thử 50 câu', output: '', criterion: 'Đạt 30/40' }), null);
  });
  await check('B114 "Ôn chương 1, 2, 3, trừ chương 2" không lấy câu của chương 2', async () => {
    const s = await student('tru');
    const c = await s.course('Lịch sử');
    const p = s.plan(s.goal(c));
    for (const [n, count] of [[1, 3], [2, 20], [3, 3]]) s.items(c, count, { id: s.doc(c, `Chuong ${n}.pdf`), name: `Chuong ${n}.pdf` });
    s.items(c, 4); // from no document: still allowed
    const q = (await s.call('GET', `/quiz/session?task=${s.task(p, TODAY, { title: 'Ôn chương 1, 2, 3, trừ chương 2', minutes: 90 })}`)).json;
    assert.equal(q.items.filter((i) => i.stem.includes('Chuong 2')).length, 0);
    assert.equal(q.items.length, 10);
  });

  /* ---------------- B119: an answer that names two options ---------------- */
  await check('B119 "Đáp án: A hoặc B" bị báo là không rõ, không lưu thành A', async () => {
    const bank = (key) => parseBankLines(['Câu 1. Khoá chính dùng để làm gì?', 'A. Định danh', 'B. Sắp xếp', 'C. Nối bảng', 'D. Mã hoá', key]);
    for (const key of ['Đáp án: A hoặc B', 'Đáp án: A, B', 'Đáp án: A/C', 'Đáp án: (A) và (C)', 'Answer: B or D', 'Đáp án: a & c']) {
      const r = bank(key);
      assert.equal(r.questions.length, 0, key);
      assert.match(r.errors[0].message, /nhiều hơn một/, key);
    }
    for (const [key, want] of [['Đáp án: B', 1], ['Đáp án: C.', 2], ['Đáp án: A vì khoá chính không trùng', 0], ['Đáp án đúng: (D)', 3], ['Đáp án: B. Sắp xếp', 1]]) assert.equal(bank(key).questions[0]?.key, want, key);
    const two = ['Câu 2. Khoá ngoại dùng để làm gì?', 'A. Định danh', 'B. Sắp xếp', 'C. Nối bảng', 'D. Mã hoá'];
    const table = parseBankLines(['Câu 1. Khoá chính dùng để làm gì?', 'A. Định danh', 'B. Sắp xếp', 'C. Nối bảng', 'D. Mã hoá', ...two, 'Đáp án: 1-A/B, 2-C']);
    assert.deepEqual([table.questions.map((q) => q.key), table.errors.length], [[2], 1]);
  });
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
