import { addDays } from '../common/dates';

/** Streak lengths that earn a badge; the frontend has one badge and one tree stage per entry, in this order. */
export const BADGE_DAYS = [1, 3, 7, 14, 30, 60];

export type Badge = { days: number; earnedOn: string | null };
export type Streak = { days: number; studiedToday: boolean; restToday: boolean; best: number; badges: Badge[] };

/**
 * Consecutive study days ending today, and the longest run ever with the day each badge was first reached.
 * `studied` and `rest` are "YYYY-MM-DD" days; a rest day (reported busy or sick) is stepped over: it neither adds to a
 * run nor ends it. Today without study does not end it either. Studying on a rest day counts like any other day.
 */
export function computeStreak(studied: Iterable<string>, rest: Iterable<string>, todayIso: string): Streak {
  const on = new Set(studied);
  const off = new Set(rest);
  const badges: Badge[] = BADGE_DAYS.map((days) => ({ days, earnedOn: null }));
  let days = 0;
  let best = 0;
  const first = [...on].sort()[0];
  for (let d = first ?? todayIso; d <= todayIso; d = addDays(d, 1)) {
    if (on.has(d)) {
      best = Math.max(best, ++days);
      for (const b of badges) if (!b.earnedOn && days >= b.days) b.earnedOn = d;
    } else if (!off.has(d) && d !== todayIso) days = 0;
  }
  return { days, studiedToday: on.has(todayIso), restToday: !on.has(todayIso) && off.has(todayIso), best, badges };
}
