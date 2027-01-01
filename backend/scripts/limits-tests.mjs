// Several students at once: one of them must not use up the AI, block the SQL practice of the others, or get two copies of
// what was sent twice; and a stopped AI service must not hold up a screen.
// Starts its own backend (port 4120) with a stand-in AI service, so nothing is spent. Creates its own accounts and deletes only those.
// Run: npm run build && node scripts/limits-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.LIMITS_TEST_PORT) || 4120;
const API = `http://127.0.0.1:${PORT}`;
const STAMP = Date.now();
const KEY = 'khoa-thu-cho-limits-tests-0123456789';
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
const num = (sql) => Number(psql(sql).split('\n')[0]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const times = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const count = (list) => JSON.stringify(list.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] ?? 0) + 1 }), {}));

/* The stand-in AI. `mode` 'hang' never answers, like a process that stopped working; 'slow' needs 5 s to find the topic of a lesson. */
let mode = 'ok';
let cost = 0;
const seen = { calls: {}, badKey: 0 };
const llm = () => ({ model: 'stand-in', tokensIn: 1, tokensOut: 1, costUsd: cost });
const draft = [{ date: '2026-11-06', time: '19:00', minutes: 45, title: 'Bài tập mới', output: 'x', criteria: 'y', material: '' }];
const replies = {
  '/llm/json': () => ({ data: { summary: 'Ổn.', comments: [], tasks: draft, narrative: 'Bạn đang học đều.', suggestions: [] }, ...llm() }),
  '/qa': () => ({ answer: 'Trả lời [S1].', refusal: false, sources: [], rankingBefore: [], rankingAfter: [], config: 'stand-in', latencyMs: 1, llm: { called: true, ...llm() } }),
  '/study/place': (body) => ({ places: body.items.map(() => [{ chunk: 'k1', doc: 'bai1.pdf', pages: '1', score: 0.9 }]) }),
  '/study/outline': () => ({ topics: [{ name: 'Biến và kiểu dữ liệu', chunks: ['k1'] }], llm: llm() }),
  '/ingest': () => ({ doc: 'x', chunks: 1, warnings: [] }),
};
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    if (mode === 'hang') return;
    if (path !== '/health' && req.headers['x-ai-key'] !== KEY) seen.badKey++;
    seen.calls[path] = (seen.calls[path] ?? 0) + 1;
    if (path !== '/health') await sleep(mode === 'slow' && path === '/study/place' ? 5000 : 300);
    res.writeHead(replies[path] ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(replies[path]?.(raw ? JSON.parse(raw) : {}) ?? {}));
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));

const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: {
    ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: KEY, AI_SILENT_MS: '6000', AI_USER_DAILY_USD: '0.2', AI_DAILY_USD: '1000',
    DEMO_TODAY: TODAY, SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '',
  },
  stdio: 'ignore',
});

