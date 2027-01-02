import { weekdaysIn } from '../common/dates';
import { parseBusySlots } from './busy-slots';
import { canonicalValues } from './time-words';

export type ProfileIssue = { key: string; level: 'error' | 'warning'; message: string };

/** Accepted ranges for the numeric fields (ONB-02): outside them the field is flagged, never silently changed. */
const RANGES: Record<string, { min: number; max: number; unit: string }> = {
  weekly_budget_min: { min: 30, max: 2400, unit: 'phút/tuần' },
  session_length_min: { min: 10, max: 240, unit: 'phút' },
  work_hours_week: { min: 0, max: 80, unit: 'giờ/tuần' },
};
export const NUMERIC_FIELDS = Object.keys(RANGES);

/** The number typed in a numeric field, with or without the field's own unit ("180", "180 phút"); NaN for anything else ("4 tiếng"). "Không có" part-time work is 0 hours. */
export function fieldNumber(key: string, raw: string): number {
  if (key === 'work_hours_week' && /^không(\s+(có|làm|làm thêm|đi làm|đi làm thêm))?\.?$/i.test(raw.trim().normalize('NFC'))) return 0;
  const m = /^(\d+(?:[.,]\d+)?)\s*(phút|giờ|minutes?|mins?|hours?)?(?:\s*(?:\/|per|a)\s*(?:tuần|week))?$/i.exec(raw.trim());
  const unit = m?.[2] && (/^(phút|min)/i.test(m[2]) ? 'phút' : 'giờ');
  if (!m || (unit && !RANGES[key].unit.startsWith(unit))) return NaN;
  return Number(m[1].replace(',', '.'));
}
/** "6 tiếng" in a field counted in minutes: the number to write instead. */
function inMinutes(unit: string, raw: string): string {
  const m = /^(\d+(?:[.,]\d+)?)\s*(?:tiếng|giờ|h|hours?)(?![\p{L}])/iu.exec(raw.trim().normalize('NFC'));
  return m && unit.startsWith('phút') ? `: "${raw.trim()}" hãy ghi là ${Math.round(Number(m[1].replace(',', '.')) * 60)}` : '';
}
/**
 * "90 phút mỗi ngày trừ cuối tuần": the week's minutes are multiplied here, never by the model. null when it is not a usable
 * per-day amount. A day is T2…T7 or CN.
 */
export function weeklyFromDaily(daily: unknown): { minutes: number; days: number; total: number } | null {
  const d = daily as { minutes?: unknown; days?: unknown } | null;
  const minutes = Number(d?.minutes);
  const days = new Set((Array.isArray(d?.days) ? d.days : []).map((x) => String(x).trim().toUpperCase()).filter((x) => /^(T[2-7]|CN)$/.test(x))).size;
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 720 && days ? { minutes, days, total: minutes * days } : null;
}

const DAY_WINDOW = 15 * 60 + 30; // 07:00–22:30, the same study window the plan validator uses (V4)

const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/** Free study minutes in a week estimated from busy slots, rest days and (if no busy slots are given) work hours. */
export function weeklyFreeMinutes(values: Record<string, string | null | undefined>): number {
  const busy = parseBusySlots(values.busy_slots ?? null);
  const rest = weekdaysIn(values.rest_days ?? null);
  let free = 0;
  for (let wd = 1; wd <= 7; wd++) {
    if (rest.has(wd)) continue;
    const slots = busy.filter((b) => b.weekday === wd);
    if (slots.some((b) => b.allDay)) continue;
    let used = 0;
    for (const b of slots) {
      if (!b.start || !b.end) continue;
      const s = Math.max(toMin(b.start), 7 * 60);
      const e = Math.min(toMin(b.end) > toMin(b.start) ? toMin(b.end) : 24 * 60, 22 * 60 + 30);
      used += Math.max(0, e - s);
    }
    free += Math.max(0, DAY_WINDOW - used);
  }
  const work = Number(values.work_hours_week);
  if (!busy.length && Number.isFinite(work) && work > 0) free -= work * 60;
  return Math.max(0, free);
}

/**
 * ONB-02 (type and range) and ONB-06 (contradictions) for one set of profile values. Pure function.
 * Errors are type/range problems; warnings are contradictions the student should look at (e.g. "6 giờ/tuần, rảnh 2 giờ").
 */
export function profileIssues(input: Record<string, string | null | undefined>): ProfileIssue[] {
  const values = canonicalValues(input);
  const issues: ProfileIssue[] = [];
  // A busy time the plan cannot read would be ignored and could get tasks placed in it: say so instead.
  const busy = values.busy_slots?.trim();
  if (busy && !/^không(\s+(có|bận))?\.?$/i.test(busy)) {
    const unread = busy.split(/[;\n]+/).map((x) => x.trim()).filter((x) => x && !parseBusySlots(x).length);
    if (unread.length) issues.push({ key: 'busy_slots', level: 'error', message: `Không đọc được giờ bận "${unread.join('; ')}". Hãy viết theo dạng: T4 cả ngày; T5 18:00–22:00.` });
  }
  for (const [key, r] of Object.entries(RANGES)) {
    const raw = values[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = fieldNumber(key, String(raw));
    if (!Number.isFinite(n)) issues.push({ key, level: 'error', message: `Cần một số (${r.unit})${inMinutes(r.unit, String(raw))}.` });
    else if (n < r.min || n > r.max) issues.push({ key, level: 'error', message: `Ngoài khoảng hợp lý ${r.min}–${r.max} ${r.unit}.` });
  }
  const budget = fieldNumber('weekly_budget_min', values.weekly_budget_min ?? '');
  const session = fieldNumber('session_length_min', values.session_length_min ?? '');
  if (Number.isFinite(budget) && budget > 0) {
    const free = weeklyFreeMinutes(values);
    if (budget > free) {
      issues.push({ key: 'weekly_budget_min', level: 'warning', message: `Quỹ ${budget} phút/tuần lớn hơn thời gian rảnh ước tính ${free} phút/tuần (theo giờ bận, ngày nghỉ, giờ làm thêm).` });
    }
    if (Number.isFinite(session) && session > budget) {
      issues.push({ key: 'session_length_min', level: 'warning', message: `Một buổi ${session} phút dài hơn cả quỹ ${budget} phút/tuần.` });
    }
  }
  const rest = weekdaysIn(values.rest_days ?? null);
  if (rest.size === 7) issues.push({ key: 'rest_days', level: 'warning', message: 'Cả 7 ngày đều là ngày nghỉ học.' });
  return issues;
}
