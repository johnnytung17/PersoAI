// Reads a question bank the student uploads (CSV or JSON) and checks every question. Pure code, no database.
//
// CSV: first row = column names. Needed: question, A, B, C, D, answer (A–D, 1–4, or the text of the right option).
//      Optional: explanation, hint, topic. Comma or semicolon (Excel in Vietnamese uses ";"), quotes allowed.
// JSON: an array (or { "items": [...] }) of { stem|question, options: [4 or 5 texts], key|answer, hint?, why_correct|explanation?, why_wrong?: [one per wrong option], topic? }.

export const MAX_BANK_CHARS = 1_000_000;
export const MAX_BANK_ROWS = 200;
export const MAX_PROVIDED_PER_COURSE = 500;

export type BankQuestion = { stem: string; options: string[]; key: number; hint: string | null; whyCorrect: string | null; whyWrong: string[] | null; topic: string | null };
export type BankRowError = { row: number; message: string };
/** `label` is the question number as written ("2.10"), used in messages where `row` (a number, "2.1") would lose the zero. */
export type BankParse = { questions: (BankQuestion & { row: number; label?: string })[]; errors: BankRowError[] };

const LETTERS = 'ABCDE';
const MIN_OPTIONS = 4;
const MAX_OPTIONS = 5;
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const same = (a: string, b: string) => a.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim() === b.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

const COLUMN: Record<string, string> = {
  stem: 'stem', question: 'stem', 'cau hoi': 'stem', 'noi dung': 'stem',
  a: 'o0', b: 'o1', c: 'o2', d: 'o3', e: 'o4',
  'option a': 'o0', 'option b': 'o1', 'option c': 'o2', 'option d': 'o3', 'option e': 'o4',
  'dap an a': 'o0', 'dap an b': 'o1', 'dap an c': 'o2', 'dap an d': 'o3', 'dap an e': 'o4',
  'lua chon a': 'o0', 'lua chon b': 'o1', 'lua chon c': 'o2', 'lua chon d': 'o3', 'lua chon e': 'o4',
  answer: 'key', key: 'key', correct: 'key', 'dap an': 'key', 'dap an dung': 'key', 'dung': 'key',
  explanation: 'why', 'giai thich': 'why', why: 'why', 'why correct': 'why',
  hint: 'hint', 'goi y': 'hint',
  topic: 'topic', 'chu de': 'topic',
};

/** Splits CSV text into rows of cells (quotes, doubled quotes and line breaks inside quotes are handled). */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

type Raw = { stem?: unknown; options?: unknown; key?: unknown; hint?: unknown; why?: unknown; whyWrong?: unknown; topic?: unknown };

/** Text with its line breaks kept (a stem may list I) … II) … on separate lines); spaces inside each line are collapsed. */
function multiline(v: unknown): string {
  if (typeof v !== 'string') return typeof v === 'number' ? String(v) : '';
  return v
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** "… I) -CN II) -NO₂ III) -CH₃" written on one line: each numeral starts its own line. Only when I) and II) both appear, so a lone "(I)" stays. */
function splitRoman(stem: string): string {
  if (!/(^|\s)I\)\s/.test(stem) || !/\sII\)\s/.test(stem)) return stem;
  return stem.replace(/[ \t]+((?:VIII|VII|VI|IV|IX|III|II|V|X|I)\)\s)/g, '\n$1');
}

/** One question or its first error. */
function check(raw: Raw): BankQuestion | string {
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '');
  const stem = splitRoman(multiline(raw.stem));
  if (stem.length < 8) return 'Câu hỏi quá ngắn hoặc để trống.';
  if (stem.length > 600) return 'Câu hỏi dài quá 600 ký tự.';
  if (!Array.isArray(raw.options) || raw.options.length < MIN_OPTIONS || raw.options.length > MAX_OPTIONS) return 'Cần 4 lựa chọn A–D (hoặc 5 lựa chọn A–E).';
  const options = raw.options.map(text);
  if (options.some((o) => !o)) return 'Có lựa chọn để trống.';
  if (options.some((o) => o.length > 300)) return 'Có lựa chọn dài quá 300 ký tự.';
  if (new Set(options.map((o) => fold(o))).size !== options.length) return 'Có hai lựa chọn giống nhau.';
  let key = -1;
  const k = text(raw.key);
  if (/^[a-e]$/i.test(k)) key = LETTERS.indexOf(k.toUpperCase());
  else if (/^[1-5]$/.test(k) && typeof raw.key !== 'number') key = Number(k) - 1;
  else if (typeof raw.key === 'number' && Number.isInteger(raw.key) && raw.key >= 0 && raw.key <= 4) key = raw.key; // JSON: 0–4
  else if (k) key = options.findIndex((o) => same(o, k));
  if (key < 0 || key >= options.length) return `Không hiểu đáp án đúng (dùng ${options.length === 5 ? 'A–E' : 'A–D'}, hoặc chép đúng nội dung lựa chọn).`;
  let whyWrong: string[] | null = null;
  if (Array.isArray(raw.whyWrong) && raw.whyWrong.length === options.length - 1 && raw.whyWrong.every((w) => typeof w === 'string' && w.trim())) whyWrong = raw.whyWrong.map((w) => text(w).slice(0, 500));
  return {
    stem,
    options,
    key,
    hint: text(raw.hint).slice(0, 300) || null,
    whyCorrect: text(raw.why).slice(0, 800) || null,
    whyWrong,
    topic: text(raw.topic).slice(0, 120) || null,
  };
}

