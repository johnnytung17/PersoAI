// What a student did must survive: a new version of the plan (edited or written again by the AI), a double click, a request sent twice.
// The AI is a stand-in server inside this script, so nothing is spent. Creates one account and deletes only that one. Start a
// backend on a test database with the stand-in as its AI service, on a fixed Thursday:
//   DATABASE_URL=…/persoai_test PORT=4100 PY_URL=http://127.0.0.1:5990 DEMO_TODAY=2026-11-05 node dist/main.js
//   DB=persoai_test API=http://127.0.0.1:4100 node backend/scripts/progress-tests.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';

const API = process.env.API || 'http://127.0.0.1:4100';
const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const EMAIL = `progress-test-${Date.now()}@example.test`;
const [WEEK, TODAY] = ['2026-11-02', '2026-11-05'];

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL  ${name}  — ${String(e.message).split('\n').slice(0, 6).join(' ')}`);
  }
}
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const id = (sql) => Number(psql(sql).split('\n')[0]);
let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
  const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
  if (set) cookie = set.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}

/* The stand-in AI: always the same two tasks (or report text), and it remembers what it was asked. */
let asked = null;
const draft = [
  { date: '2026-11-06', time: '19:00', minutes: 45, title: 'Bài tập mới 1', output: 'x', criteria: 'y', material: '' },
  { date: '2026-11-07', time: '19:00', minutes: 45, title: 'Bài tập mới 2', output: 'x', criteria: 'y', material: '' },
];
const ai = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/llm/json') asked = JSON.parse(body);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url === '/llm/json' ? { data: { tasks: draft, narrative: 'Bạn đang tiến bộ.', suggestions: [] }, model: 'stand-in', tokensIn: 0, tokensOut: 0, costUsd: 0 } : {}));
  });
});
await new Promise((r) => ai.listen(Number(process.env.AI_PORT || 5990), '127.0.0.1', r));

try {
  const uid = (await call('POST', '/auth/register', { email: EMAIL, password: 'matkhau-thu-123', displayName: 'Thử tiến độ', consent: true })).json?.user?.id;
  assert.ok(uid, 'không tạo được tài khoản thử');
  psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${uid}', 1, '{"weekly_budget_min":"400"}', '{}', now())`);
  const course = (await call('POST', '/courses', { name: 'Môn thử tiến độ' })).json.id;
  const goal = id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Nắm chương 1', '2026-12-31', 'high') RETURNING id`);
  const road = id(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES (${goal}, 1, 'active', '${WEEK}', '2026-12-31') RETURNING id`);
  psql(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method, topic) VALUES (${road}, 1, '${WEEK}', 240, 'Ghi chú', 'Tự giải thích', 'Khái niệm')`);
  const plan = id(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '${WEEK}', 400) RETURNING id`);
  const add = (title, date, o = {}) =>
    id(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, status, makeup_of) VALUES (${o.plan ?? plan}, '${date}', '${o.time ?? '19:00'}', ${o.minutes ?? 30}, '${title}', 'x', 'y', '${o.status ?? 'planned'}', ${o.makeupOf ?? 'NULL'}) RETURNING id`);
  const tasks = (where) => JSON.parse(psql(`SELECT COALESCE(json_object_agg(t.title, json_build_object('id', t.id, 'status', t.status, 'logged', (SELECT COALESCE(SUM(minutes), 0) FROM study_log WHERE task_id = t.id), 'quiz', (SELECT COUNT(*) FROM quiz_session WHERE task_id = t.id))), '{}') FROM task t JOIN plan p ON p.id = t.plan_id WHERE ${where}`));
  const active = () => tasks(`p.goal_id = ${goal} AND p.status = 'active'`);
  const log = (taskId, status = 'Xong', minutes = 30, note = '') => call('POST', '/logs', { taskId, status, minutes, note });
  const item = (n) => id(`INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, why_wrong) VALUES ('${uid}', '${course}', 'generated', 'Câu ${n}', '["a","b","c","d"]', 0, '["x","y","z"]') RETURNING id`);

  /* ---------------- B94: the same log twice ---------------- */
  const monday = add('Buổi thứ hai', '2026-11-02');
  await check('bấm lưu nhật ký 5 lần cùng lúc chỉ có một dòng', async () => {
    const sent = await Promise.all(Array.from({ length: 5 }, () => log(monday)));
    assert.ok(sent.every((r) => r.status < 300), JSON.stringify(sent.map((r) => r.status)));
    assert.equal(new Set(sent.map((r) => r.json.id)).size, 1);
    assert.equal(active()['Buổi thứ hai'].logged, 30);
  });
  await check('hai nhật ký khác nhau vẫn được lưu cả hai', async () => {
    await log(monday, 'Xong', 10, 'học thêm');
    assert.equal(active()['Buổi thứ hai'].logged, 40);
  });
  await check('cùng nội dung nhưng ghi sau hơn một phút là buổi học khác', async () => {
    psql(`UPDATE study_log SET created_at = created_at - interval '2 minutes' WHERE task_id = ${monday}`);
    await log(monday, 'Xong', 10, 'học thêm');
    assert.equal(active()['Buổi thứ hai'].logged, 50);
  });

  /* ---------------- B15: an edited plan ---------------- */
  const today = add('Buổi hôm nay', TODAY);
  const later = add('Buổi thứ bảy', '2026-11-07');
  const quiz = [item(1), item(2), item(3)];
  const answers = quiz.map((itemId) => ({ itemId, choice: 0 }));
  await check('nộp bài cuối buổi', async () => {
    const r = await call('POST', '/quiz/finish', { taskId: today, kind: 'end_of_session', answers });
    assert.ok(r.status < 300, JSON.stringify(r.json));
  });
  await check('sửa kế hoạch rồi xác nhận: bài đã nộp và các bước theo sang phiên bản mới', async () => {
    const edit = await call('PUT', `/tasks/${later}`, { title: 'Buổi thứ bảy', minutes: 40, date: '2026-11-07', time: '19:00' });
    assert.ok(edit.status < 300, JSON.stringify(edit.json));
    const v2 = id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'draft'`);
    const ok = await call('POST', `/plan/${v2}/confirm`);
    assert.ok(ok.status < 300, JSON.stringify(ok.json));
    const now = active();
    assert.notEqual(now['Buổi hôm nay'].id, today);
    assert.equal(now['Buổi hôm nay'].quiz, 1);
    assert.equal(now['Buổi thứ hai'].logged, 50);
    const shown = (await call('GET', `/today?course=${course}`)).json.task;
    assert.equal(shown.id, String(now['Buổi hôm nay'].id));
    assert.deepEqual(shown.earlierIds, [String(today)]);
    const session = (await call('GET', `/quiz/session?task=${shown.id}`)).json;
    assert.equal(session.finished?.length, 3, JSON.stringify(Object.keys(session)));
  });
  await check('trang còn mở từ phiên bản cũ ghi nhật ký vào nhiệm vụ mới', async () => {
    assert.ok((await log(today, 'Đang làm', 15)).status < 300);
    const t = active()['Buổi hôm nay'];
    assert.deepEqual([t.status, t.logged], ['in_progress', 15]);
  });

  /* ---------------- B93: the AI writes the week again ---------------- */
  const cur = id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'active'`);
  const missed = add('Buổi lỡ', '2026-11-03', { plan: cur, status: 'skipped' });
  add('Buổi bù', '2026-11-06', { plan: cur, makeupOf: missed, time: '19:00' });
  const sunday = add('Buổi chủ nhật', '2026-11-08', { plan: cur });
  let fresh;
  await check('soạn lại giữa tuần: giữ việc đã làm, đã lỡ, đã hẹn bù; bỏ việc chưa đụng tới', async () => {
    const r = await call('POST', `/plan/generate?course=${course}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    fresh = r.json.plan.id;
    assert.deepEqual(Object.keys(tasks(`p.id = ${fresh}`)).sort(), ['Buổi bù', 'Buổi hôm nay', 'Buổi lỡ', 'Buổi thứ hai', 'Bài tập mới 1', 'Bài tập mới 2'].sort());
    assert.equal(psql(`SELECT o.title FROM task m JOIN task o ON o.id = m.makeup_of AND o.plan_id = m.plan_id WHERE m.plan_id = ${fresh}`), 'Buổi lỡ');
  });
  await check('AI được báo phần đã giữ, và số phút còn lại đã trừ phần đó', async () => {
    const data = JSON.parse(asked.user.match(/<data>\n([\s\S]*)\n<\/data>/)[1]);
    assert.deepEqual(data.kept?.map((k) => [k.title, k.done]), [['Buổi thứ hai', true], ['Buổi hôm nay', false], ['Buổi bù', false]]);
    assert.equal(data.budgetMinutes, 400 - 90);
    assert.equal(data.targetMinutes, 240 - 90);
  });
  await check('nhiệm vụ mới không trùng giờ buổi bù đã hẹn', async () => {
    const day = psql(`SELECT string_agg(title || ' ' || to_char(start_time, 'HH24:MI'), ', ' ORDER BY start_time) FROM task WHERE plan_id = ${fresh} AND date = '2026-11-06'`);
    assert.match(day, /Buổi bù 19:00/);
    assert.ok(!/Bài tập mới 1 19:[012]/.test(day), day);
  });
  await check('việc làm sau khi có bản nháp vẫn theo sang khi xác nhận', async () => {
    await log(sunday, 'Xong', 30);
    const added = add('Buổi bù thêm', '2026-11-08', { plan: cur, makeupOf: missed, time: '20:30' });
    assert.ok(added);
    const ok = await call('POST', `/plan/${fresh}/confirm`);
    assert.ok(ok.status < 300, JSON.stringify(ok.json));
    const now = active();
    assert.deepEqual([now['Buổi chủ nhật']?.status, now['Buổi chủ nhật']?.logged], ['done', 30]);
    assert.ok(now['Buổi bù thêm']);
    assert.deepEqual([now['Buổi thứ hai'].status, now['Buổi thứ hai'].logged, now['Buổi hôm nay'].quiz, now['Buổi lỡ'].status], ['done', 50, 1, 'skipped']);
    assert.equal(psql(`SELECT COUNT(*) FROM task WHERE plan_id = ${fresh} AND makeup_of IN (SELECT id FROM task WHERE plan_id = ${fresh})`), '2');
  });
  await check('mã nhiệm vụ cũ được tìm qua cả hai lần đổi phiên bản', async () => {
    const shown = (await call('GET', `/today?course=${course}`)).json.task;
    assert.equal(shown.earlierIds.length, 2);
    assert.equal(shown.earlierIds[1], String(today));
  });
  await check('báo cáo tuần: tổng phút bằng tổng của biểu đồ', async () => {
    const s = (await call('POST', `/reports/${WEEK}/generate?course=${course}`)).json.snapshot;
    assert.equal(s.logged, 95);
    assert.equal(s.daily.reduce((n, d) => n + d.logged, 0), 95);
    assert.equal(s.done, 2);
  });
  await check('ghi trên nhiệm vụ không còn trong kế hoạch: báo cáo vẫn tính số phút', async () => {
    const gone = add('Việc đã bỏ', '2026-11-08', { plan });
    psql(`INSERT INTO study_log (task_id, user_id, date, minutes, status) VALUES (${gone}, '${uid}', '${TODAY}', 20, 'done')`);
    const s = (await call('POST', `/reports/${WEEK}/generate?course=${course}`)).json.snapshot;
    assert.equal(s.logged, 115);
  });

  /* ---------------- B14: only a draft can be confirmed ---------------- */
  await check('xác nhận bản đã bị thay → 409, kế hoạch đang dùng giữ nguyên', async () => {
    const r = await call('POST', `/plan/${plan}/confirm`);
    assert.equal(r.status, 409, JSON.stringify(r.json));
    assert.equal(id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'active'`), fresh);
  });
  await check('xác nhận lần hai không đổi gì', async () => {
    const before = JSON.stringify(active());
    assert.ok((await call('POST', `/plan/${fresh}/confirm`)).status < 300);
    assert.equal(JSON.stringify(active()), before);
  });
  await check('bấm xác nhận nhiều lần cùng lúc: một bản đang dùng, tiến độ còn nguyên', async () => {
    const t = active()['Bài tập mới 2'].id;
    await call('PUT', `/tasks/${t}`, { title: 'Bài tập mới 2', minutes: 50, date: '2026-11-07', time: '19:00' });
    const v = id(`SELECT id FROM plan WHERE goal_id = ${goal} AND status = 'draft'`);
    const all = await Promise.all(Array.from({ length: 5 }, () => call('POST', `/plan/${v}/confirm`)));
    assert.ok(all.every((r) => r.status < 300), JSON.stringify(all.map((r) => r.status)));
    assert.equal(psql(`SELECT COUNT(*) FROM plan WHERE goal_id = ${goal} AND status = 'active'`), '1');
    assert.equal(active()['Buổi thứ hai'].logged, 50);
  });

  /* ---------------- B103: a practice round sent again ---------------- */
  await check('gửi lại bài luyện tập đã lưu: trả kết quả cũ, không tính hai lần', async () => {
    const round = [item(4), item(5)].map((itemId, i) => ({ itemId, choice: i }));
    const sent = await Promise.all([1, 2, 3].map(() => call('POST', '/study/finish', { course, answers: round })));
    assert.ok(sent.every((r) => r.status < 300 && r.json.results?.length === 2 && r.json.wrong === 1), JSON.stringify(sent.map((r) => r.json)));
    assert.equal(psql(`SELECT COUNT(*) FROM quiz_session WHERE user_id = '${uid}' AND kind = 'practice'`), '1');
    const mixed = await call('POST', '/study/finish', { course, answers: [round[0], { itemId: item(6), choice: 0 }] });
    assert.ok(mixed.status < 300 && mixed.json.results.length === 2, JSON.stringify(mixed.json));
    assert.equal(psql(`SELECT COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = '${uid}' AND s.kind = 'practice'`), '3');
  });
} finally {
  psql(`DELETE FROM app_user WHERE email = '${EMAIL}'`);
  ai.close();
}
console.log(`Tổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
