// The study session through the API: several tasks a day, questions that follow the lesson and the chapters of the ready-made
// course, topics of the ready-made questions, and a backend that survives huge SQL results and lost database connections.
// It creates one account and deletes it. It also drops every connection of the database once, so run it on a test database
// that has the course content (content-load.mjs), with a backend started on the same date:
//   DB=persoai_test API=http://localhost:4100 DEMO_TODAY=2026-11-05 node backend/scripts/session-tests.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://localhost:4100';
const DB = process.env.DB;
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
if (!DB || DB === 'persoai') {
  console.error('Đặt DB=<CSDL thử>: bài này ngắt mọi kết nối của CSDL đó.');
  process.exit(1);
}
const now = process.env.DEMO_TODAY || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const EMAIL = `session-test-${Date.now()}@example.test`;

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass++;
  } catch (e) {
    fail++;
    console.log(`FAIL  ${name}  — ${e.message}`);
  }
}
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const one = (sql) => psql(sql).split('\n')[0];
let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}/api${path}`, {
    method,
    headers: { Connection: 'close', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
  if (set) cookie = set.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
}
const monday = (d) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};

const reg = await call('POST', '/auth/register', { email: EMAIL, password: 'matkhau-thu-123', displayName: 'Thử', consent: true });
const uid = reg.json?.user?.id;
assert.ok(uid, 'không tạo được tài khoản thử');
try {
  const goal = one(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thử', DATE '${now}' + 40, 'high') RETURNING id`);
  const plan = one(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '${monday(now)}', 600) RETURNING id`);
  const mkTask = (title, material, o = {}) =>
    Number(one(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, material) VALUES (${plan}, DATE '${now}' ${o.day ?? '+ 0'}, '${o.time ?? '20:00'}', ${o.minutes ?? 45}, '${title}', '${o.output ?? 'x'}', '${o.criterion ?? 'x'}', '${material}') RETURNING id`));
  const session = async (id) => (await call('GET', `/quiz/session?task=${id}`)).json;
  const place = (items) => {
    const rows = psql(`SELECT id, place->>'doc', place->>'topic' FROM quiz_item WHERE id IN (${items.map((i) => Number(i.id)).join(',') || 0})`).split('\n').filter(Boolean);
    return rows.map((r) => r.split('|').slice(1));
  };
  const count = (list) => list.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {});

  /* ---------------- Several tasks a day ---------------- */
  const a = mkTask('Việc A', 'Chapter1_Introduction.pdf', { time: '08:00' });
  const b = mkTask('Việc B', 'Chapter1_Introduction.pdf', { time: '20:00' });
  const other = mkTask('Việc hôm khác', 'Chapter1_Introduction.pdf', { day: '+ 1' });
  const opened = async (q = '') => (await call('GET', `/today?course=csdl${q}`)).json;
  await check('mở việc đầu tiên chưa xong của hôm nay', async () => assert.equal((await opened()).task.id, String(a)));
  await check('mở đúng việc được chọn', async () => {
    const t = await opened(`&task=${b}`);
    assert.equal(t.task.id, String(b));
    assert.deepEqual(t.week.filter((x) => x.dueToday).map((x) => [x.title, x.current]), [['Việc A', false], ['Việc B', true]]);
  });
  await check('mã việc của hôm khác hoặc sai thì mở việc hôm nay', async () => {
    for (const id of [other, 999999999, 'abc', `${b} OR 1=1`]) assert.equal((await opened(`&task=${encodeURIComponent(id)}`)).task.id, String(a));
  });
  await check('xong việc A thì mở việc B; việc A vẫn mở lại được', async () => {
    assert.ok((await call('POST', '/logs', { taskId: a, status: 'Xong', minutes: 30 })).status < 300);
    assert.equal((await opened()).task.id, String(b));
    assert.equal((await opened(`&task=${a}`)).task.id, String(a));
  });
  await check('xong hết thì vẫn hiện việc của hôm nay', async () => {
    psql(`UPDATE task SET status = 'done' WHERE id = ${b}`);
    assert.equal((await opened()).task.id, String(a));
  });

  /* ---------------- Chapters of the ready-made course ---------------- */
  await check('đề nhiều chương: chia đều, đúng slide của từng chương', async () => {
    const s = await session(mkTask('Đề thi thử chương 1, 2, 3 (30 câu)', 'Chapter3_session1.pdf'));
    assert.deepEqual([s.want, s.items.length, s.chapters.test, s.chapters.missing], [30, 30, true, []]);
    assert.deepEqual(count(place(s.items).map(([doc]) => doc[7])), { 1: 10, 2: 10, 3: 10 });
    assert.equal(s.chapters.list.length, 6);
  });
  await check('viết không dấu, viết bằng chữ cũng được', async () => {
    for (const title of ['Lam trac nghiem chuong 1, 2', 'Làm trắc nghiệm chương một và hai']) {
      const s = await session(mkTask(title, 'Chapter1_Introduction.pdf'));
      assert.deepEqual([...new Set(s.chapters.list.map((c) => c.n))], [1, 2], title);
    }
  });
  await check('ôn cả một chương dùng đủ các file của chương', async () => {
    const s = await session(mkTask('Ôn tập toàn bộ chương 4', 'Chapter4_session1.pdf', { minutes: 90 }));
    assert.equal(s.chapters.test, false);
    assert.deepEqual(count(place(s.items).map(([doc]) => doc)), { 'Chapter4_session1.pdf': 5, 'Chapter4_session2.pdf': 5, 'Chapter4_session3.pdf': 5 });
  });
  await check('"Ôn tập chương 4: GROUP BY" chỉ theo bài đó', async () => {
    const s = await session(mkTask('Ôn tập chương 4: GROUP BY', 'Chapter4_session2.pdf'));
    assert.equal(s.chapters, null);
    // Reviewed questions with no document may join when they are on the same topic.
    assert.equal(one(`SELECT COUNT(*) FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id WHERE q.id IN (${s.items.map((i) => Number(i.id)).join(',')}) AND COALESCE(q.place->>'doc', CASE t.name WHEN 'GROUP BY' THEN 'Chapter4_session2.pdf' END) IS DISTINCT FROM 'Chapter4_session2.pdf'`), '0');
  });
  await check('chương không có tài liệu luôn được báo', async () => {
    const s = await session(mkTask('Thi thử chương 9', 'Chapter1_Introduction.pdf'));
    assert.deepEqual([s.chapters.missing, s.chapters.list, s.chapters.test], [[9], [], false]);
  });

  for (const title of ['Ôn tập 3 chương đầu', 'Ôn chương I-III', 'Ôn tập chương 1 2 3', 'Ôn tập C1, C2, C3', 'Kiểm tra chương 1, 2 và 3 lần 2'])
    await check(`đủ 3 chương: ${title}`, async () => {
      const s = await session(mkTask(title, '', { minutes: 90 }));
      assert.deepEqual(count(place(s.items).map(([doc]) => doc[7])), { 1: 5, 2: 5, 3: 5 });
      assert.equal(s.chapters.list.length, 6);
    });
  await check('"toàn bộ môn học" có câu và slide của cả 5 chương', async () => {
    const s = await session(mkTask('Ôn tập toàn bộ môn học', '', { minutes: 90 }));
    assert.deepEqual(count(place(s.items).map(([doc]) => doc[7])), { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3 });
    assert.equal(s.chapters.list.length, 11);
  });
  await check('đọc một chương chưa có tài liệu cũng được báo', async () => assert.deepEqual((await session(mkTask('Đọc chương 6', ''))).chapters.missing, [6]));

  /* ---------------- Two subjects in one task ---------------- */
  for (const [title, doc, want] of [
    ['Ôn lý thuyết mô hình ER và phụ thuộc hàm', 'Chapter3_session1.pdf', { 'Chapter2_session1.pdf': 5, 'Chapter3_session1.pdf': 5 }],
    ['BCNF, sau đó JOIN hai bảng', 'Chapter3_session2.pdf', { 'Chapter3_session2.pdf': 5, 'Chapter4_session3.pdf': 5 }],
  ])
    await check(`hai chủ đề: ${title}`, async () => {
      const s = await session(mkTask(title, doc));
      assert.deepEqual(count(place(s.items).map(([d]) => d)), want);
      assert.equal(new Set(s.items.map((i) => i.id)).size, 10);
      assert.deepEqual(s.chapters.list.map((c) => c.name).sort(), Object.keys(want));
      assert.deepEqual([s.chapters.test, s.chapters.missing], [false, []]);
    });

  /* ---------------- Questions follow the lesson ---------------- */
  for (const [title, doc, re, min] of [
    ['Phép JOIN trong SQL', 'Chapter4_session3.pdf', /join/i, 8],
    ['Truy vấn con với EXISTS', 'Chapter4_session3.pdf', /exists/i, 4],
    ['Chuẩn hoá 3NF', 'Chapter3_session2.pdf', /3NF|quá trình chuẩn hóa/i, 8],
  ])
    await check(`câu hỏi theo bài: ${title}`, async () => {
      const s = await session(mkTask(title, doc));
      const topics = place(s.items).map((p) => p[1]);
      const n = topics.filter((t) => re.test(t)).length;
      const [inLesson] = psql(`SELECT COUNT(*) FROM quiz_item WHERE place->>'doc' = '${doc}' AND place->>'topic' = ANY(ARRAY[${s.focus.topics.map((t) => `$q$${t}$q$`).join(',')}])`).split('\n');
      assert.equal(s.items.length, 10);
      assert.equal(s.focus.today, Math.min(10, Number(inLesson)), 'dùng hết câu của bài trước khi lấy câu khác');
      assert.ok(n >= min, `chỉ ${n}/10 câu đúng bài: ${JSON.stringify(count(topics))}`);
    });

  /* ---------------- Topics and skills of the ready-made questions ---------------- */
  await check('mọi câu soạn sẵn có chủ đề và kỹ năng', () => {
    assert.equal(one(`SELECT COUNT(*) FROM quiz_item WHERE content_ref IS NOT NULL AND (topic_id IS NULL OR skill IS NULL)`), '0');
    assert.ok(Number(one(`SELECT COUNT(DISTINCT topic_id) FROM quiz_item WHERE content_ref IS NOT NULL`)) >= 10);
  });
  await check('điểm mạnh yếu không còn gộp vào "Khác"', async () => {
    const id = mkTask('Ôn GROUP BY và HAVING', 'Chapter4_session2.pdf');
    const items = (await session(id)).items;
    const r = await call('POST', '/quiz/finish', { taskId: id, kind: 'end_of_session', answers: items.map((i) => ({ itemId: Number(i.id), choice: 0 })) });
    assert.ok(r.status < 300, JSON.stringify(r.json));
    const ins = (await call('GET', '/insights?course=csdl')).json;
    const names = ins.topics.filter((t) => t.quiz.total > 0).map((t) => t.topic);
    assert.ok(names.includes('GROUP BY') && !names.includes('Khác'), names.join(', '));
    const labelled = Number(one(`SELECT COUNT(*) FROM quiz_item WHERE skill IS NOT NULL AND id IN (${items.map((i) => Number(i.id)).join(',')})`));
    assert.ok(labelled >= 5);
    assert.equal(ins.skills.reduce((n, s) => n + s.total, 0), labelled);
  });

  /* ---------------- Saving again after a lost reply ---------------- */
  await check('lưu lại cùng bài không tính hai lần', async () => {
    const id = mkTask('Ôn JOIN', 'Chapter4_session2.pdf');
    const items = (await session(id)).items;
    const body = { taskId: id, kind: 'end_of_session', answers: items.map((i) => ({ itemId: Number(i.id), choice: 1 })) };
    const both = await Promise.all([call('POST', '/quiz/finish', body), call('POST', '/quiz/finish', body)]);
    const redo = () => one(`SELECT COUNT(*) || '/' || SUM(wrong_count) FROM retest_item WHERE user_id = '${uid}'`);
    const before = redo();
    const again = await call('POST', '/quiz/finish', body);
    for (const r of [...both, again]) {
      assert.ok(r.status < 300, JSON.stringify(r.json));
      assert.deepEqual(r.json.results, both[0].json.results);
    }
    assert.equal(one(`SELECT COUNT(DISTINCT s.id) || '/' || COUNT(a.id) FROM quiz_session s JOIN quiz_attempt a ON a.session_id = s.id WHERE s.task_id = ${id}`), `1/${items.length}`);
    assert.equal(redo(), before);
  });

  await check('14 lần nộp cùng lúc đều lưu được', async () => {
    const ids = Array.from({ length: 14 }, (_, i) => mkTask(`Ôn JOIN lần ${i}`, 'Chapter4_session3.pdf'));
    const answers = (await session(ids[0])).items.map((x) => ({ itemId: Number(x.id), choice: 2 }));
    const jobs = ids.map((taskId) => ({ taskId, kind: 'end_of_session', answers }));
    const done = await Promise.all(jobs.map((b) => call('POST', '/quiz/finish', b)));
    assert.deepEqual(count(done.map((r) => r.status)), { [done[0].status]: 14 });
    assert.ok(done[0].status < 300, JSON.stringify(done[0].json));
  });
  await check('lưu muộn bài làm lại: câu đã rời hàng đợi được bỏ qua, câu lạ vẫn bị từ chối', async () => {
    psql(`UPDATE retest_item SET created_at = DATE '${now}' - 1 WHERE user_id = '${uid}'`);
    const id = mkTask('Ôn lại', 'Chapter4_session3.pdf');
    const queue = (await call('GET', `/quiz/retest?task=${id}`)).json.items.map((i) => Number(i.id));
    assert.ok(queue.length >= 2, `hàng đợi có ${queue.length} câu`);
    const redo = (ids) => call('POST', '/quiz/finish', { taskId: id, kind: 'retest', answers: ids.map((itemId) => ({ itemId, choice: 0 })) });
    psql(`UPDATE retest_item SET status = 'cleared' WHERE user_id = '${uid}' AND quiz_item_id = ${queue[0]}`);
    const some = await redo(queue.slice(0, 2));
    assert.ok(some.status < 300, JSON.stringify(some.json));
    assert.deepEqual(some.json.results.map((r) => Number(r.itemId)), [queue[1]]);
    psql(`UPDATE retest_item SET status = 'cleared' WHERE user_id = '${uid}'`);
    const none = await redo([queue[0]]);
    assert.ok(none.status < 300, JSON.stringify(none.json));
    assert.deepEqual(none.json.results, []);
    const never = one(`SELECT id FROM quiz_item WHERE course_id = 'csdl' AND id NOT IN (SELECT quiz_item_id FROM retest_item WHERE user_id = '${uid}' AND quiz_item_id IS NOT NULL) LIMIT 1`);
    assert.equal((await redo([Number(never)])).status, 400);
  });

  /* ---------------- A subject the course does not teach ---------------- */
  for (const title of ['NoSQL và MongoDB', 'Transaction và tính chất ACID', 'Chỉ mục (index) và tối ưu truy vấn'])
    await check(`ngoài tài liệu thì báo: ${title}`, async () => {
      const s = await session(mkTask(title, ''));
      assert.deepEqual([s.outside, s.focus], [true, null]);
    });
  for (const title of ['Ôn tập tổng hợp', 'Làm lại bài sai trong tuần', 'Chuẩn hoá 3NF', 'Viết truy vấn lồng với NOT EXISTS'])
    await check(`không báo nhầm: ${title}`, async () => {
      const s = await session(mkTask(title, ''));
      assert.equal(s.outside, false);
      assert.ok(s.items.length > 0);
    });

  /* ---------------- A quiz saved after the plan got a new version ---------------- */
  await check('bài làm trước khi kế hoạch đổi phiên bản được lưu vào nhiệm vụ mới', async () => {
    const old = mkTask('Ôn JOIN trước khi đổi kế hoạch', 'Chapter4_session3.pdf');
    const body = { taskId: old, kind: 'end_of_session', answers: (await session(old)).items.map((x) => ({ itemId: Number(x.id), choice: 3 })) };
    const next = one(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 2, 'draft', '${monday(now)}', 600) RETURNING id`);
    const copy = one(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, copied_from) SELECT ${next}, date, start_time, minutes, title, output, done_criterion, id FROM task WHERE id = ${old} RETURNING id`);
    psql(`UPDATE plan SET status = 'superseded' WHERE id = ${plan}; UPDATE plan SET status = 'active' WHERE id = ${next}`);
    try {
      for (let i = 0; i < 2; i++) assert.ok((await call('POST', '/quiz/finish', body)).status < 300);
      assert.equal(one(`SELECT string_agg(task_id::text, ',') FROM quiz_session WHERE task_id IN (${old}, ${copy})`), copy);
    } finally {
      psql(`UPDATE plan SET status = 'superseded' WHERE id = ${next}; UPDATE plan SET status = 'active' WHERE id = ${plan}`);
    }
  });

  /* ---------------- The backend stays up ---------------- */
  const exerciseId = Number(one(`SELECT id FROM exercise WHERE owner_id IS NULL AND kind = 'sql_select' AND status = 'active' ORDER BY id LIMIT 1`));
  const run = async (sql) => (await call('POST', '/practice/run', { exerciseId, sql })).json;
  await check('kết quả SQL quá lớn bị dừng, backend vẫn chạy', async () => {
    const blocked = await run(`SELECT format('%540000000s', 'x')`);
    assert.match(JSON.stringify(blocked), /FORMAT/);
    // The same size without format(): doubling a text 27 times.
    const big = `WITH RECURSIVE t(n, s) AS (SELECT 1, 'xxxx' UNION ALL SELECT n + 1, s || s FROM t WHERE n < 26) SELECT s FROM t WHERE n = 26`;
    assert.match(JSON.stringify(await run(big)), /lớn hơn 2 MB|quá nhiều bộ nhớ/);
    const rows = JSON.stringify(await run('SELECT 1 AS mot'));
    assert.match(rows, /mot/);
  });
  await check('mất mọi kết nối CSDL, backend tự nối lại', async () => {
    psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB}' AND pid <> pg_backend_pid()`);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal((await opened(`&task=${a}`)).task.id, String(a));
    assert.match(JSON.stringify(await run('SELECT 2 AS hai')), /hai/);
  });

  /* ---------------- Deleting a goal ---------------- */
  await check('xoá mục tiêu đã có báo cáo tuần; báo cáo vẫn đọc được', async () => {
    const report = one(`INSERT INTO report (user_id, course_id, period_start, period_end, plan_id, snapshot, narrative, version) VALUES ('${uid}', 'csdl', '${monday(now)}', DATE '${monday(now)}' + 6, ${plan}, '{"quiz":[],"tasks":[],"logCount":1}', 'Nhận xét', 1) RETURNING id`);
    psql(`INSERT INTO suggestion (report_id, title, reason, evidence_ids, diff, target, base_version_id, new_plan_id) VALUES (${report}, 's', 'r', '{}', '{"from":"a","to":"b"}', 'plan', ${plan}, ${plan})`);
    const r = await call('DELETE', `/goals/${goal}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(one(`SELECT COUNT(*) FROM goal WHERE id = ${goal}`), '0');
    const rep = (await call('GET', `/reports/${monday(now)}?course=csdl`)).json;
    assert.deepEqual([rep.generated, rep.narrative, rep.suggestions.length], [true, 'Nhận xét', 1]);
  });
} finally {
  psql(`DELETE FROM app_user WHERE email = '${EMAIL}'`);
}
console.log(`Tổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
