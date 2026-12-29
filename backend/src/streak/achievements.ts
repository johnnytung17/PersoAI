import { addDays, weekStartOf } from '../common/dates';

export const CALENDAR_WEEKS = 12;
/** Logged minutes from which a day is drawn as a long study day. */
export const LONG_DAY_MINUTES = 60;

export type CalendarDay = { day: string; kind: 'none' | 'study' | 'long' | 'rest' };

/** The last 12 weeks, Monday first, ending today (future days of this week are left out). */
export function calendar(studied: Iterable<string>, rest: Iterable<string>, minutes: Map<string, number>, todayIso: string): CalendarDay[] {
  const on = new Set(studied);
  const off = new Set(rest);
  const out: CalendarDay[] = [];
  for (let day = addDays(weekStartOf(todayIso), -7 * (CALENDAR_WEEKS - 1)); day <= todayIso; day = addDays(day, 1)) {
    out.push({ day, kind: on.has(day) ? ((minutes.get(day) ?? 0) >= LONG_DAY_MINUTES ? 'long' : 'study') : off.has(day) ? 'rest' : 'none' });
  }
  return out;
}

/** The student's own bests: the day with the most logged minutes and the week with the most study days (the earliest on a tie). */
export function records(studied: Iterable<string>, minutes: Map<string, number>, todayIso: string) {
  let longestDay: { day: string; minutes: number } | null = null;
  for (const [day, m] of [...minutes].sort()) if (day <= todayIso && m > 0 && m > (longestDay?.minutes ?? 0)) longestDay = { day, minutes: m };
  const weeks = new Map<string, number>();
  for (const day of [...new Set(studied)].filter((d) => d <= todayIso).sort()) {
    const week = weekStartOf(day);
    weeks.set(week, (weeks.get(week) ?? 0) + 1);
  }
  let bestWeek: { weekStart: string; days: number } | null = null;
  for (const [weekStart, days] of weeks) if (days > (bestWeek?.days ?? 0)) bestWeek = { weekStart, days };
  return { longestDay, bestWeek };
}
