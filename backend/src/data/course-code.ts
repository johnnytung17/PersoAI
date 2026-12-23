/**
 * Course codes are made by the system, never typed, so they all have one shape: 2–4 letters then a number from 101
 * (MCB101). The built-in course is CSDL101. Pure function.
 */

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase();

/** The code of a new course: initials of the name + the first free number from 101. */
export function generateCourseCode(name: string, taken: string[]): string {
  const words = plain(name).split(/[^A-Z]+/).filter(Boolean);
  let letters = words.map((w) => w[0]).join('').slice(0, 4);
  if (letters.length < 2) letters = (words[0] ?? '').slice(0, 2);
  if (letters.length < 2) letters = 'MON';
  const used = new Set(taken);
  let n = 101;
  while (used.has(`${letters}${n}`)) n++;
  return `${letters}${n}`;
}
