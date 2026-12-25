// Unit tests for free time, task placement, budget shares and spaced review. Pure functions, no database or network.
// Run after building: npm run build && node --test scripts/schedule-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { freeRanges, placeTasks, findStart, parseFreeSlots, shareBudget, totalMinutes, toMin } = require('../dist/schedule/slots.js');
const { nextCard } = require('../dist/quiz/review.js');
const { PlanValidatorService } = require('../dist/plan/plan-validator.service.js');

const iso = (i) => `2026-11-${String(16 + i).padStart(2, '0')}`; // 16/11/2026 is a Monday
const day = (i, o = {}) => ({ key: `d${i}`, short: `T${i + 2}`, full: `Ngày ${i}`, iso: iso(i), busy: [], tasks: [], ...o });
const T = (date, time, minutes, title = 'A') => ({ date, time, minutes, title });
const all = new Set([0, 1, 2, 3, 4, 5, 6].map(iso));

test('Giờ rảnh = giờ đã chọn trừ giờ bận; ngày nghỉ và ngày không chọn giờ thì không có', () => {
  assert.equal(totalMinutes(freeRanges(day(0))), 15.5 * 60);
  const d = day(0, { free: [{ start: '18:00', end: '22:00' }], busy: [{ label: 'CLB', start: '19:00', end: '20:00' }] });
  assert.deepEqual(freeRanges(d), [[18 * 60, 19 * 60], [20 * 60, 22 * 60]]);
  assert.deepEqual(freeRanges(day(0, { free: [] })), []);
  assert.deepEqual(freeRanges(day(0, { rest: true })), []);
  // a shift over midnight is busy on both ends of the day
  assert.deepEqual(freeRanges(day(0, { free: [{ start: '06:00', end: '23:00' }], busy: [{ label: 'Ca đêm', start: '22:00', end: '07:00' }] })), [[7 * 60, 22 * 60]]);
});

test('findStart: gần giờ mong muốn nhất, không đủ chỗ thì null', () => {
  assert.equal(findStart([[480, 540], [1140, 1260]], 60, 1000), 1140);
  assert.equal(findStart([[480, 500]], 60, null), null);
  assert.equal(findStart([[481, 600]], 30, null), 485);
});

test('placeTasks: giữ giờ đang rảnh, dời giờ trùng, chuyển ngày khi ngày đó hết chỗ', () => {
  const free = [{ start: '19:00', end: '21:00' }];
  const days = [day(0, { free }), day(1, { free, busy: [{ label: 'Bận', allDay: true }] }), day(2, { free })];
  const usable = new Set([iso(0), iso(2)]);
  const out = placeTasks(days, usable, [T(iso(0), '19:30', 60, 'giữ'), T(iso(2), '08:00', 60, 'dời giờ'), T(iso(1), '19:00', 60, 'đổi ngày')]);
  const by = (t) => out.find((x) => x.title === t);
  assert.deepEqual([by('giữ').date, by('giữ').time], [iso(0), '19:30']);
  // Day 1 comes before day 2, so the task moved from day 1 stays first.
  assert.deepEqual([by('đổi ngày').date, by('đổi ngày').time], [iso(2), '19:00']);
  assert.deepEqual([by('dời giờ').date, by('dời giờ').time], [iso(2), '20:00']);
});

test('placeTasks: giờ của nhiệm vụ đầu đã qua thì các nhiệm vụ sau vẫn đứng sau nó', () => {
  const free = [{ start: '19:00', end: '21:00' }];
  const days = [0, 1, 2].map((i) => day(i, { free }));
  const tasks = [T(iso(0), '19:00', 60, '1'), T(iso(1), '19:00', 60, '2'), T(iso(2), '19:00', 60, '3')];
  const out = placeTasks(days, new Set([0, 1, 2].map(iso)), tasks, { date: iso(0), minute: toMin('22:00') });
  assert.deepEqual(out.map((t) => `${t.title} ${t.date} ${t.time}`), [`1 ${iso(1)} 19:00`, `2 ${iso(1)} 20:00`, `3 ${iso(2)} 19:00`]);
});

test('placeTasks: giữ thứ tự mà xếp được ít hơn thì vẫn xếp đủ, nhiệm vụ cùng độ dài về đúng thứ tự', () => {
  // The last day has one hour, the days before are free: keeping the order day by day would leave a task out.
  const days = [day(0, { free: [{ start: '19:00', end: '21:00' }] }), day(1, { free: [{ start: '19:00', end: '20:00' }] })];
  const tasks = [T(iso(1), '18:00', 60, '1'), T(iso(1), '19:00', 60, '2'), T(iso(1), '20:00', 60, '3')];
  const out = placeTasks(days, new Set([iso(0), iso(1)]), tasks);
  assert.deepEqual(out.map((t) => `${t.title} ${t.date} ${t.time}`), [`1 ${iso(0)} 19:00`, `2 ${iso(0)} 20:00`, `3 ${iso(1)} 19:00`]);
});

test('placeTasks: không trùng nhau, không quá 3 nhiệm vụ một ngày, không xếp vào giờ đã qua', () => {
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => day(i));
  const out = placeTasks(days, all, Array.from({ length: 5 }, () => T(iso(0), '19:00', 45)), { date: iso(0), minute: toMin('20:00') });
  const onFirst = out.filter((t) => t.date === iso(0));
  assert.ok(onFirst.length <= 3 && onFirst.every((t) => t.time >= '20:00'));
  for (const a of out) for (const b of out) if (a !== b && a.date === b.date) assert.ok(toMin(a.time) + 45 <= toMin(b.time) || toMin(b.time) + 45 <= toMin(a.time));
});

