/** Tasks that cover several chapters ("Làm đề thi thử tổng hợp chương 1, 2, 3 (30 câu)"): which chapters, and their documents. */

export type ChapterDoc = { n: number; id: number; name: string };

/** The largest quiz one task can ask for. */
export const MAX_TASK_QUESTIONS = 40;

/** Chapter numbers named in a text ("chương 1, 2 và 3", "chương 1-3"); empty unless there are at least two. */
export function chaptersOf(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.normalize('NFC').matchAll(/(?:chương|chapters?)\s+(\d{1,2}(?:\s*(?:,|và|and|&|\+|-|–|đến)\s*(?:(?:chương|chapter)\s+)?\d{1,2}(?!\d|\s*câu))*)/gi)) {
    let last: number | null = null;
    let range = false;
    for (const part of m[1].matchAll(/\d+|-|–|đến/g)) {
      if (!/\d/.test(part[0])) {
        range = true;
        continue;
      }
      const n = Number(part[0]);
      if (range && last !== null && n > last && n - last <= 10) for (let i = last + 1; i < n; i++) found.add(i);
      found.add(n);
      last = n;
      range = false;
    }
  }
  return found.size >= 2 ? [...found].sort((a, b) => a - b) : [];
}

const plain = (name: string) =>
  name
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The document of each chapter, by file name. A file named just "Chương N" wins over one that says more
 * ("Chương 2 LKHH"); several longer names for one chapter are ambiguous, so that chapter has no document.
 */
export function chapterDocs(numbers: number[], docs: { id: number; name: string }[]): { found: ChapterDoc[]; missing: number[] } {
  const found: ChapterDoc[] = [];
  const missing: number[] = [];
  for (const n of numbers) {
    const exact = docs.filter((d) => new RegExp(`^(chuong|chapter) 0?${n}$`).test(plain(d.name)));
    const loose = docs.filter((d) => new RegExp(`\\b(chuong|chapter) 0?${n}\\b`).test(plain(d.name)));
    const doc = exact[0] ?? (loose.length === 1 ? loose[0] : undefined);
    if (doc) found.push({ n, id: doc.id, name: doc.name });
    else missing.push(n);
  }
  return { found, missing };
}

/** `total` questions shared as evenly as possible; the first chapters take the remainder. */
export function shares(total: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0));
}

/** The number of questions a test-like task names ("đề thi thử 30 câu"), or null. */
export function namedCount(task: { title: string; output: string }): number | null {
  const m = /(\d{1,3})\s*câu/i.exec(`${task.title} ${task.output}`.normalize('NFC'));
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= MAX_TASK_QUESTIONS ? n : null;
}

export const isTest = (text: string) => /thi thử|đề thi|trắc nghiệm|quiz|kiểm tra|mock (exam|test)/i.test(text.normalize('NFC'));
