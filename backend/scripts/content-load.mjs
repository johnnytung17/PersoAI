// Loads the course content (backend/content/csdl) into the database: quiz questions as shared quiz_item rows marked
// 'generated' (AI written, not reviewed by a person) and SQL exercises into exercise. Written exercises and lessons are
// read from the files by the backend. Safe to run again: rows are matched by their ref.
// Usage (from the repo root): node backend/scripts/content-load.mjs
import { execFileSync } from 'node:child_process';
import { loadContent } from './content-check.mjs';

const { errors, chapters } = loadContent();
if (errors.length) { console.error(`${errors.length} lỗi, không nạp. Chạy content-check.mjs để xem.`); process.exit(1); }

const psql = (sql) => execFileSync('docker', ['exec', '-i', 'persoai-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', process.env.CONTENT_DB || 'persoai', '-At'], { input: sql, encoding: 'utf8' }).trim();
const docs = new Map(psql(`SELECT name, id FROM document WHERE owner_id IS NULL AND course_id = 'csdl'`).split('\n').filter(Boolean).map((l) => l.split('|')));
const quiz = [], sql = [];
for (const c of chapters) {
  for (const q of c.items) {
    const s = c.sections.get(q.section);
    if (!docs.has(s.doc)) { console.error(`Chưa có tài liệu dùng chung "${s.doc}" trong CSDL (khởi động ai-service và backend trước).`); process.exit(1); }
    quiz.push({ ...q, place: { documentId: Number(docs.get(s.doc)), doc: s.doc, pages: `tr.${q.page}`, topic: s.title } });
  }
  sql.push(...c.exercises.filter((x) => x.kind !== 'written'));
}
const lit = (v) => {
  const s = JSON.stringify(v);
  if (s.includes('$qb$')) throw new Error('Nội dung chứa $qb$.');
  return `$qb$${s}$qb$::jsonb`;
};
psql(`
BEGIN;
INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key, hint, why_correct, why_wrong, status, lang, place, content_ref)
SELECT NULL, 'csdl', NULL, 'generated', stem, options, key, hint, why_correct, why_wrong, 'active', 'vi', place, ref
  FROM jsonb_to_recordset(${lit(quiz)}) AS x(ref text, stem text, options jsonb, key int, hint text, why_correct text, why_wrong jsonb, place jsonb)
ON CONFLICT (content_ref) DO UPDATE SET stem = EXCLUDED.stem, options = EXCLUDED.options, key = EXCLUDED.key, hint = EXCLUDED.hint,
  why_correct = EXCLUDED.why_correct, why_wrong = EXCLUDED.why_wrong, place = EXCLUDED.place;
INSERT INTO exercise (code, course_id, topic_id, owner_id, kind, level, prompt, reference_sql, check_sql, order_matters, hint_concept, origin, status)
SELECT ref, 'csdl', "topicId", NULL, kind, level, prompt, "referenceSql", "checkSql", COALESCE("orderMatters", FALSE), "conceptHint", 'generated', 'active'
  FROM jsonb_to_recordset(${lit(sql)}) AS x(ref text, "topicId" int, kind text, level text, prompt text, "referenceSql" text, "checkSql" text, "orderMatters" boolean, "conceptHint" text)
ON CONFLICT (code) DO UPDATE SET topic_id = EXCLUDED.topic_id, kind = EXCLUDED.kind, level = EXCLUDED.level, prompt = EXCLUDED.prompt,
  reference_sql = EXCLUDED.reference_sql, check_sql = EXCLUDED.check_sql, order_matters = EXCLUDED.order_matters, hint_concept = EXCLUDED.hint_concept;
COMMIT;`);
console.log(`Đã nạp ${quiz.length} câu trắc nghiệm và ${sql.length} bài SQL.`);
