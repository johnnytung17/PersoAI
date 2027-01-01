// Changing the uploaded question bank while it is in use: an edited question is graded as it reads now, and questions added
// while others are being placed in the documents are placed too.
// Starts its own backend (port 4121) with a stand-in AI service, so nothing is spent. Creates its own accounts and deletes only those.
// Run: npm run build && node scripts/bank-edit-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.BANK_EDIT_TEST_PORT) || 4121;
const API = `http://127.0.0.1:${PORT}`;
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
    console.log(`FAIL  ${name}  — ${String(e.message).split('\n').slice(0, 6).join(' ')}`);
  }
}
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const num = (sql) => Number(psql(sql).split('\n')[0]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The stand-in AI: finding passages takes 1.5 s, and `failures` calls in a row fail. */
let failures = 0;
const asked = []; // the texts of each call to /study/place
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    const body = raw ? JSON.parse(raw) : {};
    const send = (status, out) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    if (path === '/study/place') {
      asked.push(body.items.map((x) => x.text));
      const broken = failures > 0 && failures--;
      await sleep(1500);
      return broken ? send(500, {}) : send(200, { places: body.items.map(() => [{ chunk: 'k1', doc: 'bai1.pdf', pages: '1', score: 0.9 }]) });
    }
    if (path === '/study/outline') return send(200, { topics: [{ name: 'Khái niệm', chunks: ['k1'] }], llm: { model: 'stand-in', tokensIn: 1, tokensOut: 1, costUsd: 0 } });
    send(path === '/health' ? 200 : 404, {});
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-bank-edit-0123456789',
    DEMO_TODAY: '2026-11-05', SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '',
  },
  stdio: 'ignore',
});

const users = [];
async function student(name) {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(100_000) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const email = `bank-edit-${name}-${STAMP}@example.test`;
  const uid = (await call('POST', '/auth/register', { email, password: 'matkhau-thu-123', displayName: name, consent: true })).json?.user?.id;
  assert.ok(uid, `không tạo được tài khoản ${name}`);
  users.push(uid);
  return { uid, call };
}
const OPTIONS = ['Phương án một', 'Phương án hai', 'Phương án ba', 'Phương án bốn'];
/** A student with a course of their own that has one indexed document. */
async function withCourse(name) {
  const s = await student(name);
  s.course = (await s.call('POST', '/courses', { name: 'Lập trình Python' })).json.id;
  psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${s.uid}', '${s.course}', 'bai1.pdf', 'course', 'indexed')`);
  s.upload = async (...stems) => {
    const r = await s.call('POST', '/study/bank', { course: s.course, filename: 'bank.json', content: JSON.stringify(stems.map((stem) => ({ stem, options: OPTIONS, key: 0 }))) });
    assert.ok(r.status < 300 && r.json.added === stems.length, JSON.stringify(r.json));
  };
  s.ids = () => psql(`SELECT id FROM quiz_item WHERE user_id = '${s.uid}' ORDER BY id`).split('\n').map(Number);
  s.placement = async () => (await s.call('GET', `/study/overview?course=${s.course}`)).json.placement;
  s.settled = async () => {
    for (let i = 0; i < 60; i++) {
      const p = await s.placement();
      if (!p.running) return p;
      await sleep(250);
    }
    throw new Error('việc xếp câu không dừng');
  };
  s.check = (itemId, choice) => s.call('POST', '/quiz/check', { itemId, choice });
  s.edit = (id, change) => s.call('PATCH', `/study/bank/${id}`, { stem: `Câu hỏi đã sửa số ${id} là gì?`, options: OPTIONS, key: 0, ...change });
  s.finish = (...answers) => s.call('POST', '/study/finish', { course: s.course, answers: answers.map(([itemId, choice]) => ({ itemId, choice })) });
  return s;
}

