// Which chapters, documents and sections a task is about (no server, no database). Build first (npm run build), then:
//   node backend/scripts/task-match-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chapterDocs, chapterNumbers, chapterShares, chaptersOf, isReview, isTest, namedCount } = require('../dist/quiz/chapters.js');
const { quizGoal } = require('../dist/quiz/goal.js');
const { documentTopics, focusOf, materialFor, rankSections } = require('../dist/lessons/section-match.js');
const { withMaterials } = require('../dist/plan/plan-generator.service.js');
const { checkSql } = require('../dist/practice/sql-guard.js');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass++;
  } catch (e) {
    fail++;
    console.log(`FAIL  ${name}  — ${e.message}`);
  }
}

// The names of the ready-made slides: no space before the number, several files per chapter.
const FILES = ['Chapter1_Introduction', 'Chapter2_session1', 'Chapter2_session2', 'Chapter2_session3', 'Chapter3_session1', 'Chapter3_session2', 'Chapter4_session1', 'Chapter4_session2', 'Chapter4_session3', 'Chapter5_session1', 'Chapter5_session2'].map((n, i) => ({ id: 10 + i, name: `${n}.pdf` }));

for (const [text, want] of [
  ['Làm đề thi thử tổng hợp chương 1, 2, 3 (30 câu)', [1, 2, 3]],
  ['On tap tong hop chuong 1, 2, 3', [1, 2, 3]],
  ['Ôn chương một, hai, ba', [1, 2, 3]],
  ['Ôn chương I, II và III', [1, 2, 3]],
  ['CHƯƠNG 1 VÀ 2', [1, 2]],
  ['từ chương 1 đến chương 3', [1, 2, 3]],
  ['Chapters 1-3 review', [1, 2, 3]],
  ['Đọc chương 2 và vi phạm khóa', [2]],
  ['Đọc chương 2, 30 câu', [2]],
  ['Chương 3 và 4 bài tập', [3]],
  ['Đọc Chapter4_session3.pdf và Chapter5_session1.pdf', []],
  ['Học trong chương trình 2 tuần', []],
])
  check(`số chương: ${text}`, () => assert.deepEqual(chapterNumbers(text), want));
check('một chương không phải nhiệm vụ nhiều chương', () => assert.deepEqual(chaptersOf('Đọc chương 3'), []));
check('ôn cả chương', () => assert.deepEqual(['Ôn tập toàn bộ chương 4', 'Đọc chương 4'].map(isReview), [true, false]));

check('tên file thật: mỗi chương lấy đủ các file', () => {
  const r = chapterDocs([1, 2, 3], FILES);
  assert.deepEqual([r.found.map((d) => d.id), r.missing], [[10, 11, 12, 13, 14, 15], []]);
  assert.deepEqual(chapterShares(30, r.found), [10, 4, 3, 3, 5, 5]);
  assert.deepEqual(chapterDocs([1, 12, 9], FILES).missing, [12, 9]);
});
check('file "Chương 2.pdf" thắng "Chương 2 LKHH.pdf"', () => {
  const docs = [{ id: 1, name: 'Chương 2 LKHH.pdf' }, { id: 3, name: 'Chuong 2.pdf' }, { id: 4, name: 'Chương 20.pdf' }];
  assert.deepEqual(chapterDocs([2], docs).found.map((d) => d.id), [3]);
});
check('số câu và mục tiêu', () => {
  assert.equal(namedCount({ title: 'Mock test (30 questions)', output: '' }), 30);
  assert.equal(isTest('Mock test (30 questions)'), true);
  const t = { title: 'Làm đề ôn 30 câu', output: 'x', criterion: 'Đạt 24/30' };
  assert.deepEqual([isTest(t.title), namedCount(t), quizGoal(t)], [true, 30, { need: 24, total: 30 }]);
  assert.equal(quizGoal({ title: 'Làm quiz', output: 'x', criterion: 'Xong 3/4 bài' }), null);
  assert.equal(quizGoal({ title: 'Viết SQL', output: 'x', criterion: 'Đúng 4/5 câu' }), null);
});

