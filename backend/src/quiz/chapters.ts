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
/**
 * "chương 2, 30 câu", "chương 3 – 10/15 câu": the 30 counts questions, it is not a chapter. In "chương 1 và 2 lần 2" or
 * "chương 2 bài 3" the unit has a number of its own, so the one before it is a chapter.
 */
const COUNTED = [
  '(?:/\\s*\\d+\\s*)?(?:cau|phut|gio|tieng|vi du|questions?|minutes?|hours?)(?!\\p{L})',
  '/\\s*\\d+\\s*(?:cau|diem|questions?|points?)(?!\\p{L})',
  '(?:bai|trang|lan|de|slide|muc|buoi|ngay|tuan|pages?|exercises?)(?!\\p{L})(?!\\s*(?:\\d|cuong|so\\s*\\d))',
  'phan(?=\\s*(?:$|[.,;)]))',
  '%',
].join('|');
const NOT_COUNTED = `(?!\\s*(?:${COUNTED}))`;
const HEAD = `(?:${anyCase('chuong')}|${anyCase('chapter')}[sS]?|[Cc][Hh]\\.?)`;
/** "thứ 2", "số 2". */
const ORDINAL = `(?:(?:${anyCase('thu')}|${anyCase('so')})\\s+)?`;
const TO = `(?:-|–|—|~|→|(?:${['den', 'toi', 'to'].map(anyCase).join('|')})(?!\\p{L}))`;
const AND = `(?:${anyCase('va')}|${anyCase('and')})`;
const SEPARATOR = `\\s*(?:,\\s*${AND}|,|;|/|&|\\+|${AND}|${TO})\\s*`;
const ONE = `${ORDINAL}${NUM}${NOT_COUNTED}`;
/** "chương 1 2 3": single digits with only spaces between them. */
const SPACED = `\\s+\\d(?![\\p{L}\\d]|\\s*[/.:]\\s*\\d)${NOT_COUNTED}`;
/** "các chương từ 2 đến 5": here "từ" means from, not four. */
const FROM = `(?:(?:${anyCase('tu')}|${anyCase('from')})\\s+(?=${NUM}))?`;
const LIST = `${HEAD}\\s*${FROM}(${ONE}(?:${SEPARATOR}(?:${HEAD}\\s*)?${ONE}|${SPACED})*)`;
const LIST_RE = new RegExp(`(?<![\\p{L}\\d])${LIST}`, 'gu');
const PART_RE = new RegExp(`${NUM}|${TO}`, 'gu');
/** "trừ chương 2", "except chapters 1 and 2". */
const EXCEPT_RE = new RegExp(`(?<![\\p{L}\\d])(?:tru|ngoai tru|khong (?:gom|tinh|ke|co|on)|bo qua|except(?: for)?|excluding|without)\\s+(?:cac\\s+)?${LIST}`, 'giu');
/** "C1, C2, C3": at least two, because one alone can be anything. */
const SHORT_RE = /(?<![\p{L}\d])[Cc]\d(?!\d)(?:\s*(?:,|;|&|\+|-|–|va|and|den|to)\s*[Cc]\d(?![\p{L}\d]))+/gu;

/** A file name ("Chapter4_session3.pdf") names one document, not its chapter. */
const withoutFiles = (text: string) => bare(text).replace(/\S+\.(?:pdf|docx?|pptx?|txt)\b/gi, ' ').replace(/\S*[A-Za-z0-9]_\S+/g, ' ');

