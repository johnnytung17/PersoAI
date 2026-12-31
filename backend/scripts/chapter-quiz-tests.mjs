// Mock test over several chapters: tabs per document, the same share of questions per chapter, only the missing ones written.
// Run: npm run build, start the backend with PY_URL=http://localhost:5199 (this script answers there, so no AI is called), then
//      node scripts/chapter-quiz-tests.mjs      (env: API, PGDATABASE, STUB_PORT)
// KEEP=1 stops after the first checks and leaves the account and the stand-in AI up, for a look in the browser.
// It registers a throwaway account (chapter-test-*@example.test) with its own course and deletes both at the end.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const API = process.env.API || 'http://localhost:4000';
const DB = process.env.PGDATABASE || 'persoai';
const STAMP = Date.now();
const COURSE = `ct${STAMP}`;
const { chaptersOf, chapterDocs, shares } = createRequire(import.meta.url)('../dist/quiz/chapters.js');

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
const psql = (sql) => execFileSync('docker', ['exec', 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB, '-At', '-c', sql], { encoding: 'utf8' }).trim();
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

/** Stands in for ai-service: writes `n` questions from whichever document the passages belong to. */
const docNames = new Map(); // chunk id → document name
const asked = []; // { doc, n }
let made = 0;
const stub = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    let out = { documents: [], raw_only: [] };
    if (req.url === '/study/quiz') {
      const target = body.targets[0];
      const doc = docNames.get(target.chunks[0]);
      asked.push({ doc, n: body.n });
      out = {
        items: Array.from({ length: body.n }, () => ({
          topic: target.topic,
          skill: 'remember',
          stem: `Câu AI ${++made}`,
          options: ['a', 'b', 'c', 'd'],
          key: 0,
          hint: 'h',
          whyCorrect: 'w',
          whyWrong: ['x', 'y', 'z'],
          source: { doc, pages: 'tr.1', page: 1, quote: 'q' },
        })),
        dropped: {},
      };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
  });
});

await check('đọc số chương trong tiêu đề', () => {
  assert.deepEqual(chaptersOf('Làm đề thi thử tổng hợp chương 1, 2, 3 (30 câu)'), [1, 2, 3]);
  assert.deepEqual(chaptersOf('Ôn chương 1-3'), [1, 2, 3]);
  assert.deepEqual(chaptersOf('Trắc nghiệm chương 2 và chương 4'), [2, 4]);
  assert.deepEqual(chaptersOf('Đọc chương 2, 30 câu'), []);
  assert.deepEqual(chaptersOf('Đọc chương 3'), []);
});
await check('ghép chương với tên file, file tên đúng được ưu tiên', () => {
  const docs = [{ id: 1, name: 'Chương 2 LKHH.pdf' }, { id: 2, name: 'Chuong 1.pdf' }, { id: 3, name: 'Chuong 2.pdf' }];
  const r = chapterDocs([1, 2, 3], docs);
  assert.deepEqual([r.found.map((d) => d.id), r.missing], [[2, 3], [3]]);
  assert.deepEqual(shares(30, 3), [10, 10, 10]);
  assert.deepEqual(shares(10, 3), [4, 3, 3]);
});

