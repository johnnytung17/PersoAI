// Loads the course content (backend/content/csdl) into the database: quiz questions as shared quiz_item rows marked
// 'reviewed' when reviewed.json holds their current text, else 'generated' (AI written, not reviewed by a person), and SQL exercises into exercise. Written exercises and lessons are
// read from the files by the backend. Safe to run again: rows are matched by their ref.
// Usage (from the repo root): node backend/scripts/content-load.mjs
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { loadContent } from './content-check.mjs';

// Needs a built backend (`npm run build`, or a running `nest start --watch`).
const { quizReviewHash, readReviewed } = createRequire(import.meta.url)('../dist/lessons/lesson-content.js');
const approved = readReviewed().quiz;

const { errors, chapters } = loadContent();
if (errors.length) { console.error(`${errors.length} lỗi, không nạp. Chạy content-check.mjs để xem.`); process.exit(1); }

const psql = (sql) => execFileSync('docker', ['exec', '-i', 'persoai-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', process.env.CONTENT_DB || 'persoai', '-At'], { input: sql, encoding: 'utf8' }).trim();
const docs = new Map(psql(`SELECT name, id FROM document WHERE owner_id IS NULL AND course_id = 'csdl'`).split('\n').filter(Boolean).map((l) => l.split('|')));
/** Topic of a section, by its title (first match). The five topics of seed.sql are reused; the others are created below. */
const TOPICS = [
  [/^ch1-/, null, 'Tổng quan CSDL'],
  [/^ch2-s1-/, null, 'Mô hình ER'],
  [/^ch2-s2-/, /khóa/i, 'Khóa'],
  [/^ch2-s2-/, null, 'Mô hình quan hệ'],
  [/^ch2-s3-/, null, 'Đại số quan hệ'],
  [/^ch3-s1-/, /khóa ứng viên/i, 'Khóa'],
  [/^ch3-s1-/, /^chuẩn hóa/i, 'Chuẩn hoá'],
  [/^ch3-s1-/, null, 'Phụ thuộc hàm'],
  [/^ch3-s2-/, null, 'Chuẩn hoá'],
  [/^ch4-s2-/, /hàm tổng hợp|group by/i, 'GROUP BY'],
  [/^ch4-s3-/, /subquery/i, 'Truy vấn con'],
  [/^ch4-s3-/, /join/i, 'JOIN'],
  [/^ch4-/, null, 'SQL cơ bản'],
  [/^ch5-/, null, 'Lập trình T-SQL'],
];
/** Questions whose answer is one fact of the slides, whatever level the file gives them. */
const RECALL = new Set(['ch1-s1-q07', 'ch1-s1-q08', 'ch1-s1-q16', 'ch1-s1-q20', 'ch1-s1-q23', 'ch1-s1-q24', 'ch2-s1-q04', 'ch2-s1-q08', 'ch2-s2-q04', 'ch2-s2-q08',
  'ch4-s1-q22', 'ch4-s2-q04', 'ch4-s2-q16', 'ch4-s2-q17', 'ch4-s2-q22', 'ch4-s2-q32', 'ch4-s3-q21', 'ch5-s2-q08', 'ch5-s2-q17', 'ch5-s2-q21']);
