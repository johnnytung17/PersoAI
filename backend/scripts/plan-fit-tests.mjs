// A weekly plan must match the minutes of its roadmap milestone; Sunday is a rest day only when the profile says so;
// uploaded PDFs show their page count. Starts its own backend (port 4128) with a stand-in AI service, so nothing is spent.
// Run: npm run build && node scripts/plan-fit-tests.mjs   (PostgreSQL in Docker `persoai-postgres`; DATABASE_URL + DB + DB_CONTAINER for a test database)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const DB = process.env.DB || 'persoai';
const CONTAINER = process.env.DB_CONTAINER || 'persoai-postgres';
const PORT = Number(process.env.PLAN_FIT_TEST_PORT) || 4128;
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
    console.log(`FAIL  ${name}  — ${String(e.message).split('\n').slice(0, 6).join(' ')}`);
  }
}
const psql = (sql) => execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', DB, '-At'], { input: sql, encoding: 'utf8' }).trim();
const id = (sql) => Number(psql(sql).split('\n')[0]);
const sum = (tasks) => tasks.reduce((s, t) => s + t.minutes, 0);

/* ---------- The cutting rule on its own ---------- */
const task = (title, minutes = 60, date = '2026-11-10') => ({ date, time: '19:00', minutes, title, output: '5 bài', criteria: 'đúng', material: '' });
await check('a week longer than its milestone is cut to at most 120%, never below 30 minutes a task', () => {
  const { fitMinutes } = require('../dist/plan/plan-fit.js');
  for (const [minutes, target] of [[[60, 60, 60], 120], [[60, 60, 60, 60, 60], 120], [[90, 90, 90, 70], 110], [[60, 60, 60, 60], 50], [[60, 60], 30]]) {
    const out = fitMinutes(minutes.map((m, i) => task(`Ôn JOIN phần ${i}`, m)), target, 'JOIN');
    assert.ok(sum(out) <= target * 1.2 && out.length && out.every((t) => t.minutes >= 30), `${minutes} → ${out.map((t) => t.minutes)}`);
  }
});
await check('the task outside the milestone topic is the one dropped', () => {
  const { fitMinutes } = require('../dist/plan/plan-fit.js');
  const out = fitMinutes([task('Ôn subquery IN và EXISTS'), task('Chuẩn hoá: tìm khóa'), task('Luyện subquery ANY và ALL')], 60, 'Ôn subquery (IN, EXISTS, ANY/ALL)');
  assert.deepEqual(out.map((t) => t.title), ['Ôn subquery IN và EXISTS', 'Luyện subquery ANY và ALL']);
});
await check('a task of a few minutes becomes 15, and the model is told how many tasks to write', () => {
  const { fitMinutes, tooShort, weekSize } = require('../dist/plan/plan-fit.js');
  const week = [task('A', 60), task('B', 30), task('C', 2)];
  assert.match(tooShort(week), /C \(2 phút\)/);
  assert.deepEqual(fitMinutes(week, 90, '').map((t) => t.minutes), [60, 30, 15]);
  assert.deepEqual(weekSize(120, '60'), { taskCount: 2, minutesPerTask: 60, minutesRange: [96, 144] });
  assert.deepEqual(weekSize(60, '60', 2), { taskCount: 2, minutesPerTask: 30, minutesRange: [48, 72] });
  assert.equal(weekSize(90, null).taskCount, 2);
});
await check('a chapter the milestone names is not dropped', () => {
  const { fitMinutes } = require('../dist/plan/plan-fit.js');
  const out = fitMinutes([task('Đọc chương 1'), task('Làm bài'), task('Đọc chương 2')], 60, 'làm bài', (l) => ['1', '2'].every((c) => l.some((t) => t.title.includes(`chương ${c}`))));
  assert.deepEqual(out.map((t) => t.title), ['Đọc chương 1', 'Đọc chương 2']);
});

