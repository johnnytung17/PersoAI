// Unit tests for the plan validator V1–V10 (SDD §8) and the roadmap rules R1–R6.
// Pure functions, no database or network. Run after building: npm run build && node --test scripts/validator-tests.mjs
// (node:test is built into Node ≥ 18; no extra package).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { PlanValidatorService, dayCapacity } = require('../dist/plan/plan-validator.service.js');
const { roadmapRules } = require('../dist/roadmap/roadmap-rules.js');

const v = new PlanValidatorService();
const WEEK = '2026-11-16'; // Monday
const iso = (i) => new Date(Date.parse(`${WEEK}T00:00:00Z`) + i * 86400_000).toISOString().slice(0, 10);
const NAMES = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
/** A week of 7 empty days; `tasks` maps day index → tasks; `busy` maps day index → slots. */
function week(tasks = {}, busy = {}, rest = []) {
  return NAMES.map((full, i) => ({
    key: `d${i}`,
    short: `T${i + 2}`,
    full,
    iso: iso(i),
    rest: rest.includes(i) || undefined,
    busy: busy[i] ?? [],
    tasks: (tasks[i] ?? []).map((t, j) => ({ id: `${i}-${j}`, output: 'Đầu ra', criterion: 'Tiêu chí', ...t })),
  }));
}
const T = (title, minutes, time) => ({ title, minutes, ...(time ? { time } : {}) });
const rule = (rep, code) => rep.checks.find((c) => c.rule === code);

test('Kế hoạch hợp lệ qua mọi quy tắc chặn', () => {
  const r = v.check(week({ 0: [T('JOIN cơ bản', 60, '19:00')], 2: [T('JOIN nhiều bảng', 60, '19:00')] }), 180, '2026-12-31', { weekStart: WEEK, ownedDocs: [], strictFields: true });
  assert.equal(r.canConfirm, true);
  assert.equal(r.totalMinutes, 120);
});

test('V1: thiếu tên, số phút hoặc (strict) đầu ra → chặn', () => {
  assert.equal(rule(v.check(week({ 0: [T('', 30)] }), 180), 'V1').ok, false);
  assert.equal(rule(v.check(week({ 0: [T('A', 0)] }), 180), 'V1').ok, false);
  const noOutput = week({ 0: [{ title: 'A', minutes: 30 }] });
  noOutput[0].tasks[0].output = '';
  assert.equal(rule(v.check(noOutput, 180), 'V1').ok, true, 'không strict thì không bắt đầu ra');
  assert.equal(rule(v.check(noOutput, 180, null, { strictFields: true }), 'V1').ok, false);
});

test('V2: nhiệm vụ ngoài tuần → chặn; thiếu weekStart → chưa kiểm tra, không chặn', () => {
  const days = week({ 0: [T('A', 30)] });
  days[0].iso = '2026-11-23';
  assert.equal(rule(v.check(days, 180, null, { weekStart: WEEK }), 'V2').ok, false);
  const skipped = rule(v.check(days, 180), 'V2');
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.blocking, false);
});

test('V3: nhiệm vụ đã lỡ không tính vào quỹ giờ, buổi bù thì có', () => {
  const days = week({ 0: [{ ...T('Lỡ', 60), missed: true }], 1: [T('Làm bù: Lỡ', 60), T('B', 60)] });
  assert.equal(rule(v.check(days, 120), 'V3').ok, true);
  assert.equal(rule(v.check(days, 100), 'V3').ok, false);
});

test('V3: tính cả phút của kế hoạch môn khác trong tuần', () => {
  const days = week({ 0: [T('A', 60)], 1: [T('B', 60)] });
  assert.equal(rule(v.check(days, 180), 'V3').ok, true);
  assert.equal(rule(v.check(days, 180, null, { otherMinutes: 90 }), 'V3').ok, false);
});

test('V4: vượt thời gian rảnh của ngày → chặn; ngày nghỉ có sức chứa 0', () => {
  const busy = { 0: [{ label: 'Đi làm', start: '07:00', end: '21:00' }] }; // free 21:00–22:30 = 90'
  assert.equal(dayCapacity(week({}, busy)[0]), 90);
  assert.equal(rule(v.check(week({ 0: [T('A', 120)] }, busy), 600), 'V4').ok, false);
  assert.equal(rule(v.check(week({ 0: [T('A', 90)] }, busy), 600), 'V4').ok, true);
  assert.equal(rule(v.check(week({ 6: [T('A', 30)] }, {}, [6]), 600), 'V4').ok, false);
});

