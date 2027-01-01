// Which SQL exercises a task should get: what the task's words name ("LEFT JOIN", "truy vấn con với EXISTS") against what
// each exercise's own answer uses. Plain matching, no AI call, so the same task always gets the same exercises.
import { chapterDocs, chaptersIn, courseChapters, onlySessions, withoutChapters } from '../quiz/chapters';
import { focusOf, fold, rankSections, type CourseSection } from '../lessons/section-match';

/** The part of SQL an exercise trains: one family each, by the hardest thing its answer needs. */
type Family = 'select' | 'dml' | 'groupby' | 'join' | 'subquery';

/** A part of SQL a task can name. `test` = the exercise answers that train exactly this; without it the whole family does. */
type Skill = { id: string; family: Family; words: RegExp; raw?: RegExp; test?: RegExp; not?: RegExp; /** No exercise can train it: the sandbox cannot run it, or the bank has none. */ none?: boolean };

/** `words` are matched on the folded text (section-match.ts: no accents, one spelling per idea), `raw` on the text as written. */
const SKILLS: Skill[] = [
  { id: 'exists', family: 'subquery', words: /\bexists\b/, test: /\bEXISTS\b/i },
  { id: 'correlated', family: 'subquery', words: /\b(tuong quan|correlated)\b/, test: /=\s*\w+\.\w+/, not: /\bJOIN\b/i },
  { id: 'anyall', family: 'subquery', words: /$^/, raw: /\b(ANY|ALL)\b/, test: /\b(ANY|ALL)\s*\(/i },
  { id: 'in', family: 'subquery', words: /$^/, raw: /\bIN\b/, test: /\bIN\s*\(\s*SELECT/i },
  { id: 'fromselect', family: 'subquery', words: /\bsubquery (trong|o|in)( menh de)? (from|select)\b|\b(bang dan xuat|derived tables?)\b/, test: /FROM\s*\(\s*SELECT|^SELECT(?:(?!\bFROM\b)[\s\S])*\(\s*SELECT/i },
  { id: 'subquery', family: 'subquery', words: /\bsubquery\b/ },
  { id: 'self', family: 'join', words: /\bself join\b/, test: /\bFROM (\w+) \w+ JOIN \1\b/i },
  { id: 'cross', family: 'join', words: /$^/, raw: /\bcross[\s-]*join\b/i, test: /\bCROSS JOIN\b/i },
  { id: 'outer', family: 'join', words: /\bouterjoin\b/, test: /\b(LEFT|RIGHT|FULL)( OUTER)? JOIN\b/i },
  { id: 'inner', family: 'join', words: /\binnerjoin\b/, test: /\bJOIN\b/i, not: /\b(LEFT|RIGHT|FULL|CROSS)\b|\bFROM (\w+) \w+ JOIN \2\b/i },
  { id: 'join', family: 'join', words: /\bjoin\b/, raw: /phép nối|nối bảng|phép kết nối/i },
  { id: 'having', family: 'groupby', words: /\bhaving\b/, test: /\bHAVING\b/i },
  { id: 'aggregate', family: 'groupby', words: /\bhamtonghop\b/, raw: /\b(COUNT|SUM|AVG)\b/, test: /^(?!.*GROUP BY)/is },
  { id: 'groupby', family: 'groupby', words: /\bgroupby\b/, raw: /(?:tính|đếm|tổng|trung bình|thống kê)[^.;]*theo (?:từng )?nhóm/iu },
  { id: 'insert', family: 'dml', words: /\binsert\b/, test: /^INSERT\b/i },
  { id: 'update', family: 'dml', words: /\bupdate\b/, raw: /(?:sửa|cập nhật)\s*(?:,|và|hoặc)[^.;]*dữ liệu/i, test: /^UPDATE\b/i },
  { id: 'delete', family: 'dml', words: /\bdelete\b/, raw: /xo[áa]\s*(?:,|và|hoặc)[^.;]*dữ liệu|xóa\s*(?:,|và|hoặc)[^.;]*dữ liệu/i, test: /^DELETE\b/i },
  { id: 'transaction', family: 'dml', words: /\b(rollback|commit)\b/, test: /^(UPDATE|DELETE)\b/i },
  { id: 'dml', family: 'dml', words: /\bdml\b/ },
  { id: 'orderby', family: 'select', words: /\borderby\b/, test: /\bORDER BY\b/i },
  { id: 'distinct', family: 'select', words: /\bdistinct\b/, test: /\bDISTINCT\b/i },
  { id: 'like', family: 'select', words: /$^/, raw: /\bLIKE\b/, test: /\bI?LIKE\b/i },
  { id: 'between', family: 'select', words: /$^/, raw: /\bBETWEEN\b/, test: /\bBETWEEN\b/i },
  { id: 'view', family: 'select', words: /\bview\b/, none: true },
  { id: 'select', family: 'select', words: /\b(select|where|sql co ban|basic sql|truy van (co ban|don gian))\b/ },
];
const BASIC = SKILLS.find((s) => s.id === 'select')!;
const broad = (s: Skill) => !s.test && !s.none;

/** The parts of SQL a text names, in the order of the text; the whole family only when none of its parts is named. */
export function skillsIn(text: string): Skill[] {
  const folded = fold(text);
  const found = SKILLS.filter((s) => s.words.test(folded) || s.raw?.test(text.normalize('NFC')));
  // "Subquery trong FROM và SELECT" is not about the basic SELECT.
  const inside = found.some((s) => s.id === 'fromselect');
  return found.filter((s) => !(inside && s.id === 'select') && (!broad(s) || !found.some((o) => o !== s && o.family === s.family)));
}

/** An exercise of the bank; `sql` = its reference answer. */
export type Candidate = { id: number; kind: string; sql: string; done: boolean };

export function familyOf(e: { kind: string; sql: string }): Family {
  if (e.kind === 'sql_dml') return 'dml';
  if ((e.sql.match(/\bSELECT\b/gi) ?? []).length > 1) return 'subquery';
  if (/\b(GROUP BY|COUNT|SUM|AVG|MIN|MAX)\b/i.test(e.sql)) return 'groupby';
  return /\bJOIN\b/i.test(e.sql) ? 'join' : 'select';
}

/** Whether an exercise trains exactly what the skill names. */
function trains(s: Skill, e: Candidate): boolean {
  if (s.none) return false;
  const family = familyOf(e);
  if (!s.test) return family === s.family || (s.family === 'subquery' && /\(\s*SELECT\b/i.test(e.sql));
  if (s.not?.test(e.sql) || !s.test.test(e.sql)) return false;
  // "LEFT JOIN" is also trained by a LEFT JOIN with GROUP BY; an INSERT … SELECT is no exercise for a query task.
  return family === s.family || (s.family === 'join' && family === 'groupby');
}

/**
 * At most `count` exercises for the named skills: first the ones about exactly that, in turn from each skill, then others of
 * the same families. `fitting` counts the first kind.
 */
export function chooseExercises(skills: Skill[], bank: Candidate[], count: number): { ids: number[]; fitting: number } {
  const open = [...bank].sort((a, b) => a.id - b.id);
  const lists = (test: (s: Skill, e: Candidate) => boolean) => skills.map((s) => open.filter((e) => test(s, e)).sort((a, b) => Number(familyOf(a) !== s.family) - Number(familyOf(b) !== s.family)));
  const ids: number[] = [];
  const turns = (from: Candidate[][]) => {
    for (let i = 0; from.some((l) => i < l.length); i++) for (const l of from) if (l[i] && !ids.includes(l[i].id) && ids.length < count) ids.push(l[i].id);
  };
  turns(lists(trains));
  const fitting = ids.length;
  turns(lists((s, e) => familyOf(e) === s.family));
  return { ids, fitting };
}

/** Exercises per task unless it asks for more. */
export const TASK_EXERCISES = 5;
/** Most exercises one task can have (the CHECK on task_exercise.position allows as many). */
const MAX_TASK_EXERCISES = 15;

/** "Làm 8 bài JOIN", "đúng 6/8 bài": 8. A smaller number may count something else ("1 bài tóm tắt"), so it changes nothing. */
export function exerciseCount(text: string): number {
  const named = [...text.normalize('NFC').matchAll(/(?<![\d/])(?:\d{1,2}\s*\/\s*)?(\d{1,2})\s*(?:bài(?!\s*(?:giảng|học|viết|đọc|trắc))|exercises?\b|(?:câu )?(?:truy vấn|lệnh sql)|quer(?:y|ies)\b)/giu)].map((m) => Number(m[1]));
  return Math.min(MAX_TASK_EXERCISES, Math.max(TASK_EXERCISES, ...named));
}

/**
 * The parts of SQL a task is about; empty means the task has not reached SQL, so it gets no Lab. The title decides; then the
 * chapters it covers ("Ôn tập toàn bộ chương 4"), by the sections of their documents; then the expected output.
 */
export function taskSkills(task: { title: string; output: string }, sections: CourseSection[], docs: { id: number; name: string }[]): Skill[] {
  if (notRunnable(task.title)) return [];
  const named = skillsIn(task.title);
  if (named.length) return named;
  const file = docs.filter((d) => task.title.toLowerCase().includes(d.name.toLowerCase().replace(/\.[a-z0-9]{1,5}$/, ''))); // "Đọc Chapter4_session3.pdf"
  const chapters = chaptersIn(task.title, courseChapters(docs));
  const subject = focusOf(rankSections({ title: withoutSql(withoutChapters(task.title)) }, sections));
  if (file.length || (chapters.length && !subject.length)) {
    const files = file.length ? file.map((d) => ({ n: 0, ...d })) : chapterDocs(chapters, docs).found;
    const own = new Set((chapters.length === 1 ? onlySessions(task.title, files) : files).map((d) => d.id));
    const taught = sections.filter((s) => own.has(s.documentId));
    const other = new Set(taught.filter((s) => notRunnable(s.title)).map((s) => s.documentId)); // one such section tells what the file teaches
    const found = new Map(taught.filter((s) => !other.has(s.documentId)).flatMap((s) => skillsIn(s.title)).map((s) => [s.family, s]));
    if (found.size) return [...found.keys()].map((family) => SKILLS.find((s) => s.family === family && broad(s))!);
  }
  const wanted = skillsIn(task.output);
  return wanted.length ? wanted : SQL.test(`${task.title} ${task.output}`) ? [BASIC] : [];
}

const SQL = /(?<!\bt[\s-]?)\bsql\b/i;
/** Relational algebra has joins too, and a trigger has INSERT and UPDATE, but the sandbox can run neither. */
const notRunnable = (title: string) => /\b(daisoquanhe|trigger|procedure|udf)\b/.test(fold(title)) && !SQL.test(title);

/** "Chương 4: Ngôn ngữ SQL" names the whole chapter, not its one section with "SQL" in the title. */
export const withoutSql = (title: string) => title.replace(/(?<!\bt[\s-]?)\b(?:(?:ngôn ngữ|ngon ngu) )?sql(?: cơ bản| co ban)?(?![\p{L}\d])/giu, ' ');