function numbersIn(list: string): number[] {
  const found = new Set<number>();
  let last: number | null = null;
  let range = false;
  for (const [part] of list.matchAll(PART_RE)) {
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
  return [...found];
}

const ascending = (numbers: Iterable<number>) => [...new Set(numbers)].sort((a, b) => a - b);

/** The chapters a text leaves out: "trừ chương 2". */
export const excludedChapters = (text: string): number[] => ascending([...withoutFiles(text).matchAll(EXCEPT_RE)].flatMap((m) => numbersIn(m[1])));

/** Every chapter number a text names, in order: "chương 1, 2 và 3", "chuong 1-3", "chương một, hai", "Chương II"; not those after "trừ". */
export function chapterNumbers(text: string): number[] {
  const clean = withoutFiles(text);
  const excluded = new Set([...clean.matchAll(EXCEPT_RE)].flatMap((m) => numbersIn(m[1])));
  const named = [...clean.replace(EXCEPT_RE, ' ').matchAll(LIST_RE)].flatMap((m) => numbersIn(m[1]));
  return ascending(named.filter((n) => !excluded.has(n)));
}

const COUNT_WORD = `(\\d{1,2}|${[...WORDS, ...ENGLISH].join('|')})`;
const FIRST_RE = new RegExp(`(?<![\\p{L}\\d])(?:${COUNT_WORD} chuong dau(?: tien)?|(?:the )?first ${COUNT_WORD} chapters)(?!\\p{L})`, 'iu');
const LAST_RE = new RegExp(`(?<![\\p{L}\\d])(?:${COUNT_WORD} chuong (?:cuoi|sau cung)(?: cung)?|(?:the )?last ${COUNT_WORD} chapters)(?!\\p{L})`, 'iu');
const WHOLE_RE =
  /(?<![\p{L}\d])(?:(?:toan bo|tat ca|het|ca|toan)(?: (?:cac|nhung|noi dung|kien thuc|ly thuyet|phan|cua|trong))* (?:mon(?: hoc)?(?! (?:hoc )?(?:khac|con lai))|khoa hoc|giao trinh|hoc phan|chuong trinh(?: hoc| mon\p{L}*)?(?! con))|(?:toan bo|tat ca|moi|het)(?: (?:cac|nhung))? chuong(?! (?:trinh|con lai))|all(?: of)?(?: the)? chapters|every chapter|(?:whole|entire|full) (?:course|syllabus))(?!\p{L})/iu;

/**
 * The chapters a text asks for in a course that has the chapters `available`. Besides the numbers it names, this reads
 * "3 chương đầu", "2 chương cuối", "toàn bộ môn học", "tất cả các chương" and "C1, C2". Numbers named outright are kept
 * even when the course has no such chapter, so the screen can say that it is missing.
 */
export function chaptersIn(text: string, available: number[]): number[] {
  const named = chapterNumbers(text);
  if (named.length) return named;
  const clean = withoutFiles(text);
  const all = ascending(available);
  const excluded = new Set([...clean.matchAll(EXCEPT_RE)].flatMap((m) => numbersIn(m[1])));
  const count = (m: RegExpExecArray | null) => (m ? numberOf(m[1] ?? m[2]) ?? 0 : 0);
  const first = count(FIRST_RE.exec(clean));
  const last = count(LAST_RE.exec(clean));
  if (first) return all.slice(0, first);
  if (last) return all.slice(-last);
  // "cả 5 chương" of a course that has 5; another number leaves open which ones.
  const every = count(new RegExp(`(?<![\\p{L}\\d])(?:ca|du|all) ${COUNT_WORD} (?:chuong|chapters)(?!\\p{L})`, 'iu').exec(clean));
  if (every && every === all.length) return all;
  if (WHOLE_RE.test(clean)) return all.filter((n) => !excluded.has(n));
  const short = ascending([...clean.matchAll(SHORT_RE)].flatMap((m) => numbersIn(m[0].replace(/[Cc](?=\d)/g, ''))));
  return short.length && short.every((n) => all.includes(n)) ? short : [];
}

/** The text without its chapter names, to see whether it also names a subject ("Ôn chương 4: JOIN"). */
export const withoutChapters = (text: string) => bare(text).replace(LIST_RE, ' ').replace(/(?<![\p{L}\d])(?:session|buoi|phan|part)\s*\d+/giu, ' ');

/** The chapters of a task over several of them; empty unless there are at least two. */
export function chaptersOf(text: string, available: number[] = []): number[] {
  const found = chaptersIn(text, available);
  return found.length >= 2 ? found : [];
}

/** "Ôn tập toàn bộ chương 4", "Tổng hợp chương 3": the whole chapter, not one lesson of it. */
export const isReview = (text: string) => /(?<![\p{L}\d])(on tap|on lai|on (?:cac )?chuong|on chapters?|xem lai|toan bo|tong hop|tong on|tong ket|ca chuong|het chuong|review|revise|revision|whole|entire|all of)(?![\p{L}\d])/iu.test(bare(text));

const plain = (name: string) =>
  bare(name.replace(/\.[a-z0-9]{1,5}$/i, ''))
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CHAPTER_NAME = /\b(?:chuong|chapter|chap|ch) ?0?(\d{1,2})(?!\d)/;

/** The chapters a course has, read from the names of its documents. */
export const courseChapters = (docs: { name: string }[]): number[] =>
  ascending(docs.flatMap((d) => CHAPTER_NAME.exec(plain(d.name))?.[1] ?? []).map(Number).filter((n) => n > 0));

/** "Chapter 2 session 1 và session 2", "Chương 2 (buổi 1)": only those files of the chapter, when the files are named that way. */
export function onlySessions(text: string, docs: ChapterDoc[]): ChapterDoc[] {
  // "buổi 1" counts right after the chapter only: in "Buổi 3: học chương 4" it is the student's own third session.
  const asked = [...withoutFiles(text).matchAll(/(?<![\p{L}\d])(?:session\s*|(?:chuong|chapter)\s*\d{1,2}[\s,:(–-]*(?:buoi|phan|part)\s*)(\d{1,2})/giu)].map((m) => Number(m[1]));
  const kept = docs.filter((d) => asked.some((s) => new RegExp(`\\bsession ?0?${s}(?!\\d)`).test(plain(d.name))));
  return kept.length ? kept : docs;
}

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

/** The number of questions a test-like task names ("đề thi thử 30 câu", "mock test (30 questions)"), however large, or null. */
export function askedCount(task: { title: string; output: string }): number | null {
  // "24/30 câu" is a pass mark: the size is the 30.
  const m = /(?:\d+\s*\/\s*)?(\d{1,3})\s*(?:câu|questions?\b)/i.exec(`${task.title} ${task.output}`.normalize('NFC'));
  const n = m ? Number(m[1]) : 0;
  return n >= 1 ? n : null;
}

/** That number as far as one quiz can go: a mock test of 50 questions gets the largest quiz, not the usual short one. */
export const namedCount = (task: { title: string; output: string }): number | null => {
  const n = askedCount(task);
  return n && Math.min(n, MAX_TASK_QUESTIONS);
};

export const isTest = (text: string) => /thi thử|đề thi|đề ôn|trắc nghiệm|quiz|kiểm tra|mock (exam|test)|practice (exam|test)|thi thu|trac nghiem|kiem tra/i.test(text.normalize('NFC'));