test('V5: trùng giờ bận, kể cả khung bận qua nửa đêm', () => {
  const busy = { 0: [{ label: 'Ca đêm', start: '22:00', end: '02:00' }] };
  assert.equal(rule(v.check(week({ 0: [T('A', 30, '22:15')] }, busy), 180), 'V5').ok, false);
  assert.equal(rule(v.check(week({ 0: [T('A', 30, '01:00')] }, busy), 180), 'V5').ok, false, 'phần sau nửa đêm của khung bận');
  assert.equal(rule(v.check(week({ 0: [T('A', 30, '19:00')] }, busy), 180), 'V5').ok, true);
  assert.equal(rule(v.check(week({ 0: [T('A', 30)] }, { 0: [{ label: 'Cả ngày', allDay: true }] }), 180), 'V5').ok, false);
});

test('V6: nhiệm vụ vào ngày thi hoặc sau hạn chót → chặn; ngày trước ngày thi thì được', () => {
  const days = week({ 4: [T('A', 30)] });
  assert.equal(rule(v.check(days, 180, iso(3)), 'V6').ok, false); // task is after the exam day
  assert.equal(rule(v.check(days, 180, iso(4)), 'V6').ok, false); // task is on the exam day
  assert.equal(rule(v.check(days, 180, iso(5)), 'V6').ok, true); // task is the day before the exam
});

test('V7: tài liệu không thuộc người dùng → chặn', () => {
  const days = week({ 0: [{ ...T('A', 30), material: 'cua-nguoi-khac.pdf' }] });
  assert.equal(rule(v.check(days, 180, null, { ownedDocs: ['csdl-chuong2.pdf'] }), 'V7').ok, false);
  assert.equal(rule(v.check(days, 180, null, { ownedDocs: ['cua-nguoi-khac.pdf'] }), 'V7').ok, true);
});

test('V8: một ngày > 50% phút tuần → cảnh báo, không chặn', () => {
  const r = v.check(week({ 0: [T('A', 120)], 1: [T('B', 30)] }), 600);
  assert.equal(rule(r, 'V8').ok, false);
  assert.equal(rule(r, 'V8').blocking, false);
  assert.equal(r.canConfirm, true);
});

test('V9: nhiệm vụ dưới 15 phút → cảnh báo', () => {
  const r = v.check(week({ 0: [T('A', 10)] }), 180);
  assert.equal(rule(r, 'V9').ok, false);
  assert.equal(r.canConfirm, true);
});

test('V10: phút ngoài ±20% mục tiêu cột mốc hoặc thiếu chủ đề → cảnh báo', () => {
  const days = week({ 0: [T('Luyện JOIN', 60)], 2: [T('JOIN ngoài', 60)] });
  assert.equal(rule(v.check(days, 600, null, { milestone: { minutes: 120, topic: 'JOIN' } }), 'V10').ok, true);
  assert.equal(rule(v.check(days, 600, null, { milestone: { minutes: 200, topic: 'JOIN' } }), 'V10').ok, false);
  assert.equal(rule(v.check(days, 600, null, { milestone: { minutes: 120, topic: 'Chuẩn hóa' } }), 'V10').ok, false);
});

// ---------- Roadmap R1–R6 ----------
const ctx = { budget: 180, weeks: 3, start: WEEK, deadline: '2026-12-06' };
const M = (topic, minutes) => ({ topic, minutes, output: '5 bài đạt', check: 'Đúng ≥ 4/5' });

test('R1–R6: lộ trình hợp lệ', () => {
  const r = roadmapRules([M('SELECT', 150), M('JOIN', 150), M('Ôn tập', 120)], ctx);
  assert.deepEqual(r.filter((x) => !x.ok && !x.warn).map((x) => x.id), []);
});

test('R1: thiếu đầu ra → chặn; R2: thiếu tuần → chặn; R3: vượt quỹ → chặn', () => {
  assert.equal(roadmapRules([{ ...M('A', 100), output: '' }, M('B', 100), M('C', 100)], ctx).find((x) => x.id === 'R1').ok, false);
  assert.equal(roadmapRules([M('A', 100), M('B', 100)], ctx).find((x) => x.id === 'R2').ok, false);
  assert.equal(roadmapRules([M('A', 200), M('B', 100), M('C', 100)], ctx).find((x) => x.id === 'R3').ok, false);
});

test('R4: chủ đề đứng trước chủ đề tiên quyết → chặn; không có sơ đồ → chưa kiểm tra (cảnh báo)', () => {
  const prereq = { JOIN: ['SELECT'] };
  assert.equal(roadmapRules([M('JOIN', 100), M('SELECT', 100), M('Ôn tập', 100)], { ...ctx, prereq }).find((x) => x.id === 'R4').ok, false);
  assert.equal(roadmapRules([M('SELECT', 100), M('JOIN', 100), M('Ôn tập', 100)], { ...ctx, prereq }).find((x) => x.id === 'R4').ok, true);
  const none = roadmapRules([M('SELECT', 100), M('JOIN', 100), M('Ôn tập', 100)], ctx).find((x) => x.id === 'R4');
  assert.equal(none.warn, true);
});