const section = (doc, title, text = '') => ({ documentId: FILES.find((f) => f.name.startsWith(doc)).id, doc: `${doc}.pdf`, title, text });
const SECTIONS = [
  section('Chapter2_session1', 'ER model: entity, strong và weak entity'),
  section('Chapter2_session2', 'Các loại khóa'),
  section('Chapter2_session3', 'Cartesian product và inner join'),
  section('Chapter3_session1', 'Phụ thuộc hàm (functional dependency)'),
  section('Chapter3_session2', 'Dạng chuẩn 3 (3NF)'),
  section('Chapter3_session2', 'Boyce-Codd Normal Form (BCNF)'),
  section('Chapter4_session1', 'Thêm dữ liệu với INSERT'),
  section('Chapter4_session2', 'SELECT cơ bản, so sánh, cột tính toán'),
  section('Chapter4_session2', 'GROUP BY, HAVING và thứ tự xử lý'),
  section('Chapter4_session3', 'EXISTS và correlated subquery'),
  section('Chapter4_session3', 'Inner join, alias và self join', 'JOIN hai bảng. JOIN ba bảng. JOIN trong SQL.'),
  section('Chapter5_session2', 'Stored procedure cơ bản'),
];
for (const [title, wrong, want] of [
  ['Viết câu SELECT cơ bản', 'Chapter2_session1', 'Chapter4_session2'],
  ['Tách lược đồ về BCNF', 'Chapter2_session3', 'Chapter3_session2'],
  ['Chuẩn hoá đến dạng chuẩn 3', 'Chapter3_session1', 'Chapter3_session2'],
  ['Luyện truy vấn con với EXISTS', 'Chapter4_session1', 'Chapter4_session3'],
  ['Viết thủ tục lưu trữ', 'Chapter4_session1', 'Chapter5_session2'],
])
  check(`tài liệu: ${title}`, () => assert.equal(materialFor({ title, material: `${wrong}.pdf` }, SECTIONS), `${want}.pdf`));
check('không rõ nội dung thì giữ lựa chọn của AI', () => {
  assert.equal(materialFor({ title: 'Ghi chú lại kiến thức tuần', material: 'Chapter2_session1.pdf' }, SECTIONS), 'Chapter2_session1.pdf');
  assert.equal(materialFor({ title: 'Kiểm tra lại các bài tập đã sai', output: 'Ghi lại các lỗi về khóa', material: 'Chapter2_session1.pdf' }, SECTIONS), 'Chapter2_session1.pdf');
  assert.equal(materialFor({ title: 'Phép JOIN', material: 'Chapter2_session3.pdf' }, SECTIONS), 'Chapter2_session3.pdf'); // both files teach it
});
check('nhiệm vụ nêu chương thì tài liệu nằm trong chương đó', () => {
  const task = (title, material) => ({ date: '', time: null, minutes: 30, title, output: '', criteria: '', material });
  const got = withMaterials([task('Đọc chương 3: BCNF', 'Chapter2_session3.pdf'), task('Ôn chương 1, 2', 'Chapter4_session1.pdf'), task('Ôn chương 9', 'Chapter4_session1.pdf')], SECTIONS, FILES);
  assert.deepEqual(got.map((t) => t.material), ['Chapter3_session2.pdf', 'Chapter1_Introduction.pdf', 'Chapter4_session1.pdf']);
});
check('mục của bài học', () => {
  assert.deepEqual(focusOf(rankSections({ title: 'Truy vấn con với EXISTS' }, SECTIONS)), ['EXISTS và correlated subquery']);
  assert.deepEqual(focusOf(rankSections({ title: 'Dạng chuẩn 3NF và BCNF' }, SECTIONS)).sort(), ['Boyce-Codd Normal Form (BCNF)', 'Dạng chuẩn 3 (3NF)']);
  assert.deepEqual(focusOf(rankSections({ title: 'Ôn tập tổng hợp' }, SECTIONS)), []);
  assert.equal(documentTopics([]), null);
});
check('SQL: chặn format() tạo chuỗi khổng lồ, không chặn cột tên format', () => {
  assert.equal(checkSql(`SELECT format('%540000000s', 'x')`).ok, false);
  assert.equal(checkSql(`SELECT "format" ('%5s', 'x')`).ok, false);
  assert.equal(checkSql('SELECT format FROM san_pham').ok, true);
});

console.log(`Tổng: ${pass} đạt, ${fail} lỗi.`);
process.exitCode = fail ? 1 : 0;
