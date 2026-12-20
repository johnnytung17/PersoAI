/**
 * Does a course name typed by the student (or extracted from their survey) mean one of the built-in courses?
 * A built-in course (csdl) is shown to a student only when they named it this way, or have a goal or a document in it,
 * so a student of another major (e.g. business) never sees it. Pure function: no database.
 *
 * The match is on the whole name after normalizing (lowercase, no Vietnamese diacritics, no leading "môn", single spaces),
 * against the course's own name and code plus the aliases below. A longer name such as "Cơ sở dữ liệu nâng cao" or
 * "Phân tích dữ liệu" is a different course and does not match.
 */

export const BUILT_IN_ALIASES: Record<string, string[]> = {
  csdl: ['co so du lieu', 'csdl', 'database', 'databases', 'database systems', 'he co so du lieu', 'nhap mon co so du lieu', 'introduction to databases'],
};

export function normalizeCourseName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^mon (hoc )?/, '');
}

export type BuiltInCourse = { id: string; code: string; name: string };

export function matchBuiltInCourse(name: string, courses: BuiltInCourse[]): BuiltInCourse | undefined {
  const n = normalizeCourseName(name);
  if (!n) return undefined;
  return courses.find((c) => [c.name, c.code, ...(BUILT_IN_ALIASES[c.id] ?? [])].some((a) => normalizeCourseName(a) === n));
}
