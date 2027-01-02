import { Injectable } from '@nestjs/common';
import { busyRanges, freeRanges, toMin, totalMinutes, windowsOf } from '../schedule/slots';
import { PlanDayInput, RuleCheck, ValidationReport } from './plan.types';

export type ValidateOptions = {
  /** Tasks outside the hours the student drew are errors (plans written by the app). */
  strictFree?: boolean;
  /** Monday of the plan's week ("YYYY-MM-DD"); switches V2 on. */
  weekStart?: string | null;
  /** Minutes of the student's OTHER active plans in the same week (other courses); counted in V3. */
  otherMinutes?: number;
  /** Names of the documents the student owns for this course; switches V7 on for task materials. */
  ownedDocs?: string[] | null;
  /** Milestone of this week from the active roadmap; switches V10 on. */
  milestone?: { minutes: number; topic?: string | null } | null;
  /** Require output and done criterion on every task (V1, full form). Off for hand-edited plans in the browser. */
  strictFields?: boolean;
};

/** Free minutes of a day: 07:00–22:30 minus busy time (hours the student drew are a separate check); a rest day or an all-day busy slot gives 0 (V4). */
export function dayCapacity(day: PlanDayInput): number {
  if (day.rest || day.busy.some((b) => b.allDay)) return 0;
  if (typeof day.capacityMin === 'number') return Math.max(0, day.capacityMin);
  return totalMinutes(freeRanges({ ...day, free: undefined }));
}

export const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize('NFC')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3),
  );

/**
 * Rule-based plan validator V1–V10 (SDD §8), no LLM. Pure: same input, same report.
 * Blocking rules (V1–V7) decide whether a plan can be confirmed; warnings (V8–V10) are shown to the student only.
 * Rules whose input is not given (week, documents, milestone) are reported as not checked, never as passed.
 */
