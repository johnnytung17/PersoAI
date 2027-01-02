// A task must not name one chapter and be about another, and a week about chapters must stay inside them, whatever the weak points say.
// The sections are a small copy of the database course. Starts its own backend (port 4129) with a stand-in AI service, so nothing is spent.
// Run: npm run build && node scripts/plan-chapters-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.PLAN_CHAPTERS_TEST_PORT) || 4129;
const API = `http://127.0.0.1:${PORT}/api`;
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

const COURSE = {
  'Chapter2_session1.pdf': ['ER model: entity, strong và weak entity', 'Cardinality và participation'],
  'Chapter2_session2.pdf': ['Các loại khóa', 'Mô hình dữ liệu quan hệ'],
  'Chapter2_session3.pdf': ['Đại số quan hệ và phép chọn σ', 'Cartesian product và inner join'],
  'Chapter3_session1.pdf': ['Phụ thuộc hàm (functional dependency)', 'Bao đóng của tập thuộc tính'],
  'Chapter3_session2.pdf': ['Quá trình chuẩn hóa và dạng chuẩn 1 (1NF)', 'Dạng chuẩn 2 (2NF)', 'Dạng chuẩn 3 (3NF)'],
  'Chapter4_session1.pdf': ['Ràng buộc và CREATE TABLE', 'ALTER, DROP, TRUNCATE và cột tự tăng', 'Thêm dữ liệu với INSERT', 'UPDATE, DELETE, COMMIT và ROLLBACK'],
  'Chapter4_session2.pdf': ['SELECT cơ bản, so sánh, cột tính toán', 'GROUP BY, HAVING và thứ tự xử lý'],
  'Chapter4_session3.pdf': ['Subquery nhiều giá trị: IN, ANY, ALL', 'Inner join, alias và self join', 'Outer join và cross join'],
  'Chapter5_session2.pdf': ['Viết DML trigger: AFTER và INSTEAD OF'],
};
const docs = Object.keys(COURSE).map((name, i) => ({ id: i + 1, name }));
const sections = docs.flatMap((d) => COURSE[d.name].map((title) => ({ documentId: d.id, doc: d.name, title, text: '' })));
const task = (title, material = '', minutes = 60, date = '2026-11-10') => ({ date, time: '19:00', minutes, title, output: '5 bài', criteria: 'đúng', material });
const lib = () => require('../dist/plan/plan-chapters.js');

/* ---------- The rules on their own ---------- */
await check('a title with the wrong chapter gets the right one, with its session and file', () => {
  const [a, b] = lib().rightChapters([task('Luyện JOIN qua bài tập Chương 3 session 2', 'Chapter3_session2.pdf'), task('Đọc chương 4 về chuẩn hoá 3NF', 'Chapter4_session2.pdf')], [3, 4], sections, docs);
  assert.deepEqual([a.title, a.material], ['Luyện JOIN qua bài tập Chương 4 session 3', 'Chapter4_session3.pdf']);
  assert.deepEqual([b.title, b.material], ['Đọc chương 3 về chuẩn hoá 3NF', 'Chapter3_session2.pdf']);
});
await check('right, unclear and mixed titles stay as they are', () => {
  for (const t of ['Ôn chương 4: JOIN nhiều bảng', 'Chương 2: phép kết trong đại số quan hệ', 'Làm 15 bài tự kiểm tra chương 3', 'Ôn chương 3 và chương 4: JOIN', 'Chương 3: chuẩn hoá và JOIN', 'Ôn JOIN', 'Chương 9: JOIN'])
    assert.equal(lib().rightChapters([task(t)], [], sections, docs)[0].title, t);
});
await check('a task is not moved out of the chapters of its milestone', () => assert.equal(lib().rightChapters([task('Chương 3: luyện JOIN')], [3], sections, docs)[0].title, 'Chương 3: luyện JOIN'));
await check('a file nobody has split into topics is not judged', () => assert.equal(lib().wrongChapter('Chương 6: luyện JOIN', sections, [...docs, { id: 99, name: 'Chapter6.pdf' }]), null));
await check('weak points of other chapters wait for their week; those without a known subject stay', () => {
  const files = ['Chapter3_session1.pdf', 'Chapter3_session2.pdf'];
  assert.deepEqual(lib().weakInside(['JOIN', 'chuẩn hoá', 'hay quên bài', 'GROUP BY'], files, sections), ['chuẩn hoá', 'hay quên bài']);
  assert.deepEqual(lib().weakInside(['JOIN'], null, sections), ['JOIN']);
});
await check('a subject the milestone names itself is not outside it', () => {
  const cover = [{ chapter: 3, files: ['Chapter3_session1.pdf', 'Chapter3_session2.pdf'] }];
  const list = [task('Luyện JOIN'), task('Ôn 3NF')];
  const out = (text) => lib().outsideMilestone(list, lib().milestoneFiles(text, cover, sections), cover, sections);
  assert.match(out('Ôn chương 3')[0], /ngoài chương 3.*"Luyện JOIN"$/);
  assert.deepEqual(out('Ôn chương 3 và luyện JOIN'), []);
});

