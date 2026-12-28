// English input of the time fields → the form the plan rules read. Run after `npm run build`:
//   node --test scripts/profile-language-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { canonicalValue } = require('../dist/profile/time-words.js');
const { parseBusySlots } = require('../dist/profile/busy-slots.js');
const { profileIssues, fieldNumber } = require('../dist/profile/profile-checks.js');

test('busy hours typed in English', () => {
  const cases = {
    'Wed all day; Thu 18:00–22:00': 'T4 cả ngày; T5 18:00–22:00',
    'Busy all Wednesday, Thursday 18:00–22:00': 'T4 cả ngày; T5 18:00–22:00',
    'Mon-Fri evenings': 'T2, T3, T4, T5, T6 tối',
    'Saturday from 6pm to 10pm': 'T7 18:00–22:00',
    'Tuesday and Thursday mornings': 'T3, T5 sáng',
    'on Sunday afternoon': 'CN chiều',
    'weekends all day': 'T7, CN cả ngày',
    none: 'Không có',
  };
  for (const [typed, saved] of Object.entries(cases)) assert.equal(canonicalValue('busy_slots', typed), saved, typed);
});

test('Vietnamese busy hours stay as typed, and two days with their own times are both read', () => {
  for (const s of ['T4 cả ngày; T5 18:00–22:00', 'T3, T5 sáng', 'Thứ Hai tối', 'Không có']) assert.equal(canonicalValue('busy_slots', s), s);
  assert.equal(parseBusySlots(canonicalValue('busy_slots', 'T2 sáng, T3 chiều')).length, 2);
  assert.equal(parseBusySlots(canonicalValue('busy_slots', 'T2-T6 tối')).length, 5);
});

test('rest days, preferred time and ready answers', () => {
  assert.equal(canonicalValue('rest_days', 'Sunday'), 'Chủ Nhật');
  assert.equal(canonicalValue('rest_days', 'Saturday and Sunday'), 'Thứ Bảy, Chủ Nhật');
  assert.equal(canonicalValue('rest_days', 'No rest day'), 'Không nghỉ');
  assert.equal(canonicalValue('preferred_times', 'Evening'), 'Tối');
  assert.equal(canonicalValue('preferred_times', 'Buổi tối'), 'Tối');
  assert.equal(canonicalValue('preferred_times', 'evenings after 8pm'), 'tối sau 20:00');
  assert.equal(canonicalValue('learning_style', 'Examples'), 'Xem ví dụ');
  assert.equal(canonicalValue('semester_goal', 'Pass on Monday'), 'Pass on Monday');
});

test('numbers with English units, and unreadable busy hours are reported', () => {
  assert.equal(fieldNumber('weekly_budget_min', '240 minutes per week'), 240);
  assert.equal(fieldNumber('work_hours_week', '8 hours'), 8);
  assert.ok(Number.isNaN(fieldNumber('weekly_budget_min', '4 hours')));
  assert.deepEqual(profileIssues({ busy_slots: 'whenever my boss calls' }).map((i) => [i.key, i.level]), [['busy_slots', 'error']]);
  assert.deepEqual(profileIssues({ busy_slots: 'Wed all day', rest_days: 'Sunday' }), []);
});
