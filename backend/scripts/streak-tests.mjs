// Study streak tests: the rules (pure function) and GET /api/streak against a running backend.
// Run (after `npm run build`): node scripts/streak-tests.mjs
// Environment: API (default http://localhost:4000), DB (database of that backend, default persoai), DEMO_TODAY (same as the backend).
// Registers throwaway accounts (streak-test-*@example.test) and deletes them at the end.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeStreak } = require('../dist/streak/streak.js');
const { addDays, today, appNow } = require('../dist/common/dates.js');
const { calendar, records } = require('../dist/streak/achievements.js');

const API = process.env.API || 'http://localhost:4000';
const DB = process.env.DB || 'persoai';
const STAMP = Date.now();
let pass = 0;
let fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

/* ---- Rules ---- */
const T = '2026-03-01'; // a month boundary
const d = (n) => addDays(T, -n);
const s = (days, studiedToday = false, restToday = false) => ({ days, studiedToday, restToday });
// Most cases are about the current streak; badges have their own cases below.
const now = ({ days, studiedToday, restToday } = {}) => ({ days, studiedToday, restToday });
const current = (...args) => now(computeStreak(...args));
const run = (from, n) => Array.from({ length: n }, (_, i) => addDays(from, i));
const earned = (r) => r.badges.map((b) => b.earnedOn);
check('no data', current([], [], T), s(0));
check('today only', current([T], [], T), s(1, true));
check('three days in a row across months', current([T, d(1), d(2)], [], T), s(3, true));
check('today not studied yet keeps the streak', current([d(1), d(2)], [], T), s(2));
check('a gap ends the streak', current([T, d(2), d(3)], [], T), s(1, true));
check('only old days', current([d(2), d(3)], [], T), s(0));
check('rest day is neither counted nor a break', current([T, d(2)], [d(1)], T), s(2, true));
check('several rest days in a row', current([d(4)], [d(1), d(2), d(3)], T), s(1));
check('rest today', current([d(1)], [T], T), s(1, false, true));
check('rest yesterday, nothing today', current([d(2)], [d(1)], T), s(1));
check('studying on a rest day counts', current([T, d(1)], [T, d(1)], T), s(2, true));
check('a gap next to a rest day still ends it', current([d(3)], [d(1)], T), s(0));
check('rest days alone', current([], [T, d(1)], T), s(0, false, true));
check('future days are ignored', current([addDays(T, 1), T], [], T), s(1, true));
check('duplicate days count once', current([T, T], [], T), s(1, true));

/* ---- Longest streak and badges ---- */
check('no badge without study', computeStreak([], [T], T).badges.map((b) => [b.days, b.earnedOn]), [1, 3, 7, 14, 30, 60].map((n) => [n, null]));
const week = computeStreak(run(d(20), 7), [], T); // seven days, then a long gap
check('a broken streak keeps the longest run', [week.days, week.best], [0, 7]);
check('badges keep the day they were reached', earned(week), [d(20), d(18), d(14), null, null, null]);
const bridged = computeStreak([d(4), d(3), d(1)], [d(2)], T);
check('a rest day bridges toward a badge', [bridged.best, earned(bridged)[1]], [3, d(1)]);
const again = computeStreak([...run(d(30), 3), ...run(d(10), 3)], [], T);
check('a badge is dated the first time only', earned(again)[1], d(28));
check('sixty days earn every badge', earned(computeStreak(run(d(59), 60), [], T)).every(Boolean), true);
check('future days earn nothing', computeStreak([addDays(T, 1)], [], T).best, 0);

/* ---- Achievements: calendar and personal bests (T is a Sunday) ---- */
const mins = new Map([[d(1), 60], [d(2), 59], [d(9), 90], [d(10), 90], [addDays(T, 1), 500]]);
const cal = calendar([T, d(1), d(2)], [d(1), d(3)], mins, T);
check('calendar covers 12 weeks from a Monday', [cal.length, cal[0].day, cal.at(-1).day], [84, d(83), T]);
check('calendar kinds: studied wins over rest, 60 minutes is long', cal.slice(-5).map((c) => c.kind), ['none', 'rest', 'study', 'long', 'study']);
check('calendar stops at today', calendar([], [], new Map(), d(4)).length, 80);
check('longest day: earliest of a tie, future ignored', records([], mins, T).longestDay, { day: d(10), minutes: 90 });
check('best week counts study days once', records([T, d(1), d(1), d(8), d(9), d(10)], mins, T).bestWeek, { weekStart: d(13), days: 3 });
check('no records without data', records([], new Map(), T), { longestDay: null, bestWeek: null });

