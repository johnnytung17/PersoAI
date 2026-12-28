// Unit tests of the display-time translation helpers. Run: npm run build && node --test scripts/i18n-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { serverText } from '../../frontend/lib/serverText.ts'; // plain TypeScript, no build needed (Node ≥ 22.18)

const require = createRequire(import.meta.url);
const { describeDiff } = require('../dist/practice/grader.js');
const { mask, unmask, sameSlots, needsTranslation, textSlots, TEXT_KEYS, SKIP_KEYS } = require('../dist/i18n/text.js');

test('numbers and names are kept out of the text sent to the model', () => {
  const m = mask('Lan đã học 2/5 buổi, còn 120 phút', ['Lan']);
  assert.equal(m.key, '{p0} đã học {n0} buổi, còn {n1} phút');
  assert.equal(unmask(m.key, m.values), 'Lan đã học 2/5 buổi, còn 120 phút');
  assert.ok(sameSlots(m.key, '{p0} studied {n0} sessions, {n1} minutes left'));
  assert.ok(!sameSlots(m.key, '{p0} studied, {n1} minutes left'));
});

test('only text in the other language is translated', () => {
  assert.ok(needsTranslation('Nền tảng truy vấn SELECT', 'en'));
  assert.ok(!needsTranslation('Nền tảng truy vấn SELECT', 'vi'));
  assert.ok(needsTranslation('Review the basics of SQL joins', 'vi'));
  assert.ok(!needsTranslation('Review the basics of SQL joins', 'en'));
  for (const s of ['SELECT * FROM học_viên', 'Chương 1.pdf', 'lan@example.test', 'Thứ Năm, 05/11', 'LEFT JOIN']) assert.ok(!needsTranslation(s, 'en'), s);
});

test('quotes, notes and fixed profile answers are never touched', () => {
  const body = { title: 'a', note: 'b', sources: [{ title: 'c' }], status: 'd', fields: [{ key: 'preferred_times', value: 'Tối' }, { key: 'weaknesses', value: 'e' }], options: ['f'] };
  assert.deepEqual(textSlots(body, TEXT_KEYS, SKIP_KEYS).map((s) => s.get()).sort(), ['a', 'e', 'f']);
});

test('the SQL feedback written by the grader reads fully in English', () => {
  const none = { missingRows: 0, extraRows: 0, wrongColumns: 0, orderWrong: false };
  assert.equal(serverText(describeDiff({ ...none, missingRows: 3 }, 3, 3), 'en'), 'right number of columns (3/3) · 3 rows missing compared with the answer');
  for (const d of [{ missingRows: 1, extraRows: 1 }, { extraRows: 12 }, { orderWrong: true }, { wrongColumns: 1, missingRows: 5 }]) {
    const vi = describeDiff({ ...none, ...d }, 2, 3);
    assert.ok(!needsTranslation(serverText(vi, 'en'), 'en'), serverText(vi, 'en'));
    assert.equal(serverText(vi, 'vi'), vi);
  }
});

test('a choice field with more than a ready answer is translated, a ready answer is left to the screen', () => {
  const body = { fields: [{ key: 'explain_language', value: 'Tiếng Anh (US)' }, { key: 'explain_language', value: 'Tiếng Anh' }, { key: 'learning_style', value: 'Xem ví dụ' }] };
  assert.deepEqual(textSlots(body, TEXT_KEYS, SKIP_KEYS).map((x) => [x.get(), x.free]), [['Tiếng Anh (US)', true]]);
});
