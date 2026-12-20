import { weekdaysIn } from '../common/dates';
import { parseBusySlots } from './busy-slots';

export type ProfileIssue = { key: string; level: 'error' | 'warning'; message: string };

/** Accepted ranges for the numeric fields (ONB-02): outside them the field is flagged, never silently changed. */
const RANGES: Record<string, { min: number; max: number; unit: string }> = {
  weekly_budget_min: { min: 30, max: 2400, unit: 'phút/tuần' },
  session_length_min: { min: 10, max: 240, unit: 'phút' },
  work_hours_week: { min: 0, max: 80, unit: 'giờ/tuần' },
};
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
export function profileIssues(values: Record<string, string | null | undefined>): ProfileIssue[] {
  const issues: ProfileIssue[] = [];
  for (const [key, r] of Object.entries(RANGES)) {
    const raw = values[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(String(raw).replace(',', '.'));
    if (!Number.isFinite(n)) issues.push({ key, level: 'error', message: `Cần một số (${r.unit}).` });
    else if (n < r.min || n > r.max) issues.push({ key, level: 'error', message: `Ngoài khoảng hợp lý ${r.min}–${r.max} ${r.unit}.` });
  }
  const budget = Number(values.weekly_budget_min);
  const session = Number(values.session_length_min);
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
