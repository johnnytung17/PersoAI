// API tests: the week budget shared by two courses, and the 4th plan check (reduced scope). Fake AI, no LLM cost.
// Run: npm run build, then DATABASE_URL=<a throwaway database whose name ends in _test> node scripts/week-budget-tests.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DB = process.env.DATABASE_URL ?? '';
if (!/_test(\?|$)/.test(DB)) throw new Error('DATABASE_URL must point to a throwaway database ending in _test');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every draft asks for 3 × 45 minutes, whatever is left.
const tasks = ['2026-11-05', '2026-11-06', '2026-11-07'].map((date) => ({ date, time: '19:00', minutes: 45, title: `Bài ${date}`, output: 'x', criteria: 'y', material: '' }));
const ai = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/llm/json') return res.end(JSON.stringify({ data: { tasks }, model: 'fake', tokensIn: 1, tokensOut: 1, costUsd: 0 }));
  res.statusCode = 404;
  res.end('{}');
});
await new Promise((r) => ai.listen(5099, '127.0.0.1', r));

const server = spawn('node', ['dist/main'], { cwd: root, env: { ...process.env, PORT: '4100', PY_URL: 'http://127.0.0.1:5099', DEMO_TODAY: '2026-11-05' }, stdio: 'ignore' });
const db = new pg.Client({ connectionString: DB });
let passed = 0;
const ok = (value, name) => {
  assert.ok(value, name);
  passed++;
  console.log(`ok - ${name}`);
};

try {
  const API = 'http://localhost:4100/api';
  for (let i = 0; ; i++) {
    if (await fetch(`${API}/health`).then((r) => r.ok, () => false)) break;
    if (i > 60) throw new Error('backend did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  await db.connect();
  const email = `budget-${Date.now()}@persoai.test`;
  const reg = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Budget-test-123', displayName: 'Budget test', consent: true }) });
  const cookie = reg.headers.get('set-cookie')?.split(';')[0];
  const uid = (await reg.json()).user?.id;
  assert.ok(cookie && uid, `register failed (${reg.status})`);
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const r = await fetch(`${API}${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => null) };
  };

  await db.query(`INSERT INTO profile_version (user_id, version, data, origins) VALUES ($1, 1, $2, '{}')`, [uid, JSON.stringify({ weekly_budget_min: '240' })]);
  const goals = {};
  for (const c of ['a', 'b']) {
    const course = `${uid}-${c}`;
    await db.query('INSERT INTO course (id, code, name, owner_id) VALUES ($1, $1, $2, $3)', [course, `Course ${c}`, uid]);
    const { rows: [g] } = await db.query(`INSERT INTO goal (user_id, course_id, output, deadline, priority, status) VALUES ($1, $2, 'x', '2026-12-20', 'medium', 'active') RETURNING id`, [uid, course]);
    const { rows: [r] } = await db.query(`INSERT INTO roadmap (goal_id, version, status, start_date, end_date) VALUES ($1, 1, 'active', '2026-11-02', '2026-12-20') RETURNING id`, [g.id]);
    await db.query(`INSERT INTO milestone (roadmap_id, week_index, week_start, target_minutes, output) VALUES ($1, 1, '2026-11-02', 180, 'x')`, [r.id]);
    goals[c] = { course, id: g.id };
  }
  // Course a already holds 180 of the 240 minutes of the week.
  const { rows: [plan] } = await db.query(`INSERT INTO plan (goal_id, version, status, week_start, budget_minutes) VALUES ($1, 1, 'active', '2026-11-02', 240) RETURNING id`, [goals.a.id]);
  for (const date of ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'])
    await db.query(`INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion) VALUES ($1, $2, '08:00', 45, 'a', 'x', 'y')`, [plan.id, date]);

  const q = `course=${encodeURIComponent(goals.b.course)}`;
  const before = (await call(`/plan/budget?${q}`)).data;
  ok(before.budget === 240 && before.used === 180 && before.left === 60 && before.needed === 180, 'budget info: 60 of 240 left, 180 needed');

  const kept = await call(`/plan/generate?${q}`, undefined, 'POST');
  ok(kept.status === 200, `keep the budget: a draft is made, no server error (${kept.status})`);
  ok(kept.data.days.flatMap((d) => d.tasks).reduce((s, t) => s + t.minutes, 0) === 45, 'keep the budget: scope reduced to fit 60 minutes');
  const runs = await db.query('SELECT MAX(attempt)::int AS n FROM plan_validation_run WHERE user_id = $1', [uid]);
  ok(runs.rows[0].n === 4, 'the reduced-scope check is saved as attempt 4');

  for (const extra of [0, 10, 'abc', 20.5, 5000]) ok((await call(`/plan/budget?${q}`, { extra })).status === 400, `extra=${extra} is rejected`);
  const after = await call(`/plan/budget?${q}`, { extra: 120 });
  ok(after.status === 200 && after.data.budget === 360 && after.data.left === 180, 'add 120: this week has 360, 180 left');
  const plans = await db.query('SELECT DISTINCT budget_minutes FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1', [uid]);
  ok(plans.rows.length === 1 && plans.rows[0].budget_minutes === 360, 'open plans of both courses take the new budget');
  const added = await call(`/plan/generate?${q}`, undefined, 'POST');
  ok(added.status === 200 && added.data.days.flatMap((d) => d.tasks).reduce((s, t) => s + t.minutes, 0) === 135, 'add time: all 3 tasks are kept');
  const next = await db.query('SELECT COUNT(*)::int AS n FROM week_budget WHERE user_id = $1 AND week_start <> $2', [uid, '2026-11-02']);
  const profile = await db.query(`SELECT data->>'weekly_budget_min' AS v, COUNT(*) OVER ()::int AS n FROM profile_version WHERE user_id = $1`, [uid]);
  ok(next.rows[0].n === 0 && profile.rows[0].v === '240' && profile.rows[0].n === 1, 'other weeks and the profile are unchanged');
  console.log(`\n${passed} passed`);
} finally {
  server.kill();
  ai.close();
  await db.end().catch(() => {});
}