try {
  for (let i = 0; ; i++) {
    if (await fetch(`${API}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100 || server.exitCode !== null) throw new Error(`Backend thử không khởi động được ở cổng ${PORT}.`);
    await sleep(200);
  }

  /* ---------------- B99: a question edited after it was answered ---------------- */
  const a = await withCourse('an');
  await a.upload('Câu một hỏi về điều gì?', 'Câu hai hỏi về điều gì?', 'Câu ba hỏi về điều gì?', 'Câu bốn hỏi về điều gì?', 'Câu năm hỏi về điều gì?');
  await a.settled();
  const [q1, q2, q3, q4, q5] = a.ids();
  await check('B99 sửa đáp án rồi trả lời lại: chấm theo câu đã sửa', async () => {
    assert.equal((await a.check(q1, 1)).json.correct, false);
    assert.equal((await a.edit(q1, { key: 1 })).status, 200);
    const r = (await a.check(q1, 1)).json;
    assert.deepEqual([r.choice, r.correct], [1, true]);
  });
  await check('B99 chọn khác lần trước sau khi sửa: lưu lựa chọn mới', async () => {
    assert.equal((await a.check(q2, 0)).json.correct, true);
    await a.edit(q2, { key: 2 });
    const r = (await a.check(q2, 2)).json;
    assert.deepEqual([r.choice, r.correct], [2, true]);
    const f = await a.finish([q2, 2]);
    assert.deepEqual([f.json.correct, f.json.wrong], [1, 0], JSON.stringify(f.json));
  });
  await check('B99 không sửa câu thì lựa chọn đầu vẫn được giữ', async () => {
    await a.check(q3, 1);
    assert.equal((await a.check(q3, 0)).json.choice, 1);
    await a.check(q2, 1);
    assert.equal((await a.check(q2, 1)).json.choice, 2, 'câu đã sửa cũng phải khoá lại sau khi trả lời');
  });
  await check('B99 chỉ đổi chương thì lựa chọn đầu vẫn được giữ', async () => {
    const r = await a.edit(q3, { stem: 'Câu ba hỏi về điều gì?', chapter: 'Chương 3' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await a.check(q3, 0)).json.choice, 1);
  });
  await check('B99 bài đã lưu, sửa câu rồi làm lại trong ngày: lưu kết quả mới', async () => {
    await a.check(q4, 1);
    assert.equal((await a.finish([q4, 1])).json.wrong, 1);
    await sleep(20);
    await a.edit(q4, { key: 1 });
    assert.equal((await a.check(q4, 1)).json.correct, true);
    const f = await a.finish([q4, 1]);
    assert.deepEqual([f.status < 300, f.json.correct], [true, 1], JSON.stringify(f.json));
    const again = await a.finish([q4, 1]);
    assert.equal(again.json.correct, 1, JSON.stringify(again.json));
    assert.equal(num(`SELECT COUNT(*) FROM quiz_attempt WHERE item_id = ${q4}`), 2, 'gửi lại không được tính thêm');
  });
  await check('B99 sửa câu không làm mất ngày học đã tính', async () => {
    const s = await withCourse('chuoi');
    await s.upload('Câu chuỗi ngày hỏi gì?');
    const [id] = s.ids();
    await s.check(id, 1);
    await s.edit(id, { key: 1 });
    assert.equal(num(`SELECT COUNT(*) FROM quiz_check WHERE user_id = '${s.uid}'`), 1);
  });
  await check('B99 câu chưa sửa: nộp lại trong ngày không tính hai lần', async () => {
    await a.check(q5, 0);
    await a.finish([q5, 0]);
    const f = await a.finish([q5, 0], [q3, 1]);
    assert.equal(f.status < 300, true, JSON.stringify(f.json));
    assert.equal(num(`SELECT COUNT(*) FROM quiz_attempt WHERE item_id = ${q5}`), 1);
  });

  /* ---------------- B100: questions that arrive while others are being placed ---------------- */
  const b = await withCourse('binh');
  await check('B100 tải thêm câu lúc đang xếp: câu mới cũng được xếp', async () => {
    await b.upload('Lượt một hỏi về điều gì?');
    await sleep(400);
    await b.upload('Lượt hai hỏi về điều gì?');
    await b.upload('Lượt ba hỏi về điều gì?');
    const p = await b.settled();
    assert.deepEqual([p.placed, p.pending], [3, 0]);
  });
  await check('B100 sửa đáp án lúc đang xếp: xếp theo nội dung mới', async () => {
    const [id] = b.ids();
    const stem = 'Lượt một hỏi về điều gì?';
    await b.edit(id, { stem });
    await sleep(400);
    asked.length = 0;
    await b.edit(id, { stem, key: 3 });
    assert.equal((await b.settled()).pending, 0);
    assert.ok(asked.flat().some((t) => t.includes('Phương án bốn')), JSON.stringify(asked));
  });
  await check('B100 lượt đang chạy bị lỗi: câu tải thêm vẫn được xếp', async () => {
    failures = 1;
    await b.upload('Lượt bốn hỏi về điều gì?');
    await sleep(400);
    await b.upload('Lượt năm hỏi về điều gì?');
    assert.equal((await b.settled()).pending, 0);
  });
  await check('B100 tải thêm câu lúc nút "Xếp câu hỏi" đang chạy', async () => {
    const run = b.call('POST', '/study/bank/place', { course: b.course, again: true });
    await sleep(400);
    await b.upload('Lượt sáu hỏi về điều gì?');
    assert.ok((await run).status < 300);
    const p = await b.settled();
    assert.deepEqual([p.total, p.placed, p.pending], [6, 6, 0]);
  });
  await check('B100 lỗi liên tục thì dừng, không thử mãi', async () => {
    failures = 1;
    asked.length = 0;
    await b.upload('Lượt bảy hỏi về điều gì?');
    assert.equal((await b.settled()).pending, 1);
    assert.equal(asked.length, 1);
  });
} catch (e) {
  fail++;
  console.log(`FAIL  dừng giữa chừng — ${e.stack}`);
} finally {
  server.kill();
  ai.closeAllConnections?.();
  ai.close();
  if (users.length) {
    const ids = users.map((u) => `'${u}'`).join(',');
    psql(`DELETE FROM llm_call_log WHERE user_id IN (${ids}); DELETE FROM document WHERE owner_id IN (${ids}); DELETE FROM quiz_item WHERE user_id IN (${ids}); DELETE FROM app_user WHERE id IN (${ids})`);
  }
}
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
