// Unit tests for the uploaded question-bank reader (CSV and JSON). Pure functions, no database or network.
// Run after building: npm run build && node --test scripts/bank-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { parseBank, parseBankLines, parseCsv, checkReviewed, MAX_BANK_ROWS } = require('../dist/study/question-bank.js');

const HEAD = 'Câu hỏi,A,B,C,D,Đáp án,Giải thích,Gợi ý,Chủ đề';

test('CSV: valid rows, answer as letter, number or option text', () => {
  const csv = [
    HEAD,
    'Khoá chính dùng để làm gì?,Định danh dòng,Sắp xếp,Nối CSDL,Mã hoá,A,Không trùng và không NULL,,Khoá',
    'Lệnh nào lấy dữ liệu từ bảng?,INSERT,SELECT,DELETE,DROP,2,,,',
    'Lệnh nào xoá hẳn một bảng?,INSERT,SELECT,DELETE,DROP,DROP,,,',
  ].join('\r\n');
  const r = parseBank(csv, 'q.csv');
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.questions.map((q) => q.key), [0, 1, 3]);
  assert.equal(r.questions[0].whyCorrect, 'Không trùng và không NULL');
  assert.equal(r.questions[0].topic, 'Khoá');
  assert.equal(r.questions[1].hint, null);
});

test('CSV: semicolon delimiter, BOM, quoted commas and line breaks', () => {
  const csv = '\uFEFFcau hoi;a;b;c;d;dap an\n"Chọn đúng, trong các câu sau?\n(xuống dòng)";"x, y";z;w;v;B';
  const r = parseBank(csv, 'q.csv');
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.equal(r.questions[0].options[0], 'x, y');
  assert.equal(r.questions[0].key, 1);
});

test('CSV: missing columns and bad rows are reported with their row number', () => {
  assert.match(parseBank('Câu hỏi,A,B\nabc,1,2', 'q.csv').errors[0].message, /thiếu cột/);
  const csv = [HEAD, 'Câu hỏi hợp lệ nhé,1,2,3,4,A,,,', 'Ngắn,1,2,3,4,A,,,', 'Câu có hai lựa chọn giống,x,x,y,z,A,,,', 'Câu có đáp án lạ lắm,1,2,3,4,E,,,', 'Câu thiếu lựa chọn D,1,2,3,,A,,,'].join('\n');
  const r = parseBank(csv, 'q.csv');
  assert.equal(r.questions.length, 1);
  assert.deepEqual(r.errors.map((e) => e.row), [3, 4, 5, 6]);
});

test('CSV: the same question twice in one file is kept once', () => {
  const csv = [HEAD, 'Câu hỏi lặp lại này,1,2,3,4,A,,,', 'câu hỏi lặp lại này,1,2,3,4,B,,,'].join('\n');
  const r = parseBank(csv, 'q.csv');
  assert.equal(r.questions.length, 1);
  assert.match(r.errors[0].message, /Trùng/);
});

test('JSON: array or {items}, key 0-3, aliases and why_wrong', () => {
  const item = { question: 'Câu hỏi JSON có đủ dữ liệu', options: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'vì c', why_wrong: ['1', '2', '3'], topic: 'T' };
  for (const body of [[item], { items: [item] }]) {
    const r = parseBank(JSON.stringify(body), 'bank.json');
    assert.equal(r.errors.length, 0);
    assert.equal(r.questions[0].key, 2);
    assert.deepEqual(r.questions[0].whyWrong, ['1', '2', '3']);
  }
  assert.match(parseBank('{"a":1}', 'x.json').errors[0].message, /danh sách/);
  assert.match(parseBank('[{', 'x.json').errors[0].message, /cú pháp/);
});

test('limits: too many rows and too large a file are refused', () => {
  const many = Array.from({ length: MAX_BANK_ROWS + 1 }, (_, i) => ({ stem: `Câu hỏi số ${i} có nội dung`, options: ['a', 'b', 'c', 'd'], key: 0 }));
  assert.match(parseBank(JSON.stringify(many), 'x.json').errors[0].message, /tối đa/);
  assert.match(parseBank('x'.repeat(1_000_001), 'x.csv').errors[0].message, /1 MB/);
});