/* ---- API ---- */
const psql = (sql) => execFileSync('docker', ['exec', process.env.DB_CONTAINER || 'persoai-postgres', 'psql', '-q', '-U', 'persoai', '-d', DB, '-At', '-c', sql], { encoding: 'utf8' }).trim().split('\n')[0];

async function register(tag) {
  const res = await fetch(`${API}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `streak-test-${STAMP}-${tag}@example.test`, password: 'matkhau-thu-123', displayName: 'Thử', consent: true }),
  });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('persoai_session=')).split(';')[0];
  const call = async (method, path, body) => {
    const r = await fetch(`${API}/api${path}`, { method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { id: (await res.json()).user.id, call };
}

const T0 = today();
const ago = (n) => addDays(T0, -n);
const noon = (day) => `${day}T12:00:00+07:00`;
const full = async (u) => (await u.call('GET', '/streak')).json;
const streak = async (u) => now(await full(u));

try {
  check('not signed in → 401', (await fetch(`${API}/api/streak`)).status, 401);
  const a = await register('a');
  const b = await register('b');
  check('new account', await streak(a), s(0));

  const goal = psql(`INSERT INTO goal (user_id, course_id, output, deadline, priority) VALUES ('${a.id}', 'csdl', 'Thử', '${addDays(T0, 30)}', 'high') RETURNING id`);
  const plan = psql(`INSERT INTO plan (goal_id, week_start, version, status, budget_minutes) VALUES (${goal}, '${ago(10)}', 1, 'active', 300) RETURNING id`);
  const task = (day) => psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES (${plan}, '${day}', 30, 'T', 'o', 'c') RETURNING id`);
  const log = (day, minutes = 30, status = 'done') => psql(`INSERT INTO study_log (task_id, user_id, date, minutes, status) VALUES (${task(day)}, '${a.id}', '${day}', ${minutes}, '${status}')`);

  log(ago(1));
  check('study log yesterday', await streak(a), s(1));
  log(ago(2), 0, 'skipped');
  log(ago(2), 0, 'in_progress');
  check('skipped or zero-minute log does not count', await streak(a), s(1));

  const item = psql(`INSERT INTO quiz_item (user_id, course_id, stem, options, key, status, origin) VALUES ('${a.id}', 'csdl', 'Q?', '["a","b","c","d"]', 0, 'active', 'generated') RETURNING id`);
  psql(`INSERT INTO quiz_check (user_id, item_id, day, choice) VALUES ('${a.id}', ${item}, '${ago(2)}', 0)`);
  check('answered question counts', await streak(a), s(2));

  const session = psql(`INSERT INTO quiz_session (user_id, task_id, kind, planned_items) VALUES ('${a.id}', NULL, 'practice', 1) RETURNING id`);
  // 00:30 in Vietnam is still the previous day in UTC.
  psql(`INSERT INTO quiz_attempt (session_id, item_id, choice, correct, created_at) VALUES (${session}, ${item}, 0, TRUE, '${ago(3)}T00:30:00+07:00')`);
  check('quiz attempt counts, on the Vietnam date', await streak(a), s(3));

  const exercise = psql('SELECT id FROM exercise ORDER BY id LIMIT 1');
  const attempt = (day, content) => psql(`INSERT INTO exercise_attempt (user_id, task_id, exercise_id, action, content, created_at) VALUES ('${a.id}', ${task(day)}, ${exercise}, 'submit', '${content}', '${noon(day)}')`);
  attempt(ago(4), '-- đã xem lời giải');
  check('only opening the solution does not count', await streak(a), s(3));
  attempt(ago(4), 'SELECT 1');
  check('SQL exercise counts', await streak(a), s(4));

  log(ago(6));
  check('gap on day -5 stops the count', await streak(a), s(4));
  const missed = task(ago(5));
  check('report busy through the app', (await a.call('POST', `/tasks/${missed}/miss`, { reason: 'busy' })).status, 200);
  check('busy day bridges the gap without counting', await streak(a), s(5));
  psql(`UPDATE task SET miss_reason = 'forgot' WHERE id = ${missed}`);
  check('another miss reason does not bridge', await streak(a), s(4));
  psql(`UPDATE task SET miss_reason = 'sick' WHERE id = ${missed}`);
  check('sick day bridges too', await streak(a), s(5));

  const todayTask = task(T0);
  await a.call('POST', `/tasks/${todayTask}/miss`, { reason: 'sick' });
  check('sick today', await streak(a), s(5, false, true));
  check('log today through the app', (await a.call('POST', '/logs', { taskId: Number(task(T0)), status: 'Xong', minutes: 20 })).status, 201);
  check('studying today counts even after reporting sick', await streak(a), s(6, true));

  psql(`INSERT INTO exercise_attempt (user_id, task_id, exercise_id, action, content, created_at) VALUES ('${a.id}', ${todayTask}, ${exercise}, 'run', 'SELECT 1', '${appNow()}')`);
  check('two activities on one day count once', await streak(a), s(6, true));

  const call = (purpose, day) => psql(`INSERT INTO llm_call_log (user_id, purpose, app_day) VALUES ('${b.id}', '${purpose}', '${day}')`);
  call('quiz_generate', T0);
  check('asking the AI for questions is not study yet', await streak(b), s(0));
  call('teach_back', T0);
  check('a teach-back counts, on the app day', await streak(b), s(1, true));
  psql(`DELETE FROM llm_call_log WHERE user_id = '${b.id}'`);
  const mine = await full(a);
  check('API returns the longest streak and earned badges', [mine.best, mine.badges.filter((x) => x.earnedOn).map((x) => x.days)], [6, [1, 3]]);
  check("another account sees none of it", await streak(b), s(0));

  /* Achievements: the same data, summed up. */
  check('achievements: not signed in → 401', (await fetch(`${API}/api/achievements`)).status, 401);
  const stats = async (u) => (await u.call('GET', '/achievements')).json;
  check('one right answer is not a perfect quiz', (await stats(a)).totals.perfectQuizzes, 0);
  psql(`INSERT INTO quiz_attempt (session_id, item_id, choice, correct) SELECT ${session}, ${item}, 0, TRUE FROM generate_series(1, 4)`);
  const before = await stats(a);
  // A second plan version holds copies of finished tasks; a draft is not counted at all.
  const copy = (status, version) => {
    const id = psql(`INSERT INTO plan (goal_id, week_start, version, status, budget_minutes) VALUES (${goal}, '${ago(10)}', ${version}, '${status}', 300) RETURNING id`);
    psql(`INSERT INTO task (plan_id, date, minutes, title, output, done_criterion, status) VALUES (${id}, '${ago(1)}', 30, 'Xong', 'o', 'c', 'done')`);
  };
  copy('superseded', 2);
  copy('superseded', 3);
  copy('draft', 4);
  psql(`INSERT INTO quiz_attempt (session_id, item_id, choice, correct) VALUES (${session}, ${item}, 1, FALSE)`);
  const after = await stats(a);
  check('a finished task copied between versions counts once', after.totals.tasksDone - before.totals.tasksDone, 1);
  check('questions and right answers', [after.totals.questions, after.totals.correct], [6, 5]);
  check('a quiz with a wrong answer is not perfect', [before.totals.perfectQuizzes, after.totals.perfectQuizzes], [1, 0]);
  check('study days and minutes are summed', [after.totals.studyDays > 0, after.totals.minutes > 0], [true, true]);
  check('calendar ends today', [after.calendar.at(-1).day, after.calendar.at(-1).kind !== 'none'], [T0, true]);
  const empty = await stats(b);
  check('another account has empty totals', [Object.values(empty.totals).every((v) => v === 0), empty.records, empty.calendar.every((c) => c.kind === 'none')], [true, { longestDay: null, bestWeek: null }, true]);
} finally {
  psql(`DELETE FROM app_user WHERE email LIKE 'streak-test-${STAMP}-%@example.test'`);
}
console.log(`\nTotal: ${pass} passed, ${fail} failed.`);
process.exitCode = fail ? 1 : 0;
