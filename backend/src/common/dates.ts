// Date helpers shared by the data, roadmap and plan services. All dates are "YYYY-MM-DD" strings (no timezone shifts).

/** The app's "today": the real date in Vietnam (UTC+7). DEMO_TODAY (YYYY-MM-DD) pins it for demos and tests. */
export const today = (): string => process.env.DEMO_TODAY || new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

/**
 * The app's "now" as an ISO timestamp: the real time of day in Vietnam on the app's today. Use it (not SQL now()) for
 * timestamps that are later compared with today(), e.g. "wrong on an earlier day" for the redo queue; otherwise a pinned
 * DEMO_TODAY and the database clock disagree and the comparison never holds.
 */
export const appNow = (): string => {
  const vn = new Date(Date.now() + 7 * 3600_000).toISOString(); // YYYY-MM-DDTHH:MM:SS.sssZ, shifted to UTC+7
  return `${today()}T${vn.slice(11, 23)}+07:00`;
};

/** The day in Vietnam of a stored timestamp. Cutting the UTC date instead shows the day before for anything done before 07:00. */
export const vnDay = (t: string | Date): string => new Date(new Date(t).getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export const WEEKDAY = ['', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
export const WEEKDAY_SHORT = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function ddmm(d: string): string {
  const [, m, day] = d.split('-');
  return `${day}/${m}`;
}

export function ddmmyyyy(d: string): string {
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}

export function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(d: string): number {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}

/** Monday of the week that contains `d`. */
export function weekStartOf(d: string): string {
  return addDays(d, 1 - isoWeekday(d));
}

/** Monday of the week a new roadmap starts in: this week's Monday, or next Monday when `d` is Saturday/Sunday (too little of the week is left). */
export function roadmapStartOf(d: string): string {
  const monday = weekStartOf(d);
  return isoWeekday(d) >= 6 ? addDays(monday, 7) : monday;
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
}

/** A real calendar day (30 February is refused) in a year the app can plan for. */
export const isIsoDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
};

/**
 * Deadline written inside free text, e.g. "Đạt trên 8 điểm thi cuối kỳ (thi ngày 20/12)", "hạn 20/12/2026", "trước ngày 5 tháng 1".
 * Returns "YYYY-MM-DD" or null. A bare "8/10" is NOT read as a date (it is usually a score): a day/month needs a cue word before it
 * ("ngày", "hạn", "trước", "thi", "nộp", …) or a year after it. With no year the next such date from `todayIso` is used; a date already past is ignored.
 */
export function parseDeadline(text: string, todayIso: string): string | null {
  const cue = String.raw`(?:ngày|hạn(?:\s*chót)?|trước|đến|thi|nộp|deadline|vào|hết|ngay)`;
  const patterns: RegExp[] = [
    new RegExp(String.raw`${cue}\s*[:\-]?\s*(?:ngày\s*)?(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*(?:năm)?\s*(\d{4}))?`, 'iu'),
    new RegExp(String.raw`(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*(?:năm)?\s*(\d{4}))`, 'iu'),
    new RegExp(String.raw`${cue}\s*[:\-]?\s*(?:ngày\s*)?(\d{1,2})\s*[/.\-]\s*(\d{1,2})(?:\s*[/.\-]\s*(\d{4}|\d{2}))?(?!\d)`, 'iu'),
    new RegExp(String.raw`(?<![\d/.\-])(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4})(?!\d)`, 'u'),
  ];
  const valid = (y: number, m: number, d: number): string | null => {
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return t.toISOString().slice(0, 10);
  };
  const thisYear = Number(todayIso.slice(0, 4));
  for (const rx of patterns) {
    const m = rx.exec(text);
    if (!m) continue;
    const day = Number(m[1]);
    const month = Number(m[2]);
    let iso: string | null;
    if (m[3]) {
      const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      iso = valid(year, month, day);
    } else {
      iso = valid(thisYear, month, day);
      if (iso && iso < todayIso) iso = valid(thisYear + 1, month, day);
    }
    if (iso && iso >= todayIso) return iso;
  }
  return null;
}

/** Weekdays (1–7) named in a free-text profile field such as "Chủ nhật" or "T7, CN". */
export function weekdaysIn(text: string | null | undefined): Set<number> {
  const out = new Set<number>();
  if (!text) return out;
  if (/chủ\s*nhật|\bcn\b/i.test(text)) out.add(7);
  for (const m of text.matchAll(/\bT([2-7])\b/gi)) out.add(Number(m[1]) - 1);
  const names: [RegExp, number][] = [[/thứ\s*hai/i, 1], [/thứ\s*ba/i, 2], [/thứ\s*tư/i, 3], [/thứ\s*năm/i, 4], [/thứ\s*sáu/i, 5], [/thứ\s*bảy/i, 6]];
  for (const [re, d] of names) if (re.test(text)) out.add(d);
  return out;
}