await new Promise((done) => stub.listen(Number(process.env.STUB_PORT) || 5199, done));
const reg = await call('POST', '/auth/register', { email: `chapter-test-${STAMP}@example.test`, password: 'matkhau-thu-123', displayName: 'Thử', consent: true });
const uid = reg.json?.user?.id;
assert.ok(uid, 'không tạo được tài khoản thử');
try {
  psql(`INSERT INTO course (id, code, name, owner_id) VALUES ('${COURSE}', 'HOA101', 'Hoá thử', '${uid}')`);
  const docs = {};
  const topics = {};
  for (const n of [1, 2, 3]) {
    docs[n] = Number(one(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uid}', '${COURSE}', 'Chuong ${n}.pdf', 'course', 'indexed') RETURNING id`));
    topics[n] = Number(one(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ('${COURSE}', '${uid}', 'Chủ đề ${n}', 'generated') RETURNING id`));
    psql(`INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) VALUES ('${uid}', ${topics[n]}, ${docs[n]}, ARRAY['c${docs[n]}'])`);
    docNames.set(`c${docs[n]}`, `Chuong ${n}.pdf`);
  }
  // 13 generated questions of chapter 1, 16 of chapter 2 (11 of them uploaded by the student), none of chapter 3.
  const add = (n, origin, count) => {
    const src = JSON.stringify({ documentId: docs[n], doc: `Chuong ${n}.pdf`, pages: 'tr.1', page: 1, quote: 'q' });
    psql(`INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key, ${origin === 'provided' ? 'place' : 'source'})
          SELECT '${uid}', '${COURSE}', ${topics[n]}, '${origin}', 'Câu ${origin} ${n}-' || i, '["a","b","c","d"]', 0, '${src}' FROM generate_series(1, ${count}) i`);
  };
  add(1, 'generated', 13);
  add(2, 'generated', 5);
  add(2, 'provided', 11);
  const goal = one(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', '${COURSE}', 'Thử', '2027-01-30', 'high') RETURNING id`);
  const plan = one(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '2026-12-28', 300) RETURNING id`);
  const mkTask = (title) => Number(one(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, material) VALUES (${plan}, '2026-12-31', 45, '${title}', 'x', 'Đạt ≥ 27/30 câu', 'Chuong 2.pdf') RETURNING id`));
  const task = mkTask('Làm đề thi thử tổng hợp chương 1, 2, 3 (30 câu)');
  const session = async () => (await call('GET', `/quiz/session?task=${task}`)).json;
  const chapterOf = (id) => Number(one(`SELECT substring(COALESCE(source->>'doc', place->>'doc') from '\\d') FROM quiz_item WHERE id = ${Number(id)}`));
  const answer = async (items) => (await call('POST', '/quiz/finish', { taskId: task, kind: 'end_of_session', answers: items.map((i) => ({ itemId: Number(i.id), choice: 0 })) })).status;

  const first = await session();
  await check('30 câu, mỗi chương 10, mới có 20 (chương 3 chưa có câu)', () => {
    assert.equal(first.want, 30);
    assert.deepEqual(first.chapters.list.map((c) => [c.quota, c.have]), [[10, 10], [10, 10], [10, 0]]);
    assert.equal(first.items.length, 20);
    assert.equal(first.canGenerate, true);
    assert.deepEqual(first.goal, { need: 27, total: 30 });
  });
  await check('câu sinh viên tải lên được lấy trước', () => {
    const provided = first.items.filter((i) => one(`SELECT origin FROM quiz_item WHERE id = ${Number(i.id)}`) === 'provided');
    assert.equal(provided.length, 10);
  });
  if (process.env.KEEP) {
    console.log(`KEEP chapter-test-${STAMP}@example.test`);
    await new Promise(() => {}); // hold the account and the stand-in AI for a look in the browser
  }
  await check('nộp 20 câu rồi vẫn còn phần thiếu', async () => {
    assert.equal(await answer(first.items), 200);
    const s = await session();
    assert.equal(s.finished, null);
    assert.equal(s.earlier.length, 20);
    assert.equal(s.items.length, 0);
    assert.equal(s.canGenerate, true);
  });
  await check('chỉ soạn 10 câu còn thiếu, từ tài liệu chương 3', async () => {
    const r = await call('POST', '/study/quiz', { taskId: task });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(asked, [{ doc: 'Chuong 3.pdf', n: 10 }]);
    const s = await session();
    assert.equal(s.items.length, 10);
    assert.ok(s.items.every((i) => chapterOf(i.id) === 3));
  });
  await check('làm nốt: kết quả gộp đủ 30 câu', async () => {
    assert.equal(await answer((await session()).items), 200);
    const s = await session();
    assert.equal(s.finished.length, 30);
    assert.equal(s.earlier, null);
    assert.equal((await call('POST', '/study/quiz', { taskId: task })).status, 400);
  });
  await check('đề mới của cùng ba chương: trộn lẫn chương, không câu nào lặp', async () => {
    const other = mkTask('Đề thi thử chương 1, 2, 3 (15 câu)');
    psql(`UPDATE task SET done_criterion = 'x' WHERE id = ${other}`);
    const s = (await call('GET', `/quiz/session?task=${other}`)).json;
    assert.equal(s.want, 15);
    assert.equal(s.items.length, 15);
    assert.equal(new Set(s.items.map((i) => i.id)).size, 15);
    const order = s.items.map((i) => chapterOf(i.id));
    assert.notDeepEqual(order, [...order].sort());
  });
  await check('nhiệm vụ chỉ đọc nhiều chương: có tab, không chia câu', async () => {
    const read = mkTask('Đọc lại chương 1 và 2');
    const s = (await call('GET', `/quiz/session?task=${read}`)).json;
    assert.deepEqual([s.chapters.test, s.chapters.list.map((c) => c.name)], [false, ['Chuong 1.pdf', 'Chuong 2.pdf']]);
  });
  await check('chương không có file được báo, câu chia cho chương còn lại', async () => {
    const miss = mkTask('Đề thi thử chương 1, 4 (8 câu)');
    psql(`UPDATE task SET done_criterion = 'x' WHERE id = ${miss}`);
    const s = (await call('GET', `/quiz/session?task=${miss}`)).json;
    assert.deepEqual([s.chapters.missing, s.chapters.list.map((c) => c.quota), s.items.length], [[4], [8], 8]);
  });
} finally {
  psql(`DELETE FROM app_user WHERE email = 'chapter-test-${STAMP}@example.test'`);
  stub.close();
}
console.log(`Tổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
