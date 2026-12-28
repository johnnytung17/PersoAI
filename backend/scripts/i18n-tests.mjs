// Unit tests of the display-time translation helpers. Run: npm run build && node --test scripts/i18n-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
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
