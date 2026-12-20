// Loads reviewed quiz questions from backend/db/quiz-bank.json into quiz_item (M7).
// Only items with review.status = 'approved' and a reviewer name are loaded, as shared questions
// (user_id NULL, origin 'reviewed'). Running it again skips questions already loaded (same course + stem).
// Usage (from the repo root, PostgreSQL in Docker `persoai-postgres`):
//   node backend/scripts/load-quiz-bank.mjs --preview   checks the file and writes docs/quiz-review.md, no DB write
//   node backend/scripts/load-quiz-bank.mjs             checks the file and loads the approved items
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const preview = process.argv.includes('--preview');
const bank = JSON.parse(readFileSync(process.env.QUIZ_BANK || root('backend/db/quiz-bank.json'), 'utf8')); // QUIZ_BANK: other file, for testing
const LETTERS = ['A', 'B', 'C', 'D'];

function psql(sql) {
  return execFileSync('docker', ['exec', '-i', 'persoai-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', 'persoai', '-At'], {
    input: sql,
    encoding: 'utf8',
  }).trim();
}

// ---- Check every item, approved or not ----
const errors = [];
const refs = new Set();
for (const it of bank.items) {
  const e = (m) => errors.push(`${it.ref ?? '?'}: ${m}`);
  if (!it.ref || refs.has(it.ref)) e('ref thiếu hoặc trùng');
  refs.add(it.ref);
  if (!Number.isInteger(it.topic_id)) e('topic_id không hợp lệ');
  if (typeof it.stem !== 'string' || !it.stem.trim()) e('thiếu câu hỏi');
  if (!Array.isArray(it.options) || it.options.length !== 4 || it.options.some((o) => typeof o !== 'string' || !o.trim())) e('cần đúng 4 lựa chọn khác rỗng');
  else if (new Set(it.options.map((o) => o.trim().toLowerCase())).size !== 4) e('có lựa chọn trùng nhau');
  if (!Number.isInteger(it.key) || it.key < 0 || it.key > 3) e('key phải là 0–3');
  if (!Array.isArray(it.why_wrong) || it.why_wrong.length !== 3) e('why_wrong cần đúng 3 giải thích');
  if (!it.why_correct) e('thiếu why_correct');
  if (!it.source?.doc || !it.source?.page) e('thiếu nguồn slide');
  const st = it.review?.status;
  if (!['pending', 'approved', 'rejected'].includes(st)) e(`review.status '${st}' không hợp lệ`);
  if (st === 'approved' && !(it.review.reviewer && String(it.review.reviewer).trim())) e('đã duyệt nhưng thiếu reviewer');
}
if (errors.length) {
  console.error(`File có ${errors.length} lỗi, không nạp:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
const count = (s) => bank.items.filter((i) => i.review.status === s).length;
console.log(`${bank.items.length} câu: ${count('approved')} đã duyệt, ${count('pending')} chờ duyệt, ${count('rejected')} bị loại.`);

if (preview) {
  const md = [
    '# Duyệt ngân hàng quiz CSDL (M7)',
    '',
    `Sinh từ \`backend/db/quiz-bank.json\` lúc ${new Date().toISOString()}. Sửa và duyệt trong file JSON (review.status, reviewer, date), không sửa file này.`,
    '',
  ];
  for (const it of bank.items) {
    md.push(`## ${it.ref} · ${it.topic} · ${it.review.status}`, '', it.stem, '');
    it.options.forEach((o, i) => md.push(`- ${LETTERS[i]}. ${o}${i === it.key ? '  ✅' : ''}`));
    md.push('', `- Gợi ý: ${it.hint}`, `- Vì sao đúng: ${it.why_correct}`);
    let w = 0;
    it.options.forEach((_, i) => {
      if (i !== it.key) md.push(`- Vì sao ${LETTERS[i]} sai: ${it.why_wrong[w++]}`);
    });
    md.push(`- Nguồn: ${it.source.doc}, ${it.source.page}`);
    if (it.review.note) md.push(`- Ghi chú: ${it.review.note}`);
    md.push('');
  }
  writeFileSync(root('docs/quiz-review.md'), md.join('\n'), 'utf8');
  console.log('Đã ghi docs/quiz-review.md (không ghi CSDL).');
  process.exit(0);
}

// ---- Load approved items ----
const approved = bank.items.filter((i) => i.review.status === 'approved');
if (!approved.length) {
  console.log('Chưa có câu nào được duyệt; không nạp gì.');
  process.exit(0);
}
const topics = new Map(
  psql(`SELECT id, name FROM topic WHERE course_id = '${bank.course}' AND owner_id IS NULL;`)
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('|'))
    .map(([id, name]) => [Number(id), name]),
);
const wrongTopic = approved.filter((i) => topics.get(i.topic_id) !== i.topic);
if (wrongTopic.length) {
  console.error(`topic_id không khớp tên chủ đề trong CSDL: ${wrongTopic.map((i) => `${i.ref} (${i.topic_id} ≠ ${i.topic})`).join(', ')}`);
  process.exit(1);
}
const rows = approved.map((i) => ({
  topic_id: i.topic_id,
  stem: i.stem.trim(),
  options: i.options.map((o) => o.trim()),
  key: i.key,
  hint: i.hint ?? null,
  why_correct: i.why_correct,
  why_wrong: i.why_wrong,
}));
const payload = JSON.stringify(rows);
if (payload.includes('$qb$')) throw new Error('Nội dung chứa chuỗi $qb$; không nạp được an toàn.');
const inserted = psql(`
WITH src AS (
  SELECT * FROM jsonb_to_recordset($qb$${payload}$qb$::jsonb)
    AS x(topic_id int, stem text, options jsonb, key int, hint text, why_correct text, why_wrong jsonb)
)
INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key, hint, why_correct, why_wrong, status)
SELECT NULL, '${bank.course}', topic_id, 'reviewed', stem, options, key, hint, why_correct, why_wrong, 'active' FROM src
WHERE NOT EXISTS (SELECT 1 FROM quiz_item q WHERE q.user_id IS NULL AND q.course_id = '${bank.course}' AND q.stem = src.stem)
RETURNING id;`);
const n = inserted ? inserted.split('\n').filter(Boolean).length : 0;
const total = psql(`SELECT COUNT(*) FROM quiz_item WHERE user_id IS NULL AND course_id = '${bank.course}' AND origin = 'reviewed' AND status = 'active';`);
console.log(`Đã nạp ${n} câu mới (${approved.length - n} câu đã có từ trước). Ngân hàng dùng chung hiện có ${total} câu đã duyệt.`);
