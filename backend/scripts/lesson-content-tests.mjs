// What a task gets to work with: SQL exercises about what it names, every file of a chapter, and results counted per topic.
// No AI call. Creates accounts and deletes only those. Needs a backend on a test database with the course content loaded
// (backend/scripts/content-load.mjs):
//   DB=persoai_test DB_CONTAINER=persoai-postgres API=http://127.0.0.1:4100 node backend/scripts/lesson-content-tests.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const API = process.env.API || 'http://127.0.0.1:4100';
const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const DAY = process.env.DEMO_TODAY || '2026-11-05';
const STAMP = Date.now();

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

const made = [];
/** A new student with an active plan in the database course. */
async function student(name) {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const email = `content-${name}-${STAMP}@example.test`;
  const uid = (await call('POST', '/auth/register', { email, password: 'matkhau-thu-123', displayName: 'Thử nội dung', consent: true })).json?.user?.id;
  assert.ok(uid, 'không tạo được tài khoản thử');
  made.push(uid);
  const goal = id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thi', '2026-12-31', 'high') RETURNING id`);
  const plan = () => id(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, (SELECT COALESCE(MAX(version), 0) + 1 FROM plan WHERE goal_id = ${goal}), 'superseded', '2026-11-02', 600) RETURNING id`);
  // With a topic already found for the task, opening its questions does not ask the AI for one.
  const task = (title, { output = 'Ghi chú', criterion = 'Tự giải thích được', material = null, planId = plan() } = {}) =>
    id(`WITH t AS (INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, material) VALUES (${planId}, '${DAY}', 60, '${title}', '${output}', '${criterion}', ${material ? `'${material}'` : 'NULL'}) RETURNING id),
          f AS (INSERT INTO task_topic (task_id, topic_id) SELECT t.id, (SELECT MIN(id) FROM topic WHERE course_id = 'csdl' AND owner_id IS NULL) FROM t)
        SELECT id FROM t`);
  const lab = async (title, o) => {
    const taskId = task(title, o);
    const usesSql = (await call('GET', `/practice/setting?task=${taskId}`)).json.usesSql;
    const r = (await call('GET', `/practice/exercises?task=${taskId}`)).json;
    const ids = r.exercises.map((e) => e.id);
    const sql = ids.length ? JSON.parse(psql(`SELECT json_agg(reference_sql ORDER BY array_position(ARRAY[${ids}]::int[], id)) FROM exercise WHERE id IN (${ids})`)) : [];
    return { ...r, usesSql, sql, taskId };
  };
  return { uid, call, plan, task, lab };
}

try {
  const a = await student('lab');
  const nested = /\(\s*SELECT/i;
  const count = (list, re) => list.filter((s) => re.test(s)).length;

  /* ---------------- B97: exercises about what the task names ---------------- */
  for (const [title, re, least] of [
    ['Truy vấn con với EXISTS', /EXISTS/, 1],
    ['Viết truy vấn lồng với NOT EXISTS', /EXISTS/, 1],
    ['Luyện self join', /FROM (\w+) \w+ JOIN \1/, 2],
    ['CROSS JOIN và tích Descartes trong SQL', /CROSS JOIN/, 1],
    ['LEFT JOIN và RIGHT JOIN', /LEFT JOIN/, 4],
    ['Lọc nhóm với HAVING', /HAVING/, 3],
    ['Sắp xếp kết quả với ORDER BY', /ORDER BY/, 3],
    ['Xoá và cập nhật dữ liệu an toàn với ROLLBACK', /^(UPDATE|DELETE)/, 5],
    ['Thêm dữ liệu vào bảng', /^INSERT/, 4],
  ])
    await check(`Lab đúng phần: ${title}`, async () => {
      const r = await a.lab(title);
      assert.equal(r.usesSql, true);
      assert.ok(r.sql.length >= 5, `chỉ ${r.sql.length} bài`);
      assert.ok(count(r.sql.slice(0, least), re) === least, r.sql.join(' | '));
      assert.ok(r.fitting >= least && r.fitting <= r.sql.length, `fitting ${r.fitting}`);
    });
  await check('nhiệm vụ truy vấn con: mọi bài đều có truy vấn con', async () => {
    const r = await a.lab('Luyện truy vấn con', { criterion: 'Đúng 6/8 bài' });
    assert.equal(r.sql.length, 8);
    assert.equal(count(r.sql, nested), 8, r.sql.join(' | '));
    assert.equal(r.asked, 8);
  });
  await check('JOIN khác loại ra danh sách khác nhau', async () => {
    const lists = await Promise.all(['Ôn self join', 'Ôn CROSS JOIN', 'Ôn LEFT JOIN'].map(async (t) => (await a.lab(t)).exercises[0].id));
    assert.equal(new Set(lists).size, 3, lists.join());
  });
  await check('"5 bài" và số nhỏ hơn vẫn là 5 bài', async () => assert.equal((await a.lab('Ôn phép JOIN', { output: 'Viết 1 bài tóm tắt' })).sql.length, 5));
  await check('cần nhiều hơn kho có: giao hết bài hợp và nói rõ', async () => {
    const r = await a.lab('Luyện GROUP BY', { criterion: 'Đúng 12/15 bài' });
    assert.equal(r.asked, 15);
    assert.ok(r.sql.length > 5 && r.sql.length < 15, String(r.sql.length));
  });

  /* ---------------- B36: tasks that had no Lab ---------------- */
  for (const title of ['Ôn tập toàn bộ chương 4', 'Thi thử chương 1-5', 'Ôn tập chương 2 đến chương 4', 'Học chương 4'])
    await check(`có Lab, nhiều phần SQL: ${title}`, async () => {
      const r = await a.lab(title);
      assert.equal(r.usesSql, true);
      assert.ok(count(r.sql, nested) >= 1 && count(r.sql, /JOIN/) >= 1 && count(r.sql, /GROUP BY|COUNT|AVG/) >= 1, r.sql.join(' | '));
    });
  await check('bảng ảo: có bài SELECT và báo là chưa có bài riêng', async () => {
    const r = await a.lab('Tạo bảng ảo và truy vấn trên đó');
    assert.ok(r.sql.length === 5 && r.fitting === 0, `${r.sql.length} · ${r.fitting}`);
  });
  for (const title of ['Ôn tập chương 3', 'Học chương 2', 'Ôn chương 5', 'Trigger khi INSERT và UPDATE', 'T-SQL: biến và vòng lặp', 'Phép nối trong đại số quan hệ', 'Kiểu dữ liệu và ràng buộc', 'Học chương 4: kiểu dữ liệu', 'Bất thường khi cập nhật dữ liệu', 'View of data: ba mức trừu tượng'])
    await check(`không có Lab: ${title}`, async () => {
      const r = await a.lab(title);
      assert.equal(r.usesSql, false, r.sql.join(' | '));
      assert.equal(r.exercises.length, 0);
    });

  /* ---------------- B96: every file of the chapter ---------------- */
  const tabs = async (taskId) => ((await a.call('GET', `/quiz/session?task=${taskId}`)).json?.chapters?.list ?? []).map((c) => c.name);
  const CH4 = ['Chapter4_session1.pdf', 'Chapter4_session2.pdf', 'Chapter4_session3.pdf'];
  await check('"Học chương 4" có đủ 3 tài liệu, câu hỏi lấy từ cả 3', async () => {
    const t = a.task('Học chương 4', { material: CH4[0] });
    assert.deepEqual(await tabs(t), CH4);
    const items = (await a.call('GET', `/quiz/session?task=${t}`)).json.items.map((i) => i.id);
    assert.equal(items.length, 15);
    assert.equal(psql(`SELECT COUNT(DISTINCT place->>'doc') FROM quiz_item WHERE id IN (${items})`), '3');
  });
  await check('"Làm bài tập chương 2" có đủ 3 tài liệu', async () => assert.equal((await tabs(a.task('Làm bài tập chương 2', { material: 'Chapter2_session1.pdf' }))).length, 3));
  await check('"Chương 4: Ngôn ngữ SQL" vẫn là cả chương', async () => assert.deepEqual(await tabs(a.task('Đọc chương 4: Ngôn ngữ SQL', { material: CH4[0] })), CH4));
  await check('nêu rõ buổi hoặc nội dung thì chỉ dùng tài liệu đó', async () => {
    for (const title of ['Học chương 4 buổi 2', 'Học chương 4 (phần 2)', 'Học chương 4: GROUP BY']) assert.deepEqual(await tabs(a.task(title, { material: CH4[1] })), [], title);
  });
  await check('"Buổi 3: học chương 4" là buổi học của sinh viên, vẫn cả chương', async () => assert.deepEqual(await tabs(a.task('Buổi 3: học chương 4', { material: CH4[0] })), CH4));
  await check('kế hoạch đã chia chương cho nhiều nhiệm vụ: mỗi nhiệm vụ một tài liệu', async () => {
    const planId = a.plan();
    const first = a.task('Học chương 4', { material: CH4[0], planId });
    const second = a.task('Học chương 4 (tiếp)', { material: CH4[1], planId });
    assert.deepEqual([await tabs(first), await tabs(second)], [[], []]);
  });
  await check('chương chỉ có 1 tài liệu: như cũ', async () => assert.deepEqual(await tabs(a.task('Học chương 1', { material: 'Chapter1_Introduction.pdf' })), []));

  /* ---------------- B98: results of a topic the AI named differently ---------------- */
  const b = await student('insight');
  const doc = (name) => id(`SELECT id FROM document WHERE owner_id IS NULL AND name = '${name}'`);
  const aiTopic = (name, docId) => {
    const t = id(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ('csdl', '${b.uid}', '${name}', 'generated') RETURNING id`);
    psql(`INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) VALUES ('${b.uid}', ${t}, ${docId}, '{x}')`);
    return t;
  };
  const normal = doc('Chapter3_session2.pdf');
  const bcnf = aiTopic('Dạng chuẩn BCNF', normal);
  for (const name of ['Dạng chuẩn 1NF', 'Dạng chuẩn 2NF', 'Quy trình phân rã lược đồ']) aiTopic(name, normal);
  const answers = (where, n, right, day = DAY) => {
    const s = id(`INSERT INTO quiz_session (user_id, kind, planned_items, started_at) VALUES ('${b.uid}', 'practice', 10, '${day} 10:00+07') RETURNING id`);
    psql(`INSERT INTO quiz_attempt (session_id, item_id, choice, correct, hint_used, created_at) SELECT ${s}, id, CASE WHEN ${right} THEN key ELSE (key + 1) % 4 END, ${right}, FALSE, '${day} 10:00+07' FROM quiz_item WHERE ${where} ORDER BY id LIMIT ${n}`);
  };
  const section = (re) => `content_ref IS NOT NULL AND place->>'topic' ~ '${re}'`;
  answers(section('1NF'), 7, true);
  answers(section('BCNF'), 7, false);
  const topics = async () => (await b.call('GET', '/insights?course=csdl')).json.topics;
  await check('chủ đề đã trả lời không còn hiện "Chưa luyện"', async () => {
    const got = await topics();
    assert.deepEqual(got.filter((t) => t.level === 'untested').map((t) => t.topic), []);
    assert.deepEqual(got.map((t) => t.topic), ['Chuẩn hoá']);
  });
  await check('chỉ ra phần yếu nhất, nút Luyện trỏ đúng phần đó', async () => {
    const [t] = await topics();
    assert.match(t.weakest.title, /BCNF/);
    assert.deepEqual([t.weakest.correct, t.weakest.total, t.quiz.total, t.topicId], [0, 7, 14, bcnf]);
  });
  await check('chủ đề chưa ai luyện vẫn hiện "Chưa luyện"', async () => {
    aiTopic('Trigger và bảng inserted', doc('Chapter5_session2.pdf'));
    assert.equal((await topics()).find((t) => t.topic === 'Lập trình T-SQL')?.level, 'untested');
  });
  await check('câu AI soạn theo chủ đề AI tính chung vào chủ đề của môn', async () => {
    const q = id(`INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key) VALUES ('${b.uid}', 'csdl', ${bcnf}, 'generated', 'Câu AI ${STAMP}', '["a","b","c","d"]', 0) RETURNING id`);
    answers(`id = ${q}`, 1, true);
    assert.equal((await topics()).find((t) => t.topic === 'Chuẩn hoá').quiz.total, 15);
  });
  await check('chủ đề trong tài liệu riêng của sinh viên giữ nguyên tên', async () => {
    const own = id(`INSERT INTO document (course_id, owner_id, name, kind, status) VALUES ('csdl', '${b.uid}', 'Ghi chú riêng.pdf', 'course', 'indexed') RETURNING id`);
    aiTopic('Index và tối ưu truy vấn', own);
    assert.ok((await topics()).some((t) => t.topic === 'Index và tối ưu truy vấn' && t.level === 'untested'));
  });
  await check('bài SQL về truy vấn con được tính vào chủ đề "Truy vấn con"', () => {
    assert.equal(psql(`SELECT string_agg(DISTINCT t.name, ',') FROM exercise e JOIN topic t ON t.id = e.topic_id WHERE e.code IN ('ch4-e31', 'ch4-e33', 'ch4-e34', 'ch4-e37')`), 'Truy vấn con');
  });
} finally {
  if (made.length) psql(`DELETE FROM app_user WHERE id IN (${made.map((u) => `'${u}'`).join()})`);
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exitCode = fail ? 1 : 0;
}