/** "2.5" or "2.10." is question 5 of chapter 2: the chapter is the number before the first dot. A plain "Câu 7" has no chapter. */
export function chapterFromLabel(label: unknown): string | null {
  const m = typeof label === 'string' ? /^\s*(\d{1,3})\s*\.\s*\d/.exec(label) : null;
  return m ? `Chương ${Number(m[1])}` : null;
}

/** One question the student reviewed on screen ({ stem, options, key, hint?, whyCorrect?, topic? }): the same checks as an uploaded file. */
export function checkReviewed(input: unknown): BankQuestion | string {
  if (!input || typeof input !== 'object') return 'Câu hỏi không hợp lệ.';
  const r = input as Record<string, unknown>;
  return check({ stem: r.stem, options: r.options, key: r.key, hint: r.hint, why: r.whyCorrect, topic: r.topic });
}

function fromCsv(content: string): { raws: { row: number; raw: Raw }[]; errors: BankRowError[] } {
  const text = content.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') ? '\t' : ',';
  const rows = parseCsv(text, delimiter);
  if (rows.length < 2) return { raws: [], errors: [{ row: 1, message: 'File cần dòng tiêu đề và ít nhất một câu hỏi.' }] };
  const cols = rows[0].map((h) => COLUMN[fold(h)] ?? null);
  const need = ['stem', 'o0', 'o1', 'o2', 'o3', 'key'];
  const missing = need.filter((n) => !cols.includes(n));
  if (missing.length) return { raws: [], errors: [{ row: 1, message: 'Dòng tiêu đề thiếu cột: ' + missing.map((m) => (m === 'stem' ? 'câu hỏi' : m === 'key' ? 'đáp án' : m.replace('o', 'ABCD'[Number(m[1])]))).join(', ') + '.' }] };
  const raws = rows.slice(1).map((cells, i) => {
    const get = (name: string) => cells[cols.indexOf(name)] ?? '';
    const raw: Raw = { stem: get('stem'), options: [get('o0'), get('o1'), get('o2'), get('o3'), ...(cols.includes('o4') && get('o4').trim() ? [get('o4')] : [])], key: get('key'), hint: cols.includes('hint') ? get('hint') : '', why: cols.includes('why') ? get('why') : '', topic: cols.includes('topic') ? get('topic') : '' };
    return { row: i + 2, raw };
  });
  return { raws, errors: [] };
}

function fromJson(content: string): { raws: { row: number; raw: Raw }[]; errors: BankRowError[] } {
  let data: unknown;
  try {
    data = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    return { raws: [], errors: [{ row: 1, message: 'File JSON không đọc được (sai cú pháp).' }] };
  }
  const list = Array.isArray(data) ? data : Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown[] }).items : null;
  if (!list) return { raws: [], errors: [{ row: 1, message: 'JSON cần là một danh sách câu hỏi, hoặc { "items": [...] }.' }] };
  const raws = list.map((it, i) => {
    const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
    const raw: Raw = {
      stem: o.stem ?? o.question,
      options: o.options,
      key: o.key ?? o.answer,
      hint: o.hint,
      why: o.why_correct ?? o.explanation,
      whyWrong: o.why_wrong,
      topic: o.topic,
    };
    return { row: i + 1, raw };
  });
  return { raws, errors: [] };
}