test('parseCsv keeps empty cells and ignores blank lines', () => {
  assert.deepEqual(parseCsv('a,,c\n\n1,2,\n', ','), [['a', '', 'c'], ['1', '2', '']]);
});

const L = (t) => t.trim().split('\n');

test('template: answer after each question, options on separate lines, wrapped lines, explanation and hint', () => {
  const r = parseBankLines(L(`
    ĐỀ ÔN TẬP CHƯƠNG 2
    Câu 1. Khoá chính dùng để làm gì
    trong một bảng quan hệ?
    A. Định danh duy nhất mỗi dòng
    B. Sắp xếp các dòng
    C. Nối hai CSDL
    D. Mã hoá dữ liệu
    Đáp án: A
    Giải thích: Khoá chính không trùng
    và không NULL.
    Gợi ý: nghĩ đến việc phân biệt hai dòng
    Câu 2: Lệnh SQL nào lấy dữ liệu từ bảng?
    A) INSERT
    B) SELECT
    C) DELETE
    D) DROP
    Đáp án đúng: B
    3. Lệnh nào xoá hẳn một bảng?
    a. INSERT
    b. SELECT
    c. UPDATE
    d. DROP TABLE
    Answer: D
  `));
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.deepEqual(r.questions.map((q) => q.key), [0, 1, 3]);
  assert.equal(r.questions[0].stem, 'Khoá chính dùng để làm gì trong một bảng quan hệ?');
  assert.equal(r.questions[0].whyCorrect, 'Khoá chính không trùng và không NULL.');
  assert.equal(r.questions[0].hint, 'nghĩ đến việc phân biệt hai dòng');
  assert.deepEqual(r.questions.map((q) => q.row), [1, 2, 3]);
});

test('template: four options on one line, and page numbers are ignored', () => {
  const r = parseBankLines(L(`
    Câu 1. Ngôn ngữ nào dùng để truy vấn CSDL quan hệ?
    A. SQL B. HTML C. CSS D. XML
    12
    Đáp án: A
  `));
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
  assert.deepEqual(r.questions[0].options, ['SQL', 'HTML', 'CSS', 'XML']);
});

test('template: answer table at the end of the file, with and without a heading line', () => {
  const body = (head) => L(`
    Câu 1. Khoá ngoại dùng để làm gì trong CSDL?
    A. Tham chiếu tới khoá chính của bảng khác
    B. Mã hoá
    C. Sắp xếp
    D. Xoá dòng
    Câu 2. Chuẩn hoá giúp giảm điều gì trong CSDL?
    A. Số cột
    B. Dư thừa dữ liệu
    C. Số bảng
    D. Số người dùng
    ${head}
  `);
  for (const head of ['Đáp án: 1-A 2-B', 'Bảng đáp án\n1. A\n2. B', 'ĐÁP ÁN\n1-A, 2-B']) {
    const r = parseBankLines(body(head));
    assert.equal(r.errors.length, 0, head + JSON.stringify(r.errors));
    assert.deepEqual(r.questions.map((q) => q.key), [0, 1], head);
  }
});

test('template: no answer in the file → rejected by question number, never guessed', () => {
  const r = parseBankLines(L(`
    Câu 1. Khoá chính dùng để làm gì trong bảng?
    A. Định danh
    B. Sắp xếp
    C. Nối
    D. Mã hoá
    Câu 2. Lệnh SQL nào lấy dữ liệu từ bảng?
    A. INSERT
    B. SELECT
    C. DELETE
    D. DROP
    Đáp án: B
    Câu 3. Thiếu một lựa chọn trong câu hỏi này nhé?
    A. x1
    B. x2
    C. x3
    Đáp án: A
  `));
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].row, 2);
  assert.match(r.errors[0].message, /^Câu 1: không tìm thấy đáp án/);
  assert.match(r.errors[1].message, /^Câu 3: /);
});