/** The four levels of the content files as the app's thinking skills; spotting a common mistake needs analysing. */
const SKILL = { 'nhớ': 'remember', 'hiểu': 'understand', 'vận dụng': 'apply', 'lỗi thường gặp': 'analyze' };
const topicOf = (section, title) => TOPICS.find(([id, words]) => id.test(section) && (!words || words.test(title)))?.[2];
const quiz = [], sql = [];
for (const c of chapters) {
  for (const q of c.items) {
    const s = c.sections.get(q.section);
    if (!docs.has(s.doc)) { console.error(`Chưa có tài liệu dùng chung "${s.doc}" trong CSDL (khởi động ai-service và backend trước).`); process.exit(1); }
    const topic = topicOf(q.section, s.title);
    if (!topic) { console.error(`${q.ref}: mục ${q.section} chưa được gắn chủ đề.`); process.exit(1); }
    quiz.push({ ...q, origin: approved[q.ref] === quizReviewHash(q) ? 'reviewed' : 'generated', topic, skill: RECALL.has(q.ref) ? 'remember' : (SKILL[q.level] ?? null), place: { documentId: Number(docs.get(s.doc)), doc: s.doc, pages: `tr.${q.page}`, topic: s.title } });
  }
  // The same topics as the questions, so that the results of both are counted together.
  for (const x of c.exercises) if (x.kind !== 'written') sql.push({ ...x, topic: topicOf(x.section, c.sections.get(x.section).title) });
}
const lit = (v) => {
  const s = JSON.stringify(v);
  if (s.includes('$qb$')) throw new Error('Nội dung chứa $qb$.');
  return `$qb$${s}$qb$::jsonb`;
};
psql(`
BEGIN;
INSERT INTO topic (course_id, owner_id, name, source)
SELECT 'csdl', NULL, x.name, 'seeded' FROM jsonb_array_elements_text(${lit([...new Set(quiz.map((q) => q.topic))])}) AS x(name)
 WHERE NOT EXISTS (SELECT 1 FROM topic t WHERE t.course_id = 'csdl' AND t.owner_id IS NULL AND t.name = x.name);
INSERT INTO quiz_item (user_id, course_id, topic_id, skill, origin, stem, options, key, hint, why_correct, why_wrong, status, lang, place, content_ref)
SELECT NULL, 'csdl', (SELECT MIN(t.id) FROM topic t WHERE t.course_id = 'csdl' AND t.owner_id IS NULL AND t.name = x.topic), skill,
       origin, stem, options, key, hint, why_correct, why_wrong, 'active', 'vi', place, ref
  FROM jsonb_to_recordset(${lit(quiz)}) AS x(ref text, origin text, topic text, skill text, stem text, options jsonb, key int, hint text, why_correct text, why_wrong jsonb, place jsonb)
ON CONFLICT (content_ref) DO UPDATE SET origin = EXCLUDED.origin, stem = EXCLUDED.stem, options = EXCLUDED.options, key = EXCLUDED.key, hint = EXCLUDED.hint,
  why_correct = EXCLUDED.why_correct, why_wrong = EXCLUDED.why_wrong, place = EXCLUDED.place, topic_id = EXCLUDED.topic_id, skill = EXCLUDED.skill;
INSERT INTO exercise (code, course_id, topic_id, owner_id, kind, level, prompt, reference_sql, check_sql, order_matters, hint_concept, origin, status)
SELECT ref, 'csdl', (SELECT MIN(t.id) FROM topic t WHERE t.course_id = 'csdl' AND t.owner_id IS NULL AND t.name = x.topic), NULL, kind, level, prompt, "referenceSql", "checkSql", COALESCE("orderMatters", FALSE), "conceptHint", 'generated', 'active'
  FROM jsonb_to_recordset(${lit(sql)}) AS x(ref text, topic text, kind text, level text, prompt text, "referenceSql" text, "checkSql" text, "orderMatters" boolean, "conceptHint" text)
ON CONFLICT (code) DO UPDATE SET topic_id = EXCLUDED.topic_id, kind = EXCLUDED.kind, level = EXCLUDED.level, prompt = EXCLUDED.prompt,
  reference_sql = EXCLUDED.reference_sql, check_sql = EXCLUDED.check_sql, order_matters = EXCLUDED.order_matters, hint_concept = EXCLUDED.hint_concept;
COMMIT;`);
console.log(`Đã nạp ${quiz.length} câu trắc nghiệm (${quiz.filter((q) => q.origin === 'reviewed').length} đã duyệt) và ${sql.length} bài SQL.`);
