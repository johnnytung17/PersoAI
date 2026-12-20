// Unit tests for the sync of built-in documents with ai-service's base corpus (planSharedSync).
// Pure function, no database or network. Run after building: npm run build && node --test scripts/shared-docs-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { planSharedSync, MISSING_FILE, REMOVED } = require('../dist/data/shared-docs.js');

const doc = (name, extra = {}) => ({ course: 'csdl', doc: name, chunks: 3, has_file: true, pages: 20, ...extra });
const row = (id, name, extra = {}) => ({ id, course_id: 'csdl', name, pages: 20, status: 'indexed', error: null, ...extra });

test('empty database: every document of the base corpus is added', () => {
  const p = planSharedSync([], [doc('A.pdf'), doc('B.pdf', { pages: 5 })], ['csdl']);
  assert.deepEqual(p.inserts, [
    { course: 'csdl', name: 'A.pdf', pages: 20, status: 'indexed', error: null },
    { course: 'csdl', name: 'B.pdf', pages: 5, status: 'indexed', error: null },
  ]);
  assert.deepEqual(p.updates, []);
});

test('already in sync: nothing to do (safe to run at every start)', () => {
  const p = planSharedSync([row(1, 'A.pdf')], [doc('A.pdf')], ['csdl']);
  assert.deepEqual(p, { inserts: [], updates: [], unknownCourses: [] });
});

test('page count changed → updated', () => {
  const p = planSharedSync([row(1, 'A.pdf')], [doc('A.pdf', { pages: 22 })], ['csdl']);
  assert.deepEqual(p.updates, [{ id: 1, pages: 22, status: 'indexed', error: null }]);
});

test('original PDF missing → still indexed (Q&A works) with an error about the slides', () => {
  const p = planSharedSync([row(1, 'A.pdf')], [doc('A.pdf', { has_file: false, pages: null })], ['csdl']);
  assert.deepEqual(p.updates, [{ id: 1, pages: null, status: 'indexed', error: MISSING_FILE }]);
});

test('document gone from the base corpus → failed with a reason, kept (not deleted)', () => {
  const p = planSharedSync([row(1, 'A.pdf'), row(2, 'Old.pdf')], [doc('A.pdf')], ['csdl']);
  assert.deepEqual(p.updates, [{ id: 2, pages: 20, status: 'failed', error: REMOVED }]);
  assert.deepEqual(planSharedSync([row(2, 'Old.pdf', { status: 'failed', error: REMOVED })], [], ['csdl']).updates, []);
});

test('document back in the base corpus → indexed again', () => {
  const p = planSharedSync([row(2, 'Old.pdf', { status: 'failed', error: REMOVED })], [doc('Old.pdf')], ['csdl']);
  assert.deepEqual(p.updates, [{ id: 2, pages: 20, status: 'indexed', error: null }]);
});

test('course not built-in in the database → skipped and reported once', () => {
  const p = planSharedSync([], [doc('A.pdf', { course: 'ctdl' }), doc('B.pdf', { course: 'ctdl' })], ['csdl']);
  assert.deepEqual(p.inserts, []);
  assert.deepEqual(p.unknownCourses, ['ctdl']);
});

test('same file name in two built-in courses → two documents', () => {
  const p = planSharedSync([row(1, 'A.pdf')], [doc('A.pdf'), doc('A.pdf', { course: 'ctdl' })], ['csdl', 'ctdl']);
  assert.deepEqual(p.inserts.map((d) => d.course), ['ctdl']);
  assert.deepEqual(p.updates, []);
});