test('placeTasks: không có chỗ thì giữ nguyên để quy tắc kế hoạch báo lỗi', () => {
  const t = T(iso(0), '10:00', 120);
  assert.deepEqual(placeTasks([day(0, { free: [{ start: '19:00', end: '20:00' }] })], new Set([iso(0)]), [t]), [t]);
});

test('500 tuần ngẫu nhiên: nhiệm vụ đã xếp luôn nằm trong giờ rảnh và không chồng nhau', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let k = 0; k < 500; k++) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const s = 6 + rnd(14);
      const b = 7 + rnd(13);
      return day(i, { free: rnd(5) ? [{ start: `${String(s).padStart(2, '0')}:00`, end: `${String(s + 1 + rnd(3)).padStart(2, '0')}:30` }] : [], busy: rnd(2) ? [{ label: 'x', start: `${String(b).padStart(2, '0')}:15`, end: `${String(b + 1).padStart(2, '0')}:00` }] : [] });
    });
    const tasks = Array.from({ length: 1 + rnd(7) }, (_, i) => T(iso(rnd(7)), `${String(7 + rnd(15)).padStart(2, '0')}:00`, 15 + 5 * rnd(16), `t${i}`));
    const out = placeTasks(days, all, tasks);
    assert.equal(out.length, tasks.length);
    const placed = out.filter((o) => {
      const s = toMin(o.time);
      return freeRanges(days.find((d) => d.iso === o.date)).some(([a, b]) => s >= a && s + o.minutes <= b);
    });
    for (const o of out) if (!placed.includes(o)) assert.deepEqual(o, tasks.find((t) => t.title === o.title)); // not placed = unchanged
    for (const d of days) {
      const list = placed.filter((o) => o.date === d.iso && tasks.find((t) => t.title === o.title) !== o).sort((a, b) => toMin(a.time) - toMin(b.time));
      for (let i = 1; i < list.length; i++) assert.ok(toMin(list[i - 1].time) + list[i - 1].minutes <= toMin(list[i].time));
    }
  }
});

test('parseFreeSlots: gộp khung chồng nhau, từ chối dữ liệu sai', () => {
  assert.deepEqual(parseFreeSlots([{ weekday: 1, start: '19:00', end: '20:00' }, { weekday: 1, start: '20:00', end: '21:00' }]), [{ weekday: 1, start: '19:00', end: '21:00' }]);
  assert.deepEqual(parseFreeSlots([]), []);
  for (const bad of [null, 'x', [null], [{ weekday: 8, start: '19:00', end: '20:00' }], [{ weekday: '1', start: '19:00', end: '20:00' }], [{ weekday: 1, start: '20:00', end: '19:00' }], [{ weekday: 1, start: '25:00', end: '26:00' }]]) assert.equal(parseFreeSlots(bad), null);
});

test('shareBudget: hạn gần và ưu tiên cao được nhiều hơn, mục tiêu quá hạn không tính', () => {
  const s = shareBudget(300, [{ courseId: 'a', priority: 'medium', daysLeft: 7 }, { courseId: 'b', priority: 'medium', daysLeft: 60 }, { courseId: 'c', priority: 'high', daysLeft: -1 }]);
  assert.deepEqual([s.get('a'), s.get('b'), s.get('c')], [200, 100, 0]);
});

test('Ôn lại: 1, 3, 7, 16 ngày; sai thì về đầu; đúng trước hạn không tính', () => {
  assert.equal(nextCard(null, true, '2026-11-05'), null);
  let c = nextCard(null, false, '2026-11-05');
  assert.deepEqual(c, { step: 0, due: '2026-11-06', lapses: 1, done: false });
  assert.equal(nextCard(c, true, '2026-11-05'), c);
  c = nextCard(c, true, '2026-11-06');
  assert.equal(c.due, '2026-11-09');
  c = nextCard(c, true, '2026-11-09');
  assert.equal(c.due, '2026-11-16');
  assert.deepEqual(nextCard(c, false, '2026-11-16'), { step: 0, due: '2026-11-17', lapses: 2, done: false });
  c = nextCard(c, true, '2026-11-16');
  assert.equal(c.due, '2026-12-02');
  assert.equal(nextCard(c, true, '2026-12-02').done, true);
});

test('Validator: buổi đã học không bị chặn khi giờ rảnh hoặc giờ bận đổi về sau', () => {
  const v = new PlanValidatorService();
  const days = [day(0, { free: [], busy: [{ label: 'x', start: '19:00', end: '21:00' }], tasks: [{ title: 'A', minutes: 30, time: '19:00', done: true }] })];
  assert.equal(v.check(days, 180).canConfirm, true);
  days[0].tasks[0].done = undefined;
  assert.equal(v.check(days, 180).canConfirm, false);
});

test('Validator: kế hoạch do app soạn thì ngoài giờ rảnh là lỗi chặn', () => {
  const v = new PlanValidatorService();
  const days = [day(0, { free: [], tasks: [{ title: 'A', minutes: 30, time: '10:00' }] })];
  assert.equal(v.check(days, 180, null, { strictFree: true }).canConfirm, false);
  assert.equal(v.check(days, 180).canConfirm, true);
});

test('Validator: ngoài giờ rảnh là cảnh báo, không chặn; không có giờ rảnh thì không thêm quy tắc', () => {
  const v = new PlanValidatorService();
  const days = [day(0, { free: [{ start: '19:00', end: '22:00' }], tasks: [{ title: 'A', minutes: 30, time: '10:00' }] })];
  const r = v.check(days, 180);
  const c = r.checks.find((x) => x.id === 'free');
  assert.equal(c.ok, false);
  assert.equal(c.blocking, false);
  assert.equal(v.check([day(0, { tasks: [{ title: 'A', minutes: 30 }] })], 180).checks.some((x) => x.id === 'free'), false);
});