await check('the tasks of the week are shared between the chapters: one each, more where a weak point is', () => {
  const cover = [2, 3, 4].map((chapter) => ({ chapter, files: docs.filter((d) => d.name.startsWith(`Chapter${chapter}`)).map((d) => d.name) }));
  const share = (taskCount, weak = []) => {
    const slots = lib().weekSlots(cover, { taskCount, minutesPerTask: 45 }, weak, sections);
    assert.deepEqual(slots.map((s) => s.chapter), slots.map((s) => s.chapter).sort());
    return [2, 3, 4].map((n) => slots.filter((s) => s.chapter === n).length);
  };
  assert.deepEqual(share(3), [1, 1, 1]);
  assert.deepEqual(share(2), [1, 1, 1]);
  assert.deepEqual(share(4, ['chuẩn hoá']), [1, 2, 1]);
  assert.deepEqual(share(5), [2, 1, 2]);
  assert.deepEqual(share(7, ['GROUP BY']), [2, 2, 3]);
});

await check('DDL and DML are the commands of chapter 4; a DML trigger is chapter 5', () => {
  const taught = (t) => require('../dist/lessons/section-match.js').taughtIn(t, sections).map((s) => s.docs[0]);
  assert.deepEqual(taught('Viết SQL DDL, DML'), ['Chapter4_session1.pdf', 'Chapter4_session1.pdf']);
  assert.deepEqual(taught('Viết DML trigger'), ['Chapter5_session2.pdf']);
});
await check('a chapter is not added at the cost of another one', () => {
  const cover = [{ chapter: 2, files: ['Chapter2_session1.pdf'] }, { chapter: 3, files: ['Chapter3_session1.pdf'] }];
  const uncovered = (list) => cover.map((c) => c.chapter).filter((n) => !list.some((t) => t.material.includes(`Chapter${n}`)));
  const one = [task('Ôn ER', 'Chapter2_session1.pdf')];
  assert.deepEqual(lib().addMissing(one, cover, uncovered, [], sections), { tasks: one, added: [] });
  const two = lib().addMissing([...one, ...one], cover, uncovered, [], sections);
  assert.deepEqual([two.added, two.tasks[1].material, two.tasks[1].minutes], [[3], 'Chapter3_session1.pdf', 60]);
});

