/** Tasks that cover chapters ("Làm đề thi thử tổng hợp chương 1, 2, 3 (30 câu)"): which chapters, and their documents. */

export type ChapterDoc = { n: number; id: number; name: string };

/** The largest quiz one task can ask for. */
export const MAX_TASK_QUESTIONS = 40;

const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

const WORDS = ['mot', 'hai', 'ba', 'bon', 'nam', 'sau', 'bay', 'tam', 'chin', 'muoi'];
const ENGLISH = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** "3", "ba", "three" or "III" (capitals only: "vi" is a Vietnamese word). */
function numberOf(word: string): number | null {
  if (/^\d{1,2}$/.test(word)) return Number(word);
  const w = word.toLowerCase();
  const i = w === 'tu' ? 3 : Math.max(WORDS.indexOf(w), ENGLISH.indexOf(w), ROMAN.indexOf(word));
  return i >= 0 ? i + 1 : null;
}

/** Any case, without the i flag: Roman numbers count in capitals only. */
const anyCase = (word: string) => word.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const NUM = `(?:\\d{1,2}|[IVX]{1,4}|${[...WORDS, 'tu', ...ENGLISH].map(anyCase).join('|')})(?![\\p{L}\\d])`;
/** "chương 2, 30 câu": the 30 counts questions, it is not a chapter. */
const NOT_COUNTED = `(?!\\s*(?:cau|bai|trang|phut|gio|tieng|lan|de|slide|muc|phan|vi du|buoi|ngay|tuan|questions?|pages?|minutes?|hours?|exercises?)(?!\\p{L}))`;
const HEAD = `(?:${anyCase('chuong')}|${anyCase('chapter')}[sS]?|[Cc][Hh]\\.?)`;
const TO = `(?:-|–|—|~|→|${['den', 'toi', 'to'].map(anyCase).join('|')})`;
const AND = `(?:${anyCase('va')}|${anyCase('and')})`;
const SEPARATOR = `\\s*(?:,\\s*${AND}|,|;|/|&|\\+|${AND}|${TO})\\s*`;
const LIST_RE = new RegExp(`(?<![\\p{L}\\d])${HEAD}\\s*(${NUM}${NOT_COUNTED}(?:${SEPARATOR}(?:${HEAD}\\s*)?${NUM}${NOT_COUNTED})*)`, 'gu');
const PART_RE = new RegExp(`${NUM}|${TO}(?![\\p{L}])`, 'gu');

/** Every chapter number a text names, in order: "chương 1, 2 và 3", "chuong 1-3", "chương một, hai", "Chương II". */
export function chapterNumbers(text: string): number[] {
  const found = new Set<number>();
  // A file name ("Chapter4_session3.pdf") names one document, not its chapter.
  const clean = bare(text).replace(/\S+\.(?:pdf|docx?|pptx?|txt)\b/gi, ' ').replace(/\S*[A-Za-z0-9]_\S+/g, ' ');
  for (const m of clean.matchAll(LIST_RE)) {
    let last: number | null = null;
    let range = false;
    for (const [part] of m[1].matchAll(PART_RE)) {
      const n = numberOf(part);
      if (n === null) {
        range = true;
        continue;
      }
      if (range && last !== null && n > last && n - last <= 10) for (let i = last + 1; i < n; i++) found.add(i);
      if (n > 0) found.add(n);
      last = n;
      range = false;
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** The text without its chapter names, to see whether it also names a subject ("Ôn chương 4: JOIN"). */
export const withoutChapters = (text: string) => bare(text).replace(LIST_RE, ' ');

/** The chapters of a task over several of them; empty unless there are at least two. */
export function chaptersOf(text: string): number[] {
  const found = chapterNumbers(text);
  return found.length >= 2 ? found : [];
}

/** "Ôn tập toàn bộ chương 4", "Tổng hợp chương 3": the whole chapter, not one lesson of it. */
export const isReview = (text: string) => /(?<![\p{L}\d])(on tap|on lai|on chuong|toan bo|tong hop|tong on|tong ket|ca chuong|het chuong|review|revise|revision|whole|entire|all of)(?![\p{L}\d])/iu.test(bare(text));

const plain = (name: string) =>
  bare(name.replace(/\.[a-z0-9]{1,5}$/i, ''))
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The documents of each chapter, by file name. A file named just "Chương N" is the whole chapter and wins over names that
 * say more ("Chương 2 LKHH"); otherwise every file of the chapter counts ("Chapter4_session1.pdf", "…session2.pdf").
 * Chapters without a file are returned in `missing`.
 */
export function chapterDocs(numbers: number[], docs: { id: number; name: string }[]): { found: ChapterDoc[]; missing: number[] } {
  const found: ChapterDoc[] = [];
  const missing: number[] = [];
  for (const n of numbers) {
    const exact = docs.find((d) => new RegExp(`^(chuong|chapter|chap|ch) ?0?${n}$`).test(plain(d.name)));
    const names = new Set<string>(); // the same file uploaded twice counts once (the first one: the student's own)
    const loose = docs.filter((d) => {
      const name = plain(d.name);
      if (names.has(name) || !new RegExp(`\\b(chuong|chapter|chap|ch) ?0?${n}(?!\\d)`).test(name)) return false;
      names.add(name);
      return true;
    });
    const files = exact ? [exact] : loose.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    if (files.length) found.push(...files.map((d) => ({ n, id: d.id, name: d.name })));
    else missing.push(n);
  }
  return { found, missing };
}

/** `total` questions shared as evenly as possible; the first chapters take the remainder. */
export function shares(total: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));
}

/** The same number of questions for each chapter, then shared between the documents of the chapter. */
export function chapterShares(total: number, docs: ChapterDoc[]): number[] {
  const chapters = [...new Set(docs.map((d) => d.n))];
  const perChapter = shares(total, chapters.length);
  const out: number[] = [];
  for (const [i, n] of chapters.entries()) out.push(...shares(perChapter[i], docs.filter((d) => d.n === n).length));
  return out;
}

/** The number of questions a test-like task names ("đề thi thử 30 câu", "mock test (30 questions)"), or null. */
export function namedCount(task: { title: string; output: string }): number | null {
  // "24/30 câu" is a pass mark: the size is the 30.
  const m = /(?:\d+\s*\/\s*)?(\d{1,3})\s*(?:câu|questions?\b)/i.exec(`${task.title} ${task.output}`.normalize('NFC'));
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= MAX_TASK_QUESTIONS ? n : null;
}

export const isTest = (text: string) => /thi thử|đề thi|đề ôn|trắc nghiệm|quiz|kiểm tra|mock (exam|test)|practice (exam|test)|thi thu|trac nghiem|kiem tra/i.test(text.normalize('NFC'));
