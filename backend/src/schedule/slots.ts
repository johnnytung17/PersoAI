import { BusySlot, PlanDayInput } from '../plan/plan.types';

// Free time of a day as minute ranges, and placing tasks into it. Pure functions, no LLM and no database.

export type Range = [number, number];
/** Study window of a day when the student has not drawn their free hours: 07:00–22:30. */
export const DAY_START = 7 * 60;
export const DAY_END = 22 * 60 + 30;
const STEP = 5; // start times are rounded up to 5 minutes

export const toMin = (t: string): number => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const toTime = (n: number): string => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** Busy slots as [start, end) ranges inside one day; a slot that crosses midnight is split. */
export function busyRanges(busy: BusySlot[]): Range[] {
  const out: Range[] = [];
  for (const b of busy) {
    if (b.allDay) out.push([0, 24 * 60]);
    else if (b.start && b.end) {
      const s = toMin(b.start);
      const e = toMin(b.end);
      if (e > s) out.push([s, e]);
      else out.push([s, 24 * 60], [0, e]); // e.g. 22:00–02:00
    }
  }
  return out;
}

export function mergeRanges(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const [s, e] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else if (e > s) out.push([s, e]);
  }
  return out;
}

export function subtract(from: Range[], cut: Range[]): Range[] {
  let left = mergeRanges(from);
  for (const [cs, ce] of cut) left = left.flatMap(([s, e]): Range[] => (ce <= s || cs >= e ? [[s, e]] : [[s, cs] as Range, [ce, e] as Range].filter(([a, b]) => b > a)));
  return left;
}

/** Hours the student can study that day before any busy time: what they drew, or the default window. */
export const windowsOf = (day: PlanDayInput): Range[] => (day.free ? mergeRanges(day.free.map((f): Range => [toMin(f.start), toMin(f.end)])) : [[DAY_START, DAY_END]]);

/** Free ranges of a day: study hours minus busy time; none on a rest day. */
export function freeRanges(day: PlanDayInput): Range[] {
  if (day.rest) return [];
  return subtract(windowsOf(day), busyRanges(day.busy));
}

export const totalMinutes = (ranges: Range[]): number => ranges.reduce((s, [a, b]) => s + b - a, 0);

/** Start time inside `free` for `minutes`, the closest to `want` (or the earliest); null when nothing is long enough. */
export function findStart(free: Range[], minutes: number, want: number | null): number | null {
  let best: number | null = null;
  for (const [s, e] of free) {
    const first = Math.ceil(s / STEP) * STEP;
    const last = Math.floor((e - minutes) / STEP) * STEP;
    if (last < first) continue;
    const at = want === null ? first : Math.min(last, Math.max(first, Math.ceil(want / STEP) * STEP));
    if (best === null || (want !== null && Math.abs(at - want) < Math.abs(best - want))) best = at;
  }
  return best;
}

type Placeable = { date: string; time: string | null; minutes: number };
const MAX_PER_DAY = 3;

/**
 * Moves every task into the student's free time: a task keeps its time when that is free, else takes the closest free
 * time of the same day, else of the nearest usable day. A task that fits nowhere is left as it is, so the plan rules
 * still report it. `notBefore` hides the part of today that is already over.
 * The tasks keep their order ("the first 5 exercises" before "the next 5"), by their own day and hour: a task that has to
 * move pushes the later ones along. Only when that leaves less placed is each task placed on its own.
 */
export function placeTasks<T extends Placeable>(days: PlanDayInput[], usable: Set<string>, tasks: T[], notBefore?: { date: string; minute: number }): T[] {
  const wanted = (t: T) => `${t.date} ${t.time ?? '99:99'}`; // no time: after the timed tasks of that day
  const sorted = [...tasks].sort((a, b) => wanted(a).localeCompare(wanted(b)));
  const inOrder = placeAll(days, usable, sorted, true, notBefore);
  const alone = placeAll(days, usable, sorted, false, notBefore);
  const placed = (list: (T | null)[]) => list.filter(Boolean).length;
  const out = placed(inOrder) >= placed(alone) ? inOrder : restoreOrder(alone);
  return out.map((t, i) => t ?? sorted[i]).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
}