/** Reads and checks a whole file. Wrong questions are reported by row and do not stop the others. */
export function parseBank(content: string, filename: string): BankParse {
  if (content.length > MAX_BANK_CHARS) return { questions: [], errors: [{ row: 0, message: 'File lớn hơn 1 MB.' }] };
  const asJson = /\.json$/i.test(filename) || /^\s*[[{]/.test(content);
  const { raws, errors } = asJson ? fromJson(content) : fromCsv(content);
  if (raws.length > MAX_BANK_ROWS) return { questions: [], errors: [{ row: 0, message: `Mỗi lần tải tối đa ${MAX_BANK_ROWS} câu (file có ${raws.length}).` }] };
  const questions: BankParse['questions'] = [];
  const seen = new Set<string>();
  for (const { row, raw } of raws) {
    const q = check(raw);
    if (typeof q === 'string') errors.push({ row, message: q });
    else if (seen.has(fold(q.stem))) errors.push({ row, message: 'Trùng với một câu phía trên trong file.' });
    else {
      seen.add(fold(q.stem));
      questions.push({ ...q, row });
    }
  }
  return { questions, errors };
}

/* ---------------- Text template (PDF / DOCX / TXT) ----------------
 * Câu 1. Nội dung câu hỏi (có thể xuống dòng)
 * A. ...   B. ...   C. ...   D. ...  [E. ...]   (mỗi lựa chọn một dòng, hoặc cả bốn/năm trên một dòng)
 * Đáp án: B                                  (hoặc bảng đáp án cuối file: "1-B 2-A 3-D ...")
 * Giải thích: ...   Gợi ý: ...               (tuỳ chọn)
 * Nothing is guessed: a question without an answer in the file is rejected, never answered by AI.
 */

// The number may be dotted (\"2.5.\", as in a workbook with chapter numbers): it is kept as the question's label in error messages.
const QUESTION_START = /^(?:(?:câu|cau|question|q)\s*)(\d{1,3}(?:\.\d{1,3})?)\s*[.):\-–]\s*(.*)$|^(\d{1,3}(?:\.\d{1,3})?)\s*[.)]\s+(\S.*)$/i;
const OPTION = /^\(?([A-Ea-e])\s*[.):]\s*(.*)$/;
const ANSWER = /^(?:đáp\s*án(?:\s*đúng)?|dap\s*an(?:\s*dung)?|answer|key|đ\/a)\s*[:\-–=]?\s*\(?([A-Ea-e])\)?\s*(?:[.)]|$|\s|(?=[,;/&+]))/i;
const TABLE_HEAD = /^(?:bảng\s*)?(?:đáp\s*án|dap\s*an|answers?)\s*:?\s*$/i;
const PAIR = /(\d{1,3})\s*[-.):=]?\s*([A-Ea-e])(\s*(?:[/,&+]|hoặc|hay|và|or|and)\s*\(?[A-Ea-e]\)?)*(?![A-Za-zÀ-ỹ])/g;
/** "A hoặc B", "A, C", "B/D" after the first letter of an answer: the file names more than one. */
const SECOND_KEY = /^\s*(?:[/,;&+]|hoặc|hoac|hay|và|va|or|and)\s*\(?[A-Ea-e](?![A-Za-zÀ-ỹ0-9])/i;
/** Key of a question whose answer names two options; -1 = no answer found. */
const UNCLEAR = -2;
const WHY = /^(?:giải\s*thích|giai\s*thich|explanation)\s*[:\-–]\s*(.*)$/i;
const HINT = /^(?:gợi\s*ý|goi\s*y|hint)\s*[:\-–]\s*(.*)$/i;
// A sub-statement of the stem: "I) -CN", "II. -NO2", "(III) …", or a bullet.
const SUB_ITEM = /^(?:\(?(?:[IVX]{1,5}|[ivx]{1,5})\s*[.):]\s+\S|[-•–]\s+\S)/;
const NOISE = /^(?:\d{1,4}|trang\s*\d+|page\s*\d+|\d+\s*\/\s*\d+)$/i;

type Draft = { num: number; label: string; stem: string; options: string[]; key: number; why: string; hint: string; field: 'stem' | 'opt' | 'why' | 'hint'; answered: boolean };

/** Splits "A. x B. y C. z D. w" (optionally "E. v") written on one line; returns null when the line is not that. */
function splitInline(line: string): string[] | null {
  const m = /^\(?[Aa]\s*[.):]\s*/.exec(line);
  if (!m) return null;
  const parts = line.slice(m[0].length).split(/\s+(?=\(?[B-Eb-e]\s*[.):]\s)/);
  if (parts.length < 2) return null;
  const out = [parts[0]];
  for (let i = 1; i < parts.length; i++) {
    const p = /^\(?([B-Eb-e])\s*[.):]\s*(.*)$/.exec(parts[i]);
    if (!p || p[1].toUpperCase() !== LETTERS[i]) return null;
    out.push(p[2]);
  }
  return out;
}

/** Reads the lines of a PDF/DOCX/TXT question bank written in the template above. */
export function parseBankLines(lines: string[]): BankParse {
  const drafts: Draft[] = [];
  const table = new Map<number, number>();
  let cur: Draft | null = null;
  let inTable = false;
  const pairs = (s: string) => [...s.matchAll(PAIR)].map((p) => [Number(p[1]), p[3] ? UNCLEAR : LETTERS.indexOf(p[2].toUpperCase())] as const);

  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line || NOISE.test(line)) continue;
    if (TABLE_HEAD.test(line)) {
      inTable = true;
      cur = null;
      continue;
    }
    // A key table: "Đáp án: 1-B 2-A ..." or the lines after a "Đáp án" heading. A single "Đáp án: B" belongs to the question above.
    const head = /^(?:bảng\s*)?(?:đáp\s*án|dap\s*an|answers?)\s*:?\s*(.*)$/i.exec(line);
    if (head && pairs(head[1]).length >= 2) {
      for (const [n, k] of pairs(head[1])) table.set(n, k);
      inTable = true;
      cur = null;
      continue;
    }
    if (inTable) {
      const ps = pairs(line);
      if (ps.length && ps.join('').length > 0 && line.replace(PAIR, '').replace(/[\s,;|]+/g, '') === '') {
        for (const [n, k] of ps) table.set(n, k);
        continue;
      }
      inTable = false;
    }
    const q = QUESTION_START.exec(line);
    const a = ANSWER.exec(line);
    // "A." right after the stem of a question is an option, not a new numbered question.
    if (q && !(cur && cur.field === 'opt' && OPTION.test(line) && !/^(?:câu|cau|question|q)/i.test(line))) {
      cur = { num: Number(q[1] ?? q[3]), label: q[1] ?? q[3], stem: (q[2] ?? q[4] ?? '').trim(), options: [], key: -1, why: '', hint: '', field: 'stem', answered: false };
      drafts.push(cur);
      continue;
    }
    if (!cur) continue; // text before the first question (title, instructions)
    if (a) {
      cur.key = SECOND_KEY.test(line.slice(a[0].length)) ? UNCLEAR : LETTERS.indexOf(a[1].toUpperCase());
      cur.answered = true;
      cur.field = 'why';
      continue;
    }
    const w = WHY.exec(line);
    if (w) {
      cur.why = w[1];
      cur.field = 'why';
      continue;
    }
    const h = HINT.exec(line);
    if (h) {
      cur.hint = h[1];
      cur.field = 'hint';
      continue;
    }
    const inline = cur.options.length === 0 ? splitInline(line) : null;
    if (inline) {
      cur.options = inline;
      cur.field = 'opt';
      continue;
    }
    const o = OPTION.exec(line);
    if (o && o[1].toUpperCase() === LETTERS[cur.options.length] && cur.field !== 'why') {
      cur.options.push(o[2]);
      cur.field = 'opt';
      continue;
    }
    // A wrapped line continues whatever came before it.
    if (cur.field === 'stem') cur.stem += (SUB_ITEM.test(line) ? '\n' : ' ') + line; // I) … II) … stay on their own lines; a wrapped line joins the previous one
    else if (cur.field === 'opt' && cur.options.length) cur.options[cur.options.length - 1] += ' ' + line;
    else if (cur.field === 'why') cur.why += (cur.why ? ' ' : '') + line;
    else if (cur.field === 'hint') cur.hint += ' ' + line;
  }

  if (!drafts.length) return { questions: [], errors: [{ row: 0, message: 'Không thấy câu hỏi nào theo mẫu "Câu 1. … A. … B. … C. … D. … Đáp án: B".' }] };
  if (drafts.length > MAX_BANK_ROWS) return { questions: [], errors: [{ row: 0, message: `Mỗi lần tải tối đa ${MAX_BANK_ROWS} câu (file có ${drafts.length}).` }] };

  const questions: BankParse['questions'] = [];
  const errors: BankRowError[] = [];
  const seen = new Set<string>();
  for (const d of drafts) {
    const key = d.answered ? d.key : table.has(d.num) ? table.get(d.num)! : -1;
    const checked = check({ stem: d.stem, options: d.options, key: key >= 0 ? LETTERS[key] : '', hint: d.hint, why: d.why });
    if (typeof checked === 'string') errors.push({ row: 0, message: `Câu ${d.label}: ${d.options.length < MIN_OPTIONS || key >= 0 ? checked : key === UNCLEAR ? 'đáp án ghi nhiều hơn một lựa chọn nên không biết câu nào đúng. Hãy sửa file còn một đáp án.' : 'không tìm thấy đáp án trong file.'}` });
    else if (seen.has(fold(checked.stem))) errors.push({ row: 0, message: `Câu ${d.label}: trùng với một câu phía trên trong file.` });
    else {
      seen.add(fold(checked.stem));
      questions.push({ ...checked, row: d.num, label: d.label });
    }
  }
  return { questions, errors };
}
