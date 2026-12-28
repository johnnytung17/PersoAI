// Unit tests: login throttle and the check of report suggestions against the plan. Run: npm run build && node --test scripts/change-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { LoginThrottle } = require('../dist/auth/login-throttle.js');
const { fitChange, usableDates } = require('../dist/plan/plan-change.js');
const { PlanValidatorService } = require('../dist/plan/plan-validator.service.js');

const { fieldNumber } = require('../dist/profile/profile-checks.js');

const v = new PlanValidatorService();
const MIN = 60_000;

test('login: the 9th wrong password waits, the right one resets, another address is not affected', () => {
  const t = new LoginThrottle();
  for (let i = 0; i < 8; i++) assert.equal(t.begin('a@x', '1.1.1.1', 0), 0);
  assert.equal(t.begin('a@x', '1.1.1.1', 0), 15);
  assert.equal(t.begin('a@x', '1.1.1.1', 10 * MIN), 5);
  assert.equal(t.begin('a@x', '2.2.2.2', 0), 0, 'the owner elsewhere is not locked out');
  assert.equal(t.begin('b@x', '1.1.1.1', 0), 0);
  assert.equal(t.begin('a@x', '1.1.1.1', 15 * MIN), 0, 'free again after the window');
  const u = new LoginThrottle();
  for (let i = 0; i < 100; i++) {
    assert.equal(u.begin('a@x', '1.1.1.1', 0), 0);
    u.success('a@x', '1.1.1.1');
  }
  for (let i = 0; i < 8; i++) u.begin('a@x', '1.1.1.1', 0);
  u.clear('a@x');
  assert.equal(u.begin('a@x', '1.1.1.1', 0), 0, 'a password reset clears the count');
});

test('profile: a number may carry its own unit, nothing else', () => {
  assert.equal(fieldNumber('weekly_budget_min', '180'), 180);
  assert.equal(fieldNumber('weekly_budget_min', '180 phút/tuần'), 180);
  assert.equal(fieldNumber('work_hours_week', '7,5 giờ'), 7.5);
  for (const raw of ['Không có', 'không', 'Không làm thêm']) assert.equal(fieldNumber('work_hours_week', raw), 0, raw);
  assert.ok(Number.isNaN(fieldNumber('weekly_budget_min', 'Không có')));
  for (const raw of ['4 tiếng', '4 giờ', 'khoảng 180', '', '-5', '1e3']) assert.ok(Number.isNaN(fieldNumber('weekly_budget_min', raw)), raw);
});

test('login: one address cannot try many emails', () => {
  const t = new LoginThrottle();
  for (let i = 0; i < 50; i++) assert.equal(t.begin(`u${i}@x`, '1.1.1.1', 0), 0);
  assert.ok(t.begin('new@x', '1.1.1.1', 0) > 0);
});

const KEYS = ['t2', 't3', 't4', 't5', 't6', 't7', 'cn'];
/** Week 02–08/11/2026, today = Thursday 05/11. Wednesday and Saturday busy all day, Sunday rest, Friday busy 18:00–20:00. */
function state(tasks, over = {}) {
  const days = KEYS.map((key, i) => ({
    key,
    short: key,
    full: key,
    iso: `2026-11-0${i + 2}`,
    busy: i === 2 || i === 5 ? [{ label: 'x', allDay: true }] : i === 4 ? [{ label: 'x', start: '18:00', end: '20:00' }] : [],
    rest: i === 6 || undefined,
    tasks: tasks.filter((t) => t.iso === `2026-11-0${i + 2}`),
  }));
  return { days, budget: 120, deadline: '2026-12-01', opts: { weekStart: '2026-11-02' }, ...over };
}
const T = (id, iso, more = {}) => ({ id, iso, title: `Bài ${id}`, minutes: 30, ...more });
const NOW = '2026-11-05';
const fit = (s, c) => fitChange(v, s, c, NOW);

test('suggestion: only days still open for study', () => {
  const s = state([T('1', '2026-11-03')]);
  assert.deepEqual(usableDates(s, NOW), ['2026-11-05', '2026-11-06']);
  assert.deepEqual(usableDates({ ...s, deadline: '2026-11-06' }, NOW), ['2026-11-05']);
  for (const date of ['2026-11-02', '2026-11-04', '2026-11-07', '2026-11-08', '2026-11-12']) assert.equal(fit(s, { taskId: 1, date }), null, date);
  assert.ok(fit(s, { taskId: 1, date: '2026-11-06' }));
});

test('suggestion: finished, missed, past and unknown tasks are left alone', () => {
  const s = state([T('1', '2026-11-05', { done: true }), T('2', '2026-11-05', { missed: true }), T('3', '2026-11-03')]);
  for (const taskId of [1, 2, 3, 99]) assert.equal(fit(s, { taskId, minutes: 20 }), null, String(taskId));
});

test('suggestion: the hour is dropped when it is taken on the new day, kept when it is free', () => {
  assert.equal(fit(state([T('1', '2026-11-05', { time: '19:00' })]), { taskId: 1, date: '2026-11-06' }).change.time, null);
  assert.equal(fit(state([T('1', '2026-11-05', { time: '09:00' })]), { taskId: 1, date: '2026-11-06' }).change.time, undefined);
});

test('suggestion: the weekly budget holds for several suggestions together', () => {
  const add = { taskId: null, title: 'Ôn', minutes: 50, date: '2026-11-06' };
  const first = fit(state([T('1', '2026-11-05')]), add);
  assert.ok(first);
  assert.equal(fit(first.state, add), null, '30 + 50 + 50 > 120');
  const over = state([T('1', '2026-11-05', { minutes: 150 })]);
  assert.ok(fit(over, { taskId: 1, minutes: 60 }), 'a plan already over budget may be reduced');
  assert.equal(fit(over, { taskId: null, title: 'Ôn', minutes: 15, date: '2026-11-06' }), null);
});

test('report: task ids written by the model become the task day; an id alone in brackets is dropped', () => {
  const { hideTaskIds } = require('../dist/report/report.service.js');
  const tasks = [{ id: 683, date: '2026-12-29' }, { id: 684, date: '2026-12-31' }];
  assert.equal(hideTaskIds('Nhiệm vụ 683 đã quá hạn 45 phút.', tasks, 'vi'), 'Nhiệm vụ ngày 29/12 đã quá hạn 45 phút.');
  assert.equal(hideTaskIds('còn nhiệm vụ task:683 chưa làm', tasks, 'vi'), 'còn nhiệm vụ ngày 29/12 chưa làm');
  assert.equal(hideTaskIds('The UPDATE practice (task 684) was done.', tasks, 'en'), 'The UPDATE practice was done.');
  assert.equal(hideTaskIds('Task 683 is overdue; moving the task 683 to 01/01.', tasks, 'en'), 'The task of 29/12 is overdue; moving the task of 29/12 to 01/01.');
  assert.equal(hideTaskIds('Task 999 and 683 minutes stay as they are.', tasks, 'en'), 'Task 999 and 683 minutes stay as they are.');
});