/** Tasks of the same length swap their places until they follow the wanted order again; the hours in use do not change. */
function restoreOrder<T extends Placeable>(list: (T | null)[]): (T | null)[] {
  const out = [...list];
  for (const minutes of new Set(list.flatMap((t) => (t ? [t.minutes] : [])))) {
    const at = list.flatMap((t, i) => (t?.minutes === minutes ? [i] : []));
    const places = at.map((i) => ({ date: list[i]!.date, time: list[i]!.time })).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    at.forEach((i, k) => (out[i] = { ...list[i]!, ...places[k] }));
  }
  return out;
}

/** One pass over `tasks`; null = fits nowhere. `ordered`: a task only goes after the ones before it. */
function placeAll<T extends Placeable>(days: PlanDayInput[], usable: Set<string>, tasks: T[], ordered: boolean, notBefore?: { date: string; minute: number }): (T | null)[] {
  const open = new Map<string, Range[]>();
  const count = new Map<string, number>();
  for (const d of days) {
    if (!d.iso || !usable.has(d.iso)) continue;
    open.set(d.iso, subtract(freeRanges(d), notBefore?.date === d.iso ? [[0, notBefore.minute]] : []));
  }
  const dates = [...open.keys()].sort();
  const want = (t: T) => (t.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(t.time) ? toMin(t.time) : null);
  let last = { date: '', end: 0 }; // where the previous task ends (ordered only)
  const place = (t: T, date: string): T | null => {
    let free = open.get(date);
    if (ordered && free) free = date < last.date ? [] : date === last.date ? subtract(free, [[0, last.end]]) : free;
    if (!free || !(t.minutes > 0) || (count.get(date) ?? 0) >= MAX_PER_DAY) return null;
    const at = findStart(free, t.minutes, want(t));
    if (at === null) return null;
    open.set(date, subtract(free, [[at, at + t.minutes]]));
    last = { date, end: at + t.minutes };
    count.set(date, (count.get(date) ?? 0) + 1);
    return { ...t, date, time: toTime(at) };
  };
  const out: (T | null)[] = tasks.map(() => null);
  const gap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));
  // Without an order to keep, tasks that can stay on their own day go first, so a moved task never pushes them out.
  if (!ordered) tasks.forEach((t, i) => (out[i] = place(t, t.date)));
  tasks.forEach((t, i) => {
    if (out[i] || (out[i] = place(t, t.date))) return;
    for (const date of [...dates].sort((a, b) => gap(a, t.date) - gap(b, t.date) || a.localeCompare(b))) if ((out[i] = place(t, date))) return;
  });
  return out;
}

export type FreeSlot = { weekday: number; start: string; end: string };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Free hours sent by the browser → clean, merged slots; null when something is not valid (nothing is guessed). */
export function parseFreeSlots(raw: unknown): FreeSlot[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const byDay = new Map<number, Range[]>();
  for (const r of raw as { weekday?: unknown; start?: unknown; end?: unknown }[]) {
    const wd = r?.weekday;
    if (typeof wd !== 'number' || !Number.isInteger(wd) || wd < 1 || wd > 7) return null;
    if (typeof r.start !== 'string' || typeof r.end !== 'string' || !TIME.test(r.start) || !TIME.test(r.end) || toMin(r.end) <= toMin(r.start)) return null;
    byDay.set(wd, [...(byDay.get(wd) ?? []), [toMin(r.start), toMin(r.end)]]);
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).flatMap(([weekday, rs]) => mergeRanges(rs).map(([s, e]) => ({ weekday, start: toTime(s), end: toTime(e) })));
}

export type ShareInput = { courseId: string; priority: string; daysLeft: number };

/**
 * Splits the weekly budget between the courses being studied: higher priority and a closer deadline get more.
 * Weight = priority (3/2/1) × urgency (≤ 14 days: 2, ≤ 30 days: 1.5, else 1). Goals past their deadline get nothing.
 */
export function shareBudget(budget: number, goals: ShareInput[]): Map<string, number> {
  const weight = (g: ShareInput) => (g.daysLeft < 0 ? 0 : ({ high: 3, medium: 2, low: 1 }[g.priority] ?? 2) * (g.daysLeft <= 14 ? 2 : g.daysLeft <= 30 ? 1.5 : 1));
  const sum = goals.reduce((s, g) => s + weight(g), 0);
  return new Map(goals.map((g) => [g.courseId, sum ? Math.floor((budget * weight(g)) / sum / 5) * 5 : 0]));
}
