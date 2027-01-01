import { freeRanges, totalMinutes } from '../schedule/slots';
import { PlanValidatorService, ValidateOptions } from './plan-validator.service';
import { PlanDayInput } from './plan.types';

/** One change a report suggestion makes to a plan. `time: null` = the old hour does not fit the new day, so the task becomes untimed. */
export type PlanChange = { taskId: number | null; title?: string; minutes?: number; date?: string; time?: null };

/** A plan with what is needed to judge a change to it. */
export type PlanState = { days: PlanDayInput[]; budget: number; deadline: string | null; opts: ValidateOptions };

/** Days a task may be put on: today or later, before the deadline, not a rest day, with at least 15 free minutes. */
export function usableDates(state: PlanState, now: string): string[] {
  return state.days
    .filter((d) => d.iso && d.iso >= now && (!state.deadline || d.iso < state.deadline) && !d.rest && totalMinutes(freeRanges(d)) >= 15)
    .map((d) => d.iso!);
}

function applied(days: PlanDayInput[], c: PlanChange): PlanDayInput[] {
  const from = days.find((d) => d.tasks.some((t) => t.id === String(c.taskId)));
  const old = from?.tasks.find((t) => t.id === String(c.taskId));
  const task = {
    ...(old ?? { id: 'new', title: '', minutes: 0 }),
    ...(c.title ? { title: c.title } : {}),
    ...(c.minutes ? { minutes: c.minutes } : {}),
    ...(c.time === null ? { time: undefined } : {}),
  };
  const date = c.date ?? from?.iso;
  return days.map((d) => {
    const rest = d.tasks.filter((t) => t !== old);
    return { ...d, tasks: d.iso === date ? [...rest, task] : rest };
  });
}

/**
 * Tries a change on a plan. Returns the change to store and the plan after it, or null when it must not be offered or applied:
 * the task is finished, missed or unknown, the day is past, busy or a rest day, or a blocking rule that held before would break.
 */
export function fitChange(validator: PlanValidatorService, state: PlanState, change: PlanChange, now: string): { change: PlanChange; state: PlanState } | null {
  const day = change.taskId === null ? null : state.days.find((d) => d.tasks.some((t) => t.id === String(change.taskId)));
  const task = day?.tasks.find((t) => t.id === String(change.taskId));
  if (change.taskId !== null && (!task || task.done || task.missed)) return null;
  const moved = change.date !== undefined && change.date !== day?.iso;
  if (moved ? !usableDates(state, now).includes(change.date!) : !day?.iso || day.iso < now) return null;

  const failing = (days: PlanDayInput[]) => validator.check(days, state.budget, state.deadline, state.opts);
  const before = failing(state.days);
  const brokenBefore = new Set(before.checks.filter((c) => !c.ok).map((c) => c.id));
  const tries: PlanChange[] = (moved || change.minutes) && task?.time ? [change, { ...change, time: null }] : [change];
  for (const c of tries) {
    const days = applied(state.days, c);
    const after = failing(days);
    // "free" (outside the hours the student drew) only warns on the student's own edits, but a suggestion should respect it.
    const newlyBroken = after.checks.some((x) => !x.ok && (x.blocking || x.id === 'free') && !brokenBefore.has(x.id));
    const worseBudget = brokenBefore.has('budget') && after.totalMinutes > before.totalMinutes;
    if (!newlyBroken && !worseBudget) return { change: c, state: { ...state, days } };
  }
  return null;
}