/* ---------- The app with a stand-in AI ---------- */
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const id = (sql) => Number(psql(sql).split('\n')[0]);
const drafts = [];
const asked = [];
const ai = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let out = req.url === '/health' ? {} : null;
    if (req.url === '/llm/json' && raw.includes('targetMinutes')) {
      const { user } = JSON.parse(raw);
      asked.push(JSON.parse(user.match(/<data>\n([\s\S]*)\n<\/data>/)[1]));
      out = { data: { tasks: drafts.length > 1 ? drafts.shift() : drafts[0] }, model: 'stand-in', usage: {} };
    }
    res.writeHead(out ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(out ?? {}));
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: { ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-plan-chapters-0123456789', DEMO_TODAY: '2026-11-09', SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '' },
  stdio: 'ignore',
});
for (let i = 0; i < 100; i++) {
  if ((await fetch(`${API}/health`).catch(() => null))?.ok) break;
  await new Promise((r) => setTimeout(r, 200));
}
const email = `planch-${STAMP}@example.test`;
let cookie = '';
const call = async (path, body) => {
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { Connection: 'close', 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
  if (!cookie) cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return { status: r.status, data: await r.json().catch(() => null) };
};
try {
  await call('/auth/register', { email, password: 'matkhau-thu-123', displayName: 'Plan Chapters', consent: true });
  const uid = psql(`SELECT id FROM app_user WHERE email = '${email}'`);
  const course = (await call('/courses', { name: `Môn thử chương ${STAMP}` })).data.id;
  psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${uid}', 1, '{"weekly_budget_min":"360","session_length_min":"60","preferred_times":"Tối","weaknesses":"JOIN, chuẩn hoá"}', '{}', now())`);
  for (const [name, titles] of Object.entries(COURSE)) {
    const d = id(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uid}', '${course}', '${name}', 'course', 'indexed') RETURNING id`);
    for (const t of titles) psql(`WITH t AS (INSERT INTO topic (course_id, owner_id, name, source) VALUES ('${course}', '${uid}', '${t}', 'generated') RETURNING id) INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) SELECT '${uid}', id, ${d}, '{}' FROM t`);
  }
  const goal = id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${course}', 'Thi cuối kỳ', '2026-12-31', 'high') RETURNING id`);
  const road = id(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES (${goal}, 1, 'active', '2026-11-09', '2026-12-31') RETURNING id`);
  const ms = id(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method, topic) VALUES (${road}, 1, '2026-11-09', 120, 'Ghi chú', 'đúng 6/8', 'x') RETURNING id`);
  const plan = async (topic, ...list) => {
    psql(`UPDATE milestone SET topic = '${topic}' WHERE id = ${ms}`);
    drafts.splice(0, drafts.length, ...list);
    asked.length = 0;
    const r = await call(`/plan/generate?course=${course}`, {});
    assert.ok(r.status < 300, `HTTP ${r.status} ${JSON.stringify(r.data)}`);
    return { note: r.data.versions[0].note, titles: r.data.days.flatMap((d) => d.tasks.map((t) => t.title)) };
  };
  const er = task('Ôn chương 2: mô hình ER', 'Chapter2_session1.pdf', 60, '2026-11-10');
  const nf = task('Ôn chương 3: chuẩn hoá 3NF', 'Chapter3_session2.pdf', 60, '2026-11-12');

  await check('a week about chapters 2 and 3: the AI gets what they teach, and only the weak point inside them', async () => {
    await plan('Ôn chương 2 và chương 3', [er, nf]);
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0].mustCover.map((c) => c.chapter), [2, 3]);
    assert.deepEqual(asked[0].slots.map((s) => [s.chapter, s.minutes]), [[2, 60], [3, 60]]);
    assert.deepEqual(Object.keys(asked[0].documentTopics).sort(), ['Chapter2_session1.pdf', 'Chapter2_session2.pdf', 'Chapter2_session3.pdf', 'Chapter3_session1.pdf', 'Chapter3_session2.pdf']);
    assert.match(asked[0].weaknesses, /chuẩn hoá/);
  });
  await check('an AI that leaves a chapter out is given the outline once, then code adds the chapter and says so', async () => {
    const r = await plan('Ôn chương 2 và chương 3', [er, task('Luyện JOIN trong đại số quan hệ', 'Chapter2_session3.pdf', 60, '2026-11-12')]);
    assert.equal(asked.length, 2);
    assert.match(JSON.stringify(asked[1].problems), /nhiệm vụ 2 là chương 3/);
    assert.equal(r.titles[0], er.title);
    assert.match(r.titles[1], /^Ôn chương 3: /);
    assert.match(r.note, /AI bỏ sót chương 3, code đã thêm/);
    assert.ok(!/chưa có nhiệm vụ/.test(r.note), r.note);
  });
  await check('chapter 3 alone: the weak point JOIN is left out', async () => {
    await plan('Ôn chương 3', [nf]);
    assert.equal(asked[0].weaknesses, 'chuẩn hoá');
  });
  await check('a task outside the chapters is sent back once, and the better draft is used', async () => {
    const r = await plan('Ôn chương 3', [task('Luyện GROUP BY', 'Chapter4_session2.pdf'), nf], [nf]);
    assert.equal(asked.length, 2);
    assert.match(JSON.stringify(asked[1].problems), /ngoài chương 3.*Luyện GROUP BY/);
    assert.deepEqual(r.titles, [nf.title]);
  });
  await check('an AI that keeps the wrong chapter: code corrects the title, and both chapters are covered', async () => {
    const r = await plan('Ôn chương 3 và chương 4', [task('Luyện JOIN, chương 3 session 2', 'Chapter3_session2.pdf'), task('Đọc chương 4 về chuẩn hoá', 'Chapter4_session2.pdf', 60, '2026-11-12')]);
    assert.equal(asked.length, 2);
    assert.match(JSON.stringify(asked[1].problems), /thuộc chương 4/);
    assert.deepEqual(r.titles, ['Luyện JOIN, chương 4 session 3', 'Đọc chương 3 về chuẩn hoá']);
    assert.ok(!/chưa có nhiệm vụ/.test(r.note), r.note);
  });
  await check('a roadmap week that names the wrong chapter: the plan follows the subject', async () => {
    await plan('Chương 3: LEFT JOIN và RIGHT JOIN', [task('Luyện INNER JOIN', 'Chapter4_session3.pdf')]);
    assert.equal(asked[0].milestone.topic, 'Chương 4: LEFT JOIN và RIGHT JOIN');
    assert.deepEqual(asked[0].mustCover.map((c) => c.chapter), [4]);
  });
  await check('a week about a subject keeps every weak point', async () => {
    await plan('Luyện JOIN', [task('Luyện INNER JOIN', 'Chapter4_session3.pdf')]);
    assert.equal(asked[0].mustCover, undefined);
    assert.equal(asked[0].weaknesses, 'JOIN, chuẩn hoá');
  });
} finally {
  psql(`DELETE FROM app_user WHERE email = '${email}'`);
  server.kill();
  ai.close();
}
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
