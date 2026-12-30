// Checks the course content in backend/content/csdl (see FORMAT.md there): structure, slide pages, quiz balance,
// and runs every SQL reference answer in the practice sandbox (role sv_sandbox, always rolled back).
// Usage (from the repo root): node backend/scripts/content-check.mjs [ch1 ch2 …]   (no argument: every chapter)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTENT = process.env.CONTENT_DIR || fileURLToPath(new URL('../content/csdl', import.meta.url));
const SLIDES = fileURLToPath(new URL('../content/csdl/slides', import.meta.url));
const LEVELS = ['cơ bản', 'trung bình', 'nâng cao'];
const QUIZ_LEVELS = ['nhớ', 'hiểu', 'vận dụng', 'lỗi thường gặp'];
const text = (v) => typeof v === 'string' && v.trim() !== '';
const texts = (v, min = 1, max = Infinity) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(text);

function sandbox(statements) {
  const sql = ['BEGIN', 'SET LOCAL ROLE sv_sandbox', "SET LOCAL statement_timeout = '2s'", ...statements, 'ROLLBACK'].join(';\n') + ';';
  return execFileSync('docker', ['exec', '-i', 'persoai-postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'persoai', '-d', 'persoai_sandbox', '-At', '-P', 'null=NULL'], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function checkSql(x, err) {
  const sorted = (s) => (x.orderMatters ? s : s.split('\n').sort().join('\n'));
  const all = [x.referenceSql, x.checkSql, ...(x.wrongSql ?? [])].filter(text);
  if (all.some((s) => s.includes(';') || s.includes('\\'))) return err('SQL không được chứa ";" hoặc "\\"');
  if (![2, 3, 4].includes(x.topicId)) err('topicId phải là 2, 3 hoặc 4');
  if (!text(x.referenceSql)) return err('thiếu referenceSql');
  if (!texts(x.wrongSql)) err('cần ít nhất 1 wrongSql');
  const dml = x.kind === 'sql_dml';
  if (dml && !text(x.checkSql)) return err('sql_dml cần checkSql');
  const run = (q) => sorted(sandbox(dml ? [q, x.checkSql] : [q]));
  let want;
  try { want = run(x.referenceSql); } catch (e) { return err(`referenceSql lỗi: ${String(e.stderr || e.message).trim()}`); }
  if (!want) err('referenceSql trả về rỗng');
  if (dml && want === sorted(sandbox([x.checkSql]))) err('referenceSql không làm thay đổi kết quả checkSql');
  for (const [i, w] of (x.wrongSql ?? []).entries()) {
    try { if (run(w) === want) err(`wrongSql[${i}] cho cùng kết quả với lời giải đúng`); } catch { /* an error is also a wrong answer */ }
  }
}

/** Returns { errors, warnings, chapters: [{ name, lessons, items, exercises }] } */
export function loadContent(only = []) {
  const errors = [], warnings = [], chapters = [], ids = new Set(), stems = new Map();
  const names = readdirSync(CONTENT).filter((n) => /^ch\d+$/.test(n)).sort();
  for (const name of only) if (!names.includes(name)) errors.push(`${name}: chưa có thư mục`);
  for (const name of names.filter((n) => !only.length || only.includes(n))) {
    const read = (file, key) => {
      const path = join(CONTENT, name, file);
      if (!existsSync(path)) { errors.push(`${name}/${file}: chưa có`); return []; }
      try {
        const list = JSON.parse(readFileSync(path, 'utf8'))[key];
        if (Array.isArray(list)) return list;
        errors.push(`${name}/${file}: thiếu mảng "${key}"`);
      } catch (e) { errors.push(`${name}/${file}: JSON hỏng (${e.message})`); }
      return [];
    };
    const unique = (id, err) => { if (!text(id) || ids.has(id)) err('id/ref thiếu hoặc trùng'); ids.add(id); };
    const lessons = read('lessons.json', 'lessons');
    const sections = new Map();
    for (const l of lessons) {
      const err = (m) => errors.push(`${l.id}: ${m}`);
      unique(l.id, err);
      const slide = join(SLIDES, String(l.doc).replace(/\.pdf$/, '.txt'));
      const pages = existsSync(slide) ? (readFileSync(slide, 'utf8').match(/^===== page \d+ =====/gm) ?? []).length : 0;
      if (existsSync(SLIDES) && !pages) err(`không thấy slide của "${l.doc}"`);
      if (!text(l.title) || !text(l.summary) || !texts(l.objectives)) err('thiếu title, summary hoặc objectives');
      if (!l.sections?.length) err('không có mục nào');
      for (const s of l.sections ?? []) {
        const serr = (m) => errors.push(`${s.id}: ${m}`);
        unique(s.id, serr);
        sections.set(s.id, { ...s, doc: l.doc, lessonPages: pages || Infinity });
        const [a, b] = s.pages ?? [];
        if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= a && b <= (pages || Infinity))) serr('pages không hợp lệ');
        if (!text(s.title) || !texts(s.points)) serr('thiếu title hoặc points');
        if (s.pitfalls && !texts(s.pitfalls, 0)) serr('pitfalls phải là chuỗi');
        if ((s.examples ?? []).some((e) => !text(e.title))) serr('ví dụ thiếu title');
        if (!Array.isArray(s.checks) || !s.checks.length || s.checks.some((c) => !text(c.q) || !text(c.a))) serr('checks cần q và a');
      }
    }
    const inSection = (x, err) => {
      const s = sections.get(x.section);
      if (!s) return err(`không có mục "${x.section}"`);
      if (!(Number.isInteger(x.page) && x.page >= 1 && x.page <= s.lessonPages)) err('page không hợp lệ');
    };
    const items = read('quiz.json', 'items');
    const keys = [0, 0, 0, 0];
    let longest = 0;
    for (const q of items) {
      const err = (m) => errors.push(`${q.ref}: ${m}`);
      unique(q.ref, err);
      inSection(q, err);
      if (!QUIZ_LEVELS.includes(q.level)) err(`level phải là ${QUIZ_LEVELS.join(', ')}`);
      if (!text(q.stem) || !text(q.hint) || !text(q.why_correct)) err('thiếu stem, hint hoặc why_correct');
      if (!texts(q.options, 4, 4)) { err('cần đúng 4 lựa chọn'); continue; }
      if (new Set(q.options.map((o) => o.trim().toLowerCase())).size !== 4) err('lựa chọn trùng nhau');
      if (!texts(q.why_wrong, 3, 3)) err('why_wrong cần đúng 3 giải thích');
      if (![0, 1, 2, 3].includes(q.key)) { err('key phải là 0–3'); continue; }
      keys[q.key] += 1;
      if (q.options.every((o, i) => i === q.key || o.length < q.options[q.key].length)) longest += 1;
      const stem = String(q.stem).trim().toLowerCase();
      if (stems.has(stem)) err(`trùng câu hỏi với ${stems.get(stem)}`);
      stems.set(stem, q.ref);
    }
    if (items.length >= 20) {
      if (keys.some((n) => n < items.length * 0.15 || n > items.length * 0.35)) errors.push(`${name}: key phân bố lệch ${keys.join('/')}`);
      if (longest > items.length * 0.4) errors.push(`${name}: ${longest}/${items.length} câu có đáp án đúng dài nhất (tối đa 40%)`);
    }
    for (const s of sections.keys()) if (!items.some((q) => q.section === s)) warnings.push(`${s}: chưa có câu trắc nghiệm`);
    const exercises = read('exercises.json', 'exercises');
    for (const x of exercises) {
      const err = (m) => errors.push(`${x.ref}: ${m}`);
      unique(x.ref, err);
      inSection(x, err);
      if (!LEVELS.includes(x.level) || !text(x.prompt) || !text(x.conceptHint)) err('thiếu level, prompt hoặc conceptHint');
      if (x.kind === 'written') { if (!texts(x.criteria, 2, 4) || !text(x.modelAnswer)) err('written cần 2–4 criteria và modelAnswer'); }
      else if (x.kind === 'sql_select' || x.kind === 'sql_dml') checkSql(x, err);
      else err('kind không hợp lệ');
    }
    chapters.push({ name, lessons, sections, items, exercises });
  }
  return { errors, warnings, chapters };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { errors, warnings, chapters } = loadContent(process.argv.slice(2));
  for (const c of chapters) console.log(`${c.name}: ${c.lessons.length} bài, ${c.sections.size} mục, ${c.items.length} câu, ${c.exercises.length} bài tập`);
  if (warnings.length) console.log(`Cảnh báo:\n- ${warnings.join('\n- ')}`);
  if (errors.length) { console.error(`${errors.length} lỗi:\n- ${errors.join('\n- ')}`); process.exit(1); }
  console.log('Đạt: 0 lỗi.');
}