test('template: nothing recognisable and too many questions', () => {
  assert.match(parseBankLines(['Chỉ là một đoạn văn bình thường', 'không có câu hỏi nào']).errors[0].message, /Không thấy câu hỏi/);
  const many = Array.from({ length: MAX_BANK_ROWS + 1 }, (_, i) => `Câu ${(i % 99) + 1}. Câu hỏi số ${i} có nội dung\nA. a\nB. b\nC. c\nD. d\nĐáp án: A`).join('\n').split('\n');
  assert.match(parseBankLines(many).errors[0].message, /tối đa/);
});

test('reviewed questions (after a scan) go through the same checks', () => {
  const ok = checkReviewed({ stem: 'Khoá chính dùng để làm gì?', options: ['Định danh dòng', 'Sắp xếp', 'Nối bảng', 'Mã hoá'], key: 0, whyCorrect: 'Không trùng', topic: 'Khoá', junk: 'x' });
  assert.equal(typeof ok, 'object');
  assert.equal(ok.key, 0);
  assert.equal(ok.whyCorrect, 'Không trùng');
  assert.equal(checkReviewed({ stem: 'Khoá chính dùng để làm gì?', options: ['a', 'b', 'c', 'd'], key: 'C' }).key, 2);
  for (const bad of [null, 'x', { stem: 'Ngắn', options: ['a', 'b', 'c', 'd'], key: 0 }, { stem: 'Câu đủ dài để hợp lệ', options: ['a', 'b', 'c'], key: 0 }, { stem: 'Câu đủ dài để hợp lệ', options: ['a', 'a', 'c', 'd'], key: 0 }, { stem: 'Câu đủ dài để hợp lệ', options: ['a', 'b', 'c', 'd'], key: 7 }, { stem: 'Câu đủ dài để hợp lệ', options: ['a', 'b', 'c', 'd'] }]) {
    assert.equal(typeof checkReviewed(bad), 'string', JSON.stringify(bad));
  }
});

test('workbook numbering "2.5.", roman-numeral lines in the stem, and a fifth option A–E that must not be glued to D', () => {
  const lines = [
    '2.5. Đặc điểm của hiệu ứng cảm ứng:', 'A. Chỉ xuất hiện trong các hợp chất không no', 'B. Tắt dần theo mạch C', 'C. Không tắt dần theo mạch C', 'D. a và b', 'Đáp án: B',
    '2.7. Trong những nhóm thế sau, nhóm thế nào có cả 2 hiệu ứng -I và +M?', 'I) -CN', 'II) -NO₂', 'III) -OH', 'IV) -NH₂', 'A. III', 'B. II', 'C. I và II', 'D. IV', 'E. III và IV', 'Đáp án: E',
    '2.10. Trong những nhóm thế sau, nhóm thế nào có hiệu ứng -M?', 'I) -CN', 'II) -OCH₃', 'A. I', 'B. II', 'C. III', 'D. IV', 'E. I và IV',
    '2.11. Nhóm thế nào có hiệu ứng -I trong số này?', 'I) -CN', 'II) -NO₂', 'A. III', 'B. II', 'C. I và II', 'D. IV', 'Đáp án: C',
  ];
  const r = parseBankLines(lines);
  assert.deepEqual(r.questions.map((q) => q.label), ['2.5', '2.11']);
  assert.deepEqual(r.questions.map((q) => q.key), [1, 2]);
  assert.equal(r.questions[1].stem, 'Nhóm thế nào có hiệu ứng -I trong số này? I) -CN II) -NO₂');
  assert.deepEqual(r.questions[1].options, ['III', 'II', 'I và II', 'IV']);
  assert.deepEqual(r.errors.map((e) => e.message.split(':')[0]), ['Câu 2.7', 'Câu 2.10']); // "2.10", not "2.1"
  assert.match(r.errors[0].message, /5 lựa chọn/);
  assert.equal(r.questions[0].options[3], 'a và b'); // option D of 2.5 untouched
});