const users = [];
async function student(name, role) {
  let cookie = '';
  const call = async (method, path, body) => {
    const t0 = Date.now();
    const res = await fetch(`${API}/api${path}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(100_000) });
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('persoai_session='));
    if (set) cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null), ms: Date.now() - t0 };
  };
  const email = `limits-${name}-${STAMP}@example.test`;
  const uid = (await call('POST', '/auth/register', { email, password: 'matkhau-thu-123', displayName: name, consent: true, role })).json?.user?.id;
  assert.ok(uid, `không tạo được tài khoản ${name}`);
  users.push(uid);
  return { uid, call, email };
}
/** A goal with a roadmap and the plan of this week, in a course of the student's own. */
async function studying(s, title = 'Buổi 1') {
  const course = (await s.call('POST', '/courses', { name: 'Lập trình Python' })).json.id;
  psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${s.uid}', 1, '{"weekly_budget_min":"600"}', '{}', now()) ON CONFLICT DO NOTHING`);
  const goal = num(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${s.uid}', '${course}', 'Nắm chương 1', '2026-12-31', 'high') RETURNING id`);
  const road = num(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES (${goal}, 1, 'active', '${WEEK}', '2026-12-31') RETURNING id`);
  psql(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method, topic) VALUES (${road}, 1, '${WEEK}', 240, 'Ghi chú', 'Tự giải thích', 'Khái niệm')`);
  const plan = num(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES (${goal}, 1, 'active', '${WEEK}', 600) RETURNING id`);
  const task = num(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion) VALUES (${plan}, '${TODAY}', '19:00', 30, '${title}', 'x', 'y') RETURNING id`);
  return { course, goal, plan, task };
}

try {
  for (let i = 0; ; i++) {
    if (await fetch(`${API}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 100 || server.exitCode !== null) throw new Error(`Backend thử không khởi động được ở cổng ${PORT}.`);
    await sleep(200);
  }

  /* ---------------- B18: the same request several times at once ---------------- */
  const a = await student('an');
  await check('B18 thêm một môn 5 lần cùng lúc → 1 môn', async () => {
    const r = await times(5, () => a.call('POST', '/courses', { name: 'Toán rời rạc thử' }));
    assert.equal(num(`SELECT COUNT(*) FROM course WHERE owner_id = '${a.uid}'`), 1, count(r));
    assert.ok(r.every((x) => x.status < 500), count(r));
  });
  const other = (await a.call('GET', '/courses')).json.find((c) => c.name === 'Toán rời rạc thử').id;
  await check('B18 thêm một mục tiêu 6 lần cùng lúc → 1 mục tiêu', async () => {
    const r = await times(6, () => a.call('POST', `/goals?course=${other}`, { output: 'Ôn logic', deadline: '2026-12-01', priority: 'Cao' }));
    assert.equal(num(`SELECT COUNT(*) FROM goal WHERE user_id = '${a.uid}'`), 1, count(r));
    assert.equal(r.filter((x) => x.status < 300).length, 1, count(r));
  });
  await check('B18 tải một file 4 lần cùng lúc → 1 tài liệu', async () => {
    const r = await times(4, () => a.call('POST', `/documents?course=${other}`, { name: 'bai1.txt', kind: 'Tài liệu môn', size: 5, contentB64: 'aGVsbG8=' }));
    assert.equal(num(`SELECT COUNT(*) FROM document WHERE owner_id = '${a.uid}'`), 1, count(r));
    assert.equal(r.filter((x) => x.status < 300).length, 1, count(r));
  });
  const fields = [{ key: 'weekly_budget_min', value: '600', source: 'Bạn nhập' }];
  await check('B18 lưu hồ sơ 6 lần cùng lúc không lỗi 500', async () => {
    const r = await times(6, () => a.call('POST', '/profile', { fields }));
    assert.ok(r.every((x) => x.status < 300), count(r));
  });
  const w = await studying(a);
  await check('B18 sửa một nhiệm vụ 5 lần cùng lúc → 1 bản nháp', async () => {
    const r = await times(5, () => a.call('PUT', `/tasks/${w.task}`, { title: 'Buổi 1 (sửa)', minutes: 40, date: TODAY, time: '19:00' }));
    assert.ok(r.every((x) => x.status < 300), count(r));
    assert.equal(psql(`SELECT string_agg(version || ':' || status, ',' ORDER BY version) FROM plan WHERE goal_id = ${w.goal}`), '1:active,2:draft');
  });
  await check('B18 thêm 30 phút quỹ giờ 4 lần cùng lúc → đủ 120 phút', async () => {
    const r = await times(4, () => a.call('POST', `/plan/budget?course=${w.course}`, { extra: 30, minutes: 30 }));
    assert.ok(r.every((x) => x.status < 300), count(r));
    assert.equal(num(`SELECT minutes FROM week_budget WHERE user_id = '${a.uid}'`), 720);
  });
  await check('B18 bấm "Soạn kế hoạch" 5 lần cùng lúc → AI soạn 1 lần', async () => {
    seen.calls['/llm/json'] = 0;
    const r = await times(5, () => a.call('POST', `/plan/generate?course=${w.course}`, {}));
    assert.ok(r.every((x) => x.status < 300), count(r));
    assert.equal(seen.calls['/llm/json'], 1);
    assert.equal(num(`SELECT COUNT(*) FROM plan WHERE goal_id = ${w.goal} AND status = 'draft'`), 1);
  });
  await check('B18 hẹn làm bù 3 lần cùng lúc → 1 buổi', async () => {
    const missed = num(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, status, miss_reason) VALUES (${w.plan}, '2026-11-03', '19:00', 30, 'Buổi lỡ', 'x', 'y', 'skipped', 'busy') RETURNING id`);
    const r = await times(3, () => a.call('POST', `/tasks/${missed}/makeup`, { date: '2026-11-07' }));
    assert.equal(num(`SELECT COUNT(*) FROM task WHERE makeup_of = ${missed}`), 1, `${count(r)} ${r[0].json?.message ?? ''}`);
  });
  await check('B18 mentor nhắc 6 lần cùng lúc → tối đa 3', async () => {
    const m = await student('mentor');
    psql(`UPDATE app_user SET role = 'mentor' WHERE id = '${m.uid}'; INSERT INTO mentor_link (mentor_id, student_id, status) VALUES ('${m.uid}', '${a.uid}', 'accepted')`);
    const r = await times(6, () => m.call('POST', `/mentor/students/${a.uid}/nudge`, { message: 'Học nhé' }));
    assert.equal(num(`SELECT COUNT(*) FROM notification WHERE user_id = '${a.uid}' AND kind = 'mentor_nudge'`), 3, count(r));
  });

  /* ---------------- B44: many writes at once ---------------- */
  await check('B44 20 nhật ký khác nhau cùng lúc đều lưu được', async () => {
    const r = await times(20, (i) => a.call('POST', '/logs', { taskId: w.task, status: 'Đang làm', minutes: 5 + i, note: `lần ${i}` }));
    assert.ok(r.every((x) => x.status < 300), count(r));
    assert.equal(num(`SELECT COUNT(*) FROM study_log WHERE user_id = '${a.uid}'`), 20);
  });
  await check('B44 14 người nhận gợi ý báo cáo cùng lúc đều được', async () => {
    const all = [];
    for (let i = 0; i < 14; i++) {
      const s = await student(`goi-y-${i}`);
      const p = await studying(s);
      const report = num(`INSERT INTO report (user_id, course_id, period_start, period_end, plan_id, narrative) VALUES ('${s.uid}', '${p.course}', '${WEEK}', '2026-11-08', ${p.plan}, 'x') RETURNING id`);
      const change = { taskId: p.task, minutes: 20 };
      const id = num(`INSERT INTO suggestion (report_id, title, reason, evidence_ids, diff, target, base_version_id) VALUES (${report}, 'Giảm', 'x', '{}', '${JSON.stringify({ from: 'a', to: 'b', change })}', 'plan', ${p.plan}) RETURNING id`);
      all.push(() => s.call('POST', `/suggestions/${id}/decision`, { decision: 'accepted' }));
    }
    const r = await Promise.all(all.map((go) => go()));
    assert.ok(r.every((x) => x.status < 300 && x.json.status === 'accepted'), `${count(r)} ${JSON.stringify(r.find((x) => x.status >= 300)?.json ?? r[0].json)}`);
  });

  /* ---------------- B43: limits on the AI per student ---------------- */
  const code = num(`SELECT id FROM code_exercise ORDER BY id LIMIT 1`) || (await a.call('GET', `/practice/code/exercises?task=${w.task}`), num(`SELECT id FROM code_exercise ORDER BY id LIMIT 1`));
  const b = await student('binh');
  await check('B43 20 lần nhờ nhận xét code cùng lúc → 10 lần được nhận', async () => {
    const r = await times(20, () => b.call('POST', '/practice/code/review', { exerciseId: code, language: 'python', source: 'print(1)' }));
    assert.equal(r.filter((x) => x.status === 200).length, 10, count(r));
    assert.equal(r.filter((x) => x.status === 429).length, 10, count(r));
  });
  await studying(b);
  const ask = (s, i = 0) => s.call('POST', '/qa/ask', { question: `Biến là gì ${i}?` });
  await check('B43 một người gửi 12 câu chat cùng lúc: có câu phải đợi, người khác vẫn hỏi được', async () => {
    seen.calls['/qa'] = 0;
    const [r, mine] = await Promise.all([times(12, (i) => ask(b, i)), ask(a)]);
    assert.ok(seen.calls['/qa'] <= 4, `AI nhận ${seen.calls['/qa']} câu`);
    assert.ok(r.every((x) => x.status === 200), count(r));
    assert.equal(mine.json.refusal, false);
  });
  await check('B43 hết 100 câu chat trong 24 giờ thì báo rõ, không gọi AI', async () => {
    psql(`INSERT INTO llm_call_log (user_id, purpose, cost_usd) SELECT '${b.uid}', 'qa', 0 FROM generate_series(1, 100)`);
    seen.calls['/qa'] = 0;
    const r = await ask(b);
    assert.equal(r.json.aiFailed, 'budget', JSON.stringify(r.json).slice(0, 200));
    assert.match(r.json.answer, /100 câu/);
    assert.equal(seen.calls['/qa'], 0);
  });
  const c = await student('chi');
  const cw = await studying(c);
  await check('B43 một người dùng hết phần chi phí trong ngày: bị chặn, người khác không bị', async () => {
    psql(`INSERT INTO llm_call_log (user_id, purpose, cost_usd) VALUES ('${c.uid}', 'quiz_generate', 0.21)`);
    const r = await c.call('POST', `/plan/generate?course=${cw.course}`, {});
    assert.equal(r.status, 429, JSON.stringify(r.json));
    assert.equal((await ask(c)).json.aiFailed, 'budget');
    assert.equal((await ask(a)).json.refusal, false);
  });
  await check('B43 quá 24 giờ thì dùng lại được', async () => {
    psql(`UPDATE llm_call_log SET created_at = now() - interval '25 hours' WHERE user_id = '${c.uid}'`);
    assert.equal((await ask(c)).json.refusal, false);
  });
  await check('B43 gửi dồn dập khi gần hết phần chi phí: không vượt quá nhiều', async () => {
    cost = 0.02;
    psql(`INSERT INTO llm_call_log (user_id, purpose, cost_usd) VALUES ('${c.uid}', 'quiz_generate', 0.19)`);
    for (let i = 0; i < 4; i++) await times(4, (k) => ask(c, k));
    cost = 0;
    const spent = Number(psql(`SELECT SUM(cost_usd) FROM llm_call_log WHERE user_id = '${c.uid}' AND created_at > now() - interval '1 day'`));
    assert.ok(spent < 0.26, `đã dùng $${spent}`);
  });
  await check('B42 backend gửi khoá chung trong mọi lời gọi sang dịch vụ AI', async () => assert.equal(seen.badKey, 0));

  /* ---------------- B105, B106: SQL practice ---------------- */
  const sql = (s, text) => s.call('POST', '/practice/run', { exerciseId: sqlId, sql: text });
  await a.call('POST', '/courses', { name: 'Cơ sở dữ liệu' });
  await b.call('POST', '/courses', { name: 'Cơ sở dữ liệu' });
  const listed = (await a.call('GET', '/practice/exercises')).json;
  const sqlId = Number((listed.exercises ?? listed.items ?? listed)[0].id);
  await sql(a, 'SELECT 1');
  for (const [name, text] of [
    ['array_fill', 'SELECT array_length(array_fill(1, ARRAY[100000000]), 1)'],
    ['"array_fill"', 'SELECT array_length("array_fill"(1, ARRAY[100000000]), 1)'],
  ])
    await check(`B105 ${name} bị chặn`, async () => {
      const r = await sql(a, text);
      assert.equal(r.json.blocked, true, JSON.stringify(r.json));
    });
  const bomb = "WITH RECURSIVE t(x, n) AS (SELECT CAST('aaaaaaaaaaaaaaaa' AS text), 1 UNION ALL SELECT x || x, n + 1 FROM t WHERE n < 26) SELECT MAX(length(x)) FROM t";
  await check('B105 câu dùng quá nhiều bộ nhớ chỉ tự lỗi, CSDL vẫn chạy', async () => {
    const before = psql('SELECT pg_postmaster_start_time()');
    const r = await sql(a, bomb);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.kind, 'error', JSON.stringify(r.json).slice(0, 200));
    assert.match(r.json.message, /bộ nhớ|quá 2 giây/);
    assert.equal(psql('SELECT pg_postmaster_start_time()'), before);
    assert.equal((await sql(b, 'SELECT 1 AS x')).json.kind, 'rows');
  });
  await check('B106 một người chạy dồn 12 câu chậm: 6 câu đơn giản của người khác đều chạy được', async () => {
    const slow = 'SELECT COUNT(*) FROM diem a, diem b, diem c, diem d, diem e, diem f, diem g';
    let on = true;
    const busy = times(12, async () => {
      while (on) if ((await sql(a, slow)).status === 429) await sleep(50);
    });
    await sleep(500);
    const r = [];
    for (let i = 0; i < 6; i++) r.push(await sql(b, 'SELECT 1 AS x'));
    on = false;
    await busy;
    assert.ok(r.every((x) => x.status === 200 && x.json.kind === 'rows'), count(r));
    assert.ok(Math.max(...r.map((x) => x.ms)) < 1500, `chậm nhất ${Math.max(...r.map((x) => x.ms))} ms`);
  });
  await check('B106 10 người cùng chạy câu chậm: ai cũng nhận câu trả lời, không lỗi 500', async () => {
    const many = [];
    for (let i = 0; i < 10; i++) {
      const s = await student(`sql-${i}`);
      await s.call('POST', '/courses', { name: 'Cơ sở dữ liệu' });
      many.push(s);
    }
    const r = await Promise.all(many.map((s) => sql(s, 'SELECT COUNT(*) FROM diem a, diem b, diem c, diem d, diem e, diem f, diem g')));
    assert.ok(r.every((x) => x.status === 200), count(r));
  });

  /* ---------------- B104: the AI service stops answering ---------------- */
  const d = await student('dung');
  const dw = await studying(d);
  psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${d.uid}', '${dw.course}', 'bai1.pdf', 'course', 'indexed');
    INSERT INTO quiz_item (user_id, course_id, origin, stem, options, key, why_wrong) SELECT '${d.uid}', '${dw.course}', 'generated', 'Câu ' || n, '["a","b","c","d"]', 0, '["x","y","z"]' FROM generate_series(1, 12) n`);
  mode = 'slow';
  await check('B104 tìm chủ đề lâu: câu hỏi có ngay, lần hỏi sau bám theo bài học', async () => {
    const first = await d.call('GET', `/quiz/session?task=${dw.task}`);
    assert.equal(first.json.searching, true);
    assert.ok(first.json.items.length > 0 && first.ms < 5000, `${first.json.items.length} câu, ${first.ms} ms`);
    await sleep(4000);
    const next = await d.call('GET', `/quiz/session?task=${dw.task}`);
    assert.equal(next.json.searching, undefined);
    assert.equal(num(`SELECT COUNT(*) FROM task_topic WHERE task_id = ${dw.task}`), 1);
  });
  mode = 'hang';
  psql(`DELETE FROM task_topic WHERE task_id = ${dw.task}`);
  await check('B104 AI treo: bài cuối buổi mở trong vài giây với câu có sẵn', async () => {
    const r = await d.call('GET', `/quiz/session?task=${dw.task}`);
    assert.equal(r.status, 200);
    assert.ok(r.json.items.length > 0, 'không có câu nào');
    assert.ok(r.ms < 5000, `${r.ms} ms`);
  });
  await check('B104 AI treo: chat và soạn kế hoạch báo lỗi sớm, không đợi hết 90 giây', async () => {
    const [q, p] = await Promise.all([ask(d), d.call('POST', `/plan/generate?course=${dw.course}`, {})]);
    assert.equal(q.json.fallback, true);
    assert.equal(p.status, 503, JSON.stringify(p.json));
    assert.ok(q.ms < 15000 && p.ms < 15000, `chat ${q.ms} ms, kế hoạch ${p.ms} ms`);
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
    psql(`DELETE FROM llm_call_log WHERE user_id IN (${ids}); DELETE FROM report WHERE user_id IN (${ids}); DELETE FROM document WHERE owner_id IN (${ids}); DELETE FROM goal WHERE user_id IN (${ids}); DELETE FROM quiz_item WHERE user_id IN (${ids}); DELETE FROM app_user WHERE id IN (${ids})`);
  }
}
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