test('R5: cột mốc cuối sau hạn chót → chặn; R6: dùng > 90% quỹ → cảnh báo', () => {
  assert.equal(roadmapRules([M('A', 100), M('B', 100), M('C', 100)], { ...ctx, deadline: '2026-11-25' }).find((x) => x.id === 'R5').ok, false);
  // Exam day = Monday of the last week → that week has no study day left → block; one day later → ok.
  const lastMon = new Date(`${WEEK}T00:00:00Z`);
  lastMon.setUTCDate(lastMon.getUTCDate() + 14);
  const d0 = lastMon.toISOString().slice(0, 10);
  lastMon.setUTCDate(lastMon.getUTCDate() + 1);
  const d1 = lastMon.toISOString().slice(0, 10);
  assert.equal(roadmapRules([M('A', 100), M('B', 100), M('C', 100)], { ...ctx, deadline: d0 }).find((x) => x.id === 'R5').ok, false);
  assert.equal(roadmapRules([M('A', 100), M('B', 100), M('C', 100)], { ...ctx, deadline: d1 }).find((x) => x.id === 'R5').ok, true);
  const r6 = roadmapRules([M('A', 170), M('B', 100), M('C', 100)], ctx).find((x) => x.id === 'R6');
  assert.equal(r6.ok, false);
  assert.equal(r6.warn, true);
});

// ---------- Profile checks (ONB-02, ONB-06) ----------
const { profileIssues, weeklyFreeMinutes } = require('../dist/profile/profile-checks.js');

test('ONB-02: số ngoài khoảng hoặc không phải số → lỗi', () => {
  assert.ok(profileIssues({ weekly_budget_min: '5' }).some((i) => i.key === 'weekly_budget_min' && i.level === 'error'));
  assert.ok(profileIssues({ session_length_min: 'abc' }).some((i) => i.key === 'session_length_min' && i.level === 'error'));
  assert.equal(profileIssues({ weekly_budget_min: '180', session_length_min: '45' }).length, 0);
});

test('ONB-06: "6 giờ/tuần, rảnh 2 giờ" → cảnh báo mâu thuẫn', () => {
  // Busy 07:00–22:00 every day except Sunday, Sunday is a rest day → 30 free minutes × 6 days = 180 minutes.
  const values = { weekly_budget_min: '360', busy_slots: 'T2, T3, T4, T5, T6, T7 07:00–22:00', rest_days: 'Chủ nhật' };
  assert.equal(weeklyFreeMinutes(values), 180);
  assert.ok(profileIssues(values).some((i) => i.key === 'weekly_budget_min' && i.level === 'warning'));
  assert.equal(profileIssues({ ...values, weekly_budget_min: '150' }).filter((i) => i.level === 'warning').length, 0);
});

// ---------- Roadmap draft loop (RMP-03), scripted LLM ----------
const { draftRoadmap, MAX_WEEKS } = require('../dist/roadmap/roadmap-rules.js');
const scripted = (replies) => {
  let i = 0;
  const calls = [];
  return { calls, callLlm: async (_s, user) => (calls.push(user), replies[Math.min(i++, replies.length - 1)]) };
};
const wk = (k, minutes = 100) => Array.from({ length: k }, (_, j) => M(`Chủ đề ${j + 1}`, minutes));

test('Lộ trình học kỳ được tới 20 tuần', () => assert.equal(MAX_WEEKS, 20));

test('RMP-03: lỗi ở bản nháp → gửi lại problems và sửa', async () => {
  const llm = scripted([{ milestones: wk(2) }, { milestones: wk(3) }]);
  const r = await draftRoadmap({ ctx, validate: true, userBlock: (p) => JSON.stringify({ problems: p }), callLlm: llm.callLlm });
  assert.equal(r.attempts.length, 2);
  assert.match(llm.calls[1], /R2/);
  assert.equal(r.problems.length, 0);
  assert.equal(r.fallback, false);
});

test('RMP-03: sau 2 lần sửa vẫn lỗi → code giảm phạm vi, không gọi LLM thêm', async () => {
  const llm = scripted([{ milestones: wk(3, 400) }]);
  const r = await draftRoadmap({ ctx, validate: true, userBlock: () => '', callLlm: llm.callLlm });
  assert.equal(llm.calls.length, 3);
  assert.equal(r.fallback, true);
  assert.ok(r.milestones.every((m) => m.minutes <= ctx.budget * 0.9));
  assert.equal(r.problems.length, 0);
});

test('Tắt validator (RQ3): giữ nguyên bản nháp đầu', async () => {
  const llm = scripted([{ milestones: wk(2) }]);
  const r = await draftRoadmap({ ctx, validate: false, userBlock: () => '', callLlm: llm.callLlm });
  assert.equal(llm.calls.length, 1);
  assert.ok(r.problems.length > 0);
});
