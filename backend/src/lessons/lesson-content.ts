// Reads the course content files (backend/content/csdl/chN/lessons.json + exercises.json, see FORMAT.md there).
// Read on every request: the files are small and may be edited while the server runs. A missing folder or a broken
// file or entry only means "no lesson", never an error.
import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export type LessonExample = { title: string; text?: string; code?: string; table?: { columns: string[]; rows: string[][] } };
export type LessonSection = { id: string; title: string; pages: [number, number]; points: string[]; examples: LessonExample[]; pitfalls: string[]; checks: { q: string; a: string }[] };
export type Lesson = { id: string; doc: string; title: string; summary: string; objectives: string[]; sections: LessonSection[]; reviewed?: boolean };
/** A written exercise. `modelAnswer` stays on the server until the student has submitted an answer. */
export type WrittenExercise = { ref: string; section: string; page: number | null; level: string; prompt: string; conceptHint: string; criteria: string[]; modelAnswer: string };

export const contentDir = () => process.env.CONTENT_DIR || join(__dirname, '..', '..', 'content', 'csdl');

/**
 * What a person approved, stored in reviewed.json as hashes of the approved text (content-approve.mjs), so an item edited
 * afterwards counts as not reviewed again. Hints, explanations of wrong options, lesson summaries and objectives were not
 * part of the review and are left out.
 */
export type Reviewed = { quiz: Record<string, string>; lessons: Record<string, string> };

const hash = (parts: unknown): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const quizReviewHash = (q: { stem: string; options: string[]; key: number; why_correct: string }): string => hash([q.stem, q.options, q.key, q.why_correct]);
export const sectionReviewHash = (s: LessonSection): string =>
  hash([s.points, s.examples.map((e) => [e.title, e.text ?? '', e.code ?? '', e.table?.columns ?? [], e.table?.rows ?? []]), s.pitfalls, s.checks.map((c) => [c.q, c.a])]);

export function readReviewed(dir = contentDir()): Reviewed {
  try {
    const r = JSON.parse(readFileSync(join(dir, 'reviewed.json'), 'utf8').replace(/^\uFEFF/, '')) as Partial<Reviewed>;
    return { quiz: r.quiz ?? {}, lessons: r.lessons ?? {} };
  } catch {
    return { quiz: {}, lessons: {} };
  }
}

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const objs = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object' && !Array.isArray(x)) : []);

function example(e: Raw): LessonExample | null {
  if (!str(e.title)) return null;
  const t = (e.table ?? {}) as Raw;
  const columns = Array.isArray(t.columns) ? t.columns.map(String) : [];
  const rows = Array.isArray(t.rows) ? t.rows.filter(Array.isArray).map((r: unknown[]) => r.map((c) => (c === null ? 'NULL' : String(c)))) : [];
  return {
    title: str(e.title),
    ...(str(e.text) ? { text: str(e.text) } : {}),
    ...(str(e.code) ? { code: String(e.code).replace(/\s+$/, '') } : {}),
    ...(columns.length ? { table: { columns, rows } } : {}),
  };
}

function section(s: Raw): LessonSection | null {
  const [a, b] = Array.isArray(s.pages) ? s.pages : [];
  const points = strs(s.points);
  if (!str(s.id) || !str(s.title) || !points.length || !Number.isInteger(a) || !Number.isInteger(b)) return null;
  return {
    id: str(s.id),
    title: str(s.title),
    pages: [a as number, b as number],
    points,
    examples: objs(s.examples).map(example).filter((e): e is LessonExample => !!e),
    pitfalls: strs(s.pitfalls),
    checks: objs(s.checks).map((c) => ({ q: str(c.q), a: str(c.a) })).filter((c) => c.q && c.a),
  };
}

function lesson(l: Raw): Lesson | null {
  const sections = objs(l.sections).map(section).filter((s): s is LessonSection => !!s);
  if (!str(l.id) || !str(l.doc) || !str(l.title) || !sections.length) return null;
  return { id: str(l.id), doc: str(l.doc), title: str(l.title), summary: str(l.summary), objectives: strs(l.objectives), sections };
}

function written(x: Raw): WrittenExercise | null {
  const criteria = strs(x.criteria);
  if (x.kind !== 'written' || !str(x.ref) || !str(x.section) || !str(x.prompt) || !criteria.length || !str(x.modelAnswer)) return null;
  return {
    ref: str(x.ref),
    section: str(x.section),
    page: Number.isInteger(x.page) ? (x.page as number) : null,
    level: str(x.level),
    prompt: str(x.prompt),
    conceptHint: str(x.conceptHint),
    criteria,
    modelAnswer: str(x.modelAnswer),
  };
}

export function readContent(dir = contentDir()): { lessons: Lesson[]; exercises: WrittenExercise[] } {
  const lessons: Lesson[] = [];
  const exercises: WrittenExercise[] = [];
  let chapters: string[] = [];
  try {
    chapters = readdirSync(dir).filter((n) => /^ch\d+$/.test(n)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  } catch {
    return { lessons, exercises };
  }
  const list = (chapter: string, file: string, key: string): Raw[] => {
    try {
      return objs((JSON.parse(readFileSync(join(dir, chapter, file), 'utf8').replace(/^\uFEFF/, '')) as Raw)?.[key]);
    } catch {
      return [];
    }
  };
  for (const c of chapters) {
    lessons.push(...list(c, 'lessons.json', 'lessons').map(lesson).filter((l): l is Lesson => !!l));
    exercises.push(...list(c, 'exercises.json', 'exercises').map(written).filter((x): x is WrittenExercise => !!x));
  }
  const approved = readReviewed(dir).lessons;
  for (const l of lessons) l.reviewed = l.sections.every((s) => approved[s.id] === sectionReviewHash(s));
  return { lessons, exercises };
}
