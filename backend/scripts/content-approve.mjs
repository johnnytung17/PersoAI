// Records that a person approved course content: stores a hash of the current text of each item in
// backend/content/csdl/reviewed.json. Edit an item afterwards and it counts as not reviewed again.
// Usage (from the repo root, backend built): node backend/scripts/content-approve.mjs <list.json | ref...>
// where refs are quiz refs (ch1-s1-q01) or lesson section ids (ch1-s1-1). Then run content-load.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { loadContent } from './content-check.mjs';

const { contentDir, readContent, readReviewed, quizReviewHash, sectionReviewHash } = createRequire(import.meta.url)('../dist/lessons/lesson-content.js');
const args = process.argv.slice(2);
const refs = args.length === 1 && args[0].endsWith('.json') ? JSON.parse(readFileSync(args[0], 'utf8')) : args;
if (!refs.length) { console.error('Thiếu mã câu hỏi hoặc mã mục.'); process.exit(1); }

const quiz = new Map(loadContent().chapters.flatMap((c) => c.items).map((q) => [q.ref, q]));
const sections = new Map(readContent().lessons.flatMap((l) => l.sections).map((s) => [s.id, s]));
const out = readReviewed();
const unknown = [];
for (const ref of refs) {
  if (quiz.has(ref)) out.quiz[ref] = quizReviewHash(quiz.get(ref));
  else if (sections.has(ref)) out.lessons[ref] = sectionReviewHash(sections.get(ref));
  else unknown.push(ref);
}
if (unknown.length) { console.error(`Không thấy: ${unknown.join(', ')}. Không ghi gì.`); process.exit(1); }
writeFileSync(join(contentDir(), 'reviewed.json'), JSON.stringify(out, null, 1));
console.log(`Đã ghi: ${Object.keys(out.quiz).length} câu trắc nghiệm, ${Object.keys(out.lessons).length} mục bài tinh gọn.`);