/* ---------- The app with a stand-in AI ---------- */
const DAYS = ['2026-11-09', '2026-11-10', '2026-11-12', '2026-11-13'];
const plans = []; // drafts the AI returns, in order; the last one repeats
const asked = [];
const ai = createServer((req, res) => {
  const path = req.url.split('?')[0];
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    let out = path === '/health' ? {} : null;
    if (path === '/llm/json' && raw.includes('targetMinutes')) {
      asked.push(raw);
      const minutes = plans.length > 1 ? plans.shift() : plans[0];
      out = { data: { tasks: minutes.map((m, i) => task(`Luyện JOIN phần ${i + 1}`, m, DAYS[i])) }, model: 'stand-in', usage: {} };
    }
    if (path === '/ingest') out = { doc: body.filename, chunks: 2, ocrPages: 0, pages: 7 };
    if (path === '/doc/info') out = { pages: 12 };
    res.writeHead(out ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(out ?? {}));
  });
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: { ...process.env, PORT: String(PORT), PY_URL: `http://127.0.0.1:${ai.address().port}`, AI_SERVICE_KEY: 'khoa-thu-cho-plan-fit-0123456789', DEMO_TODAY: '2026-11-09', SHARED_DOCS_SYNC: 'off', REMINDER_INTERVAL_MIN: '0', MAIL_USER: '', MAIL_PASS: '' },
  stdio: 'ignore',
});
for (let i = 0; i < 100; i++) {
  if ((await fetch(`${API}/health`).catch(() => null))?.ok) break;
  await new Promise((r) => setTimeout(r, 200));
}
const email = `planfit-${STAMP}@example.test`;
let cookie = '';
const call = async (path, method = 'GET', body) => {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  if (!cookie) cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return { status: r.status, data: await r.json().catch(() => null) };
};
try {
  await call('/auth/register', 'POST', { email, password: 'matkhau-thu-123', displayName: 'Plan Fit', consent: true });
  const uid = psql(`SELECT id FROM app_user WHERE email = '${email}'`);
  psql(`INSERT INTO profile_version (user_id, version, data, origins, confirmed_at) VALUES ('${uid}', 1, '{"weekly_budget_min":"360","session_length_min":"60","preferred_times":"Tối","rest_days":"T7"}', '{}', now())`);
  const goal = id(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${uid}', 'csdl', 'Thi cuối kỳ', '2026-12-31', 'high') RETURNING id`);
  const road = id(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES (${goal}, 1, 'active', '2026-11-09', '2026-12-31') RETURNING id`);
  psql(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output, verify_method, topic) VALUES (${road}, 1, '2026-11-09', 120, '8 bài JOIN', 'đúng 6/8', 'Luyện JOIN')`);
  const draft = async (...list) => {
    plans.splice(0, plans.length, ...list);
    asked.length = 0;
    const r = await call('/plan/generate?course=csdl', 'POST', {});
    assert.ok(r.status < 300, `HTTP ${r.status} ${JSON.stringify(r.data)}`);
    return { ...r.data, minutes: sum(r.data.days.flatMap((d) => d.tasks)) };
  };
  await check('the AI is told the week is too long and its shorter plan is used', async () => {
    const d = await draft([60, 60, 60, 60], [60, 60]);
    assert.equal(asked.length, 2);
    assert.match(asked[1], /nhiều hơn cột mốc 120 phút/);
    assert.equal(d.minutes, 120);
  });
  await check('an AI that keeps a long week is asked once, then code cuts the plan and says so', async () => {
    const d = await draft([60, 60, 60, 60]);
    assert.equal(asked.length, 2);
    assert.ok(d.minutes <= 144, `${d.minutes} phút`);
    assert.match(d.versions[0].note, /rút từ 240 xuống \d+ phút/);
  });
  await check('a week that fits is not asked again', async () => {
    const d = await draft([60, 60]);
    assert.equal(asked.length, 1);
    assert.equal(d.minutes, 120);
  });
  await check('the plan page gets the minutes of the roadmap for the week', async () => assert.equal((await call('/plan/current?course=csdl')).data.plan.target, 120));
  await check('an empty Sunday is a rest day only when the profile says so', async () => {
    const days = (await call('/plan/current?course=csdl')).data.days;
    assert.equal(days[6].rest, undefined);
    assert.equal(days[5].rest, true);
  });
  const pages = async (name) => (await call('/documents?course=csdl')).data.find((d) => d.name === name)?.pages;
  await check('an uploaded PDF shows its number of pages', async () => {
    await call('/documents?course=csdl', 'POST', { name: 'moi.pdf', kind: 'Tài liệu môn', size: 4, contentB64: 'JVBERg==' });
    assert.equal(await pages('moi.pdf'), '7 trang');
  });
  await check('a PDF uploaded before gets its number of pages too', async () => {
    psql(`INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ('${uid}', 'csdl', 'cu.pdf', 'course', 'indexed')`);
    await pages('cu.pdf');
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await pages('cu.pdf'), '12 trang');
  });
} finally {
  psql(`DELETE FROM app_user WHERE email = '${email}'`);
  server.kill();
  ai.close();
}
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