@Injectable()
export class PlanValidatorService {
  /** `deadline` ("YYYY-MM-DD", the goal's deadline) switches V6 on: no task may sit on the deadline day (the exam) or after it. */
  check(week: PlanDayInput[], budget: number, deadline?: string | null, opts: ValidateOptions = {}): ValidationReport {
    const days = week.map((d) => ({ ...d, tasks: d.tasks.filter((t) => !t.missed) }));
    const tasks = days.flatMap((d) => d.tasks.map((t) => ({ t, d })));
    const open = tasks.filter(({ t }) => !t.done); // finished work only counts as minutes: a rule cannot ask to change it
    const total = tasks.reduce((s, x) => s + (Number(x.t.minutes) || 0), 0);
    const checks: RuleCheck[] = [];
    const add = (c: RuleCheck) => checks.push(c);
    const list = (xs: string[]) => (xs.length ? xs.slice(0, 5).join('; ') + (xs.length > 5 ? ` (+${xs.length - 5})` : '') : undefined);

    // V1 Schema: every task has a title and minutes > 0 (and output + criterion in strict mode).
    const missing = open.filter(
      ({ t }) => !t.title?.trim() || !(Number(t.minutes) > 0) || (opts.strictFields && (!t.output?.trim() || !t.criterion?.trim())),
    );
    add({
      id: 'fields',
      rule: 'V1',
      ok: missing.length === 0,
      blocking: true,
      label: missing.length === 0 ? 'Nhiệm vụ đủ thông tin' : 'Thiếu thông tin nhiệm vụ',
      detail: missing.length ? `${missing.length} nhiệm vụ thiếu tên, số phút${opts.strictFields ? ', đầu ra hoặc tiêu chí' : ''}` : undefined,
    });

    // V2 Week window: every task falls inside the plan's week.
    if (opts.weekStart) {
      const end = new Date(Date.parse(`${opts.weekStart}T00:00:00Z`) + 6 * 86400_000).toISOString().slice(0, 10);
      const out = tasks.filter(({ d }) => !d.iso || d.iso < opts.weekStart! || d.iso > end);
      add({ id: 'window', rule: 'V2', ok: out.length === 0, blocking: true, label: out.length === 0 ? 'Trong tuần của kế hoạch' : 'Có nhiệm vụ ngoài tuần', detail: list(out.map(({ t, d }) => `${t.title} (${d.full})`)) });
    } else {
      add({ id: 'window', rule: 'V2', ok: true, blocking: false, skipped: true, label: 'Cửa sổ tuần: chưa kiểm tra (thiếu ngày đầu tuần)' });
    }

    // V3 Weekly budget: this plan plus the other active plans of the week ≤ budget.
    const other = Math.max(0, Number(opts.otherMinutes) || 0);
    add({
      id: 'budget',
      rule: 'V3',
      ok: total + other <= budget,
      blocking: true,
      label: other ? `Ngân sách ${total} + ${other} (môn khác)/${budget} phút` : `Ngân sách ${total}/${budget} phút`,
    });

    // V4 Day capacity: minutes of each day ≤ free minutes of that day.
    const over = days
      .map((d) => ({ d, used: d.tasks.filter((t) => !t.done).reduce((s, t) => s + (Number(t.minutes) || 0), 0), cap: dayCapacity(d) }))
      .filter((x) => x.used > 0 && x.used > x.cap);
    add({
      id: 'capacity',
      rule: 'V4',
      ok: over.length === 0,
      blocking: true,
      label: over.length === 0 ? 'Không ngày nào vượt thời gian rảnh' : 'Có ngày vượt thời gian rảnh',
      detail: list(over.map((x) => `${x.d.full}: ${x.used}/${x.cap} phút`)),
    });

    // The student may study on a day the profile calls a rest day, but should notice it.
    if (days.some((d) => d.restDay)) {
      const onRest = open.filter(({ d }) => d.restDay);
      add({ id: 'rest', rule: 'V4', ok: onRest.length === 0, blocking: false, label: onRest.length === 0 ? 'Không xếp việc vào ngày nghỉ' : 'Có nhiệm vụ vào ngày nghỉ trong hồ sơ', detail: list(onRest.map(({ t, d }) => `${t.title} (${d.full})`)) });
    }

    // V5 Busy hours: no task overlaps a busy slot, including slots that cross midnight; untimed tasks only clash with all-day slots.
    const clashes = tasks.filter(({ t, d }) => {
      if (t.done) return false;
      if (d.busy.some((b) => b.allDay)) return true;
      if (!t.time) return false;
      const s = toMin(t.time);
      const e = s + (Number(t.minutes) || 0);
      return busyRanges(d.busy).some(([bs, be]) => s < be && e > bs);
    });
    add({ id: 'busy', rule: 'V5', ok: clashes.length === 0, blocking: true, label: clashes.length === 0 ? 'Không trùng giờ bận' : 'Trùng giờ bận', detail: list(clashes.map(({ t, d }) => `${t.title} (${d.short})`)) });

    // Two tasks of this plan at the same hour.
    const double = days.flatMap((d) => {
      const timed = d.tasks.filter((t) => !t.done && t.time && /^\d\d:\d\d/.test(t.time) && Number(t.minutes) > 0).sort((a, b) => toMin(a.time!) - toMin(b.time!));
      let last = timed[0]; // the one that ends latest so far
      return timed.slice(1).flatMap((t) => {
        const before = last;
        const hit = toMin(t.time!) < toMin(before.time!) + Number(before.minutes);
        if (toMin(t.time!) + Number(t.minutes) > toMin(before.time!) + Number(before.minutes)) last = t;
        return hit ? [`${before.title} và ${t.title} (${d.short} ${t.time})`] : [];
      });
    });
    add({ id: 'overlap', rule: 'V5', ok: double.length === 0, blocking: true, label: double.length === 0 ? 'Các nhiệm vụ không trùng giờ nhau' : 'Hai nhiệm vụ trùng giờ nhau', detail: list(double) });

    // Outside the hours the student drew (blocks a generated plan; only a warning for the student's own edits).
    if (days.some((d) => d.free)) {
      const outside = tasks.filter(({ t, d }) => t.time && !t.done && !windowsOf(d).some(([s, e]) => toMin(t.time!) >= s && toMin(t.time!) + (Number(t.minutes) || 0) <= e));
      add({ id: 'free', rule: 'V5', ok: outside.length === 0, blocking: opts.strictFree === true, label: outside.length === 0 ? 'Nằm trong giờ rảnh' : 'Ngoài giờ rảnh đã chọn', detail: list(outside.map(({ t, d }) => `${t.title} (${d.short} ${t.time})`)) });
    }

    // V6 Deadline: no task on or after the goal's deadline (the exam day).
    if (deadline) {
      const late = open.filter(({ d }) => d.iso && d.iso >= deadline);
      add({ id: 'deadline', rule: 'V6', ok: late.length === 0, blocking: true, label: late.length === 0 ? 'Trước hạn chót' : 'Có nhiệm vụ vào hoặc sau ngày hạn chót', detail: list(late.map(({ t, d }) => `${t.title} (${d.full})`)) });
    } else {
      add({ id: 'deadline', rule: 'V6', ok: true, blocking: false, skipped: true, label: 'Hạn chót: chưa kiểm tra (mục tiêu không có hạn)' });
    }

    // V7 Ownership: a task's material must be one of the student's own documents for this course.
    if (opts.ownedDocs) {
      const owned = new Set(opts.ownedDocs);
      const foreign = open.filter(({ t }) => t.material && !owned.has(t.material));
      add({ id: 'owner', rule: 'V7', ok: foreign.length === 0, blocking: true, label: foreign.length === 0 ? 'Tài liệu thuộc người dùng' : 'Có tài liệu không thuộc người dùng', detail: list(foreign.map(({ t }) => `${t.title}: "${t.material}"`)) });
    }

    // V8 Balance (warning): no day holds more than 50% of the week's minutes, when the plan uses 2+ days.
    const usedDays = days.filter((d) => d.tasks.length > 0);
    const heavy = usedDays.length >= 2 ? usedDays.filter((d) => d.tasks.reduce((s, t) => s + (Number(t.minutes) || 0), 0) > total * 0.5) : [];
    add({ id: 'balance', rule: 'V8', ok: heavy.length === 0, blocking: false, label: heavy.length === 0 ? 'Phân bố đều trong tuần' : 'Một ngày chiếm hơn 50% thời gian tuần', detail: list(heavy.map((d) => d.full)) });

    // V9 Minimum (warning): tasks under 15 minutes are flagged.
    const short = tasks.filter((x) => x.t.minutes > 0 && x.t.minutes < 15);
    add({ id: 'short', rule: 'V9', ok: short.length === 0, blocking: false, label: short.length === 0 ? 'Không có nhiệm vụ dưới 15 phút' : 'Có nhiệm vụ dưới 15 phút', detail: list(short.map(({ t, d }) => `${t.title}, ${t.minutes} phút, ${d.full}`)) });

    // V10 Milestone match (warning): week minutes within ±20% of the milestone target, and the milestone topic appears in the tasks.
    if (opts.milestone && opts.milestone.minutes > 0) {
      const target = opts.milestone.minutes;
      const inRange = total >= target * 0.8 && total <= target * 1.2;
      const topicWords = words(opts.milestone.topic ?? '');
      const taskWords = words(tasks.map(({ t }) => t.title).join(' '));
      const covered = topicWords.size === 0 || [...topicWords].some((w) => taskWords.has(w));
      add({
        id: 'milestone',
        rule: 'V10',
        ok: inRange && covered,
        blocking: false,
        label: inRange && covered ? 'Khớp cột mốc lộ trình' : 'Chưa khớp cột mốc lộ trình',
        detail: [!inRange ? `${total}/${target} phút (cần trong ±20%)` : '', !covered ? `chưa thấy chủ đề "${opts.milestone.topic}"` : ''].filter(Boolean).join('; ') || undefined,
      });
    }

    return { checks, canConfirm: checks.every((c) => !c.blocking || c.ok), totalMinutes: total };
  }
}
