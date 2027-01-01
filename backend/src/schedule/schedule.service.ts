import { BadRequestException, Injectable } from '@nestjs/common';
import { addDays, daysBetween, today, WEEKDAY, WEEKDAY_SHORT, weekdaysIn } from '../common/dates';
import { DbService } from '../db/db.service';
import { BusySlot, PlanDayInput } from '../plan/plan.types';
import { FreeSlot, freeRanges, parseFreeSlots, shareBudget, totalMinutes } from './slots';

const hhmm = (t: string): string => t.slice(0, 5);

/** The student's week: hours they can study, fixed busy hours, and tasks already placed for other courses. */
@Injectable()
export class ScheduleService {
  constructor(private readonly db: DbService) {}

  freeSlots(userId: string): Promise<FreeSlot[]> {
    return this.db
      .query<{ weekday: number; start_at: string; end_at: string }>('SELECT weekday, start_at, end_at FROM free_slot WHERE user_id = $1 ORDER BY weekday, start_at', [userId])
      .then((rows) => rows.map((r) => ({ weekday: r.weekday, start: hhmm(r.start_at), end: hhmm(r.end_at) })));
  }

  /**
   * The 7 days of a week without tasks. `goalId`: tasks of the student's OTHER active plans become busy time, so two
   * courses never get the same hour. `allTasks`: every active task counts as busy (used to find room for a make-up).
   */
  async week(userId: string, weekStart: string, opts: { goalId?: number; allTasks?: boolean } = {}): Promise<PlanDayInput[]> {
    const [busy, free, others, profile] = await Promise.all([
      this.db.query<{ weekday: number; label: string; all_day: boolean; start_at: string | null; end_at: string | null }>(
        'SELECT weekday, label, all_day, start_at, end_at FROM busy_slot WHERE user_id = $1 ORDER BY weekday, start_at',
        [userId],
      ),
      this.freeSlots(userId),
      this.db.query<{ date: string; start: string; stop: string; name: string }>(
        `SELECT t.date, to_char(t.start_time, 'HH24:MI') AS start, to_char(LEAST(t.start_time + make_interval(mins => t.minutes), TIME '23:59'), 'HH24:MI') AS stop, c.name
           FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id JOIN course c ON c.id = g.course_id
          WHERE g.user_id = $1 AND p.status = 'active' AND t.date BETWEEN $2 AND $3 AND t.start_time IS NOT NULL AND t.minutes > 0 AND t.status <> 'skipped'
            AND ($4::boolean OR p.goal_id <> $5) ORDER BY t.date, t.start_time`,
        [userId, weekStart, addDays(weekStart, 6), opts.allTasks === true, opts.goalId ?? 0],
      ),
      this.db.query<{ rest: string | null }>(`SELECT data->>'rest_days' AS rest FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1`, [userId]),
    ]);
    const rest = weekdaysIn(profile[0]?.rest);
    return Array.from({ length: 7 }, (_, i) => {
      const wd = i + 1;
      const iso = addDays(weekStart, i);
      const slots: BusySlot[] = busy
        .filter((b) => b.weekday === wd)
        .map((b) => ({ label: b.label, allDay: b.all_day || undefined, start: b.start_at ? hhmm(b.start_at) : undefined, end: b.end_at ? hhmm(b.end_at) : undefined }));
      for (const o of others) if (o.date === iso) slots.push({ label: `${opts.allTasks ? 'Đã có lịch' : 'Môn khác'}: ${o.name} ${o.start}–${o.stop}`, start: o.start, end: o.stop });
      return {
        key: WEEKDAY_SHORT[wd].toLowerCase(),
        short: WEEKDAY_SHORT[wd],
        full: WEEKDAY[wd],
        iso,
        busy: slots,
        rest: rest.has(wd) || undefined,
        // Once the student has drawn free hours, a weekday without any is a day without study time.
        free: free.length ? free.filter((f) => f.weekday === wd).map((f) => ({ start: f.start, end: f.end })) : undefined,
        tasks: [],
      };
    });
  }

  /** GET /availability: the drawn hours, the fixed busy hours, and how the week's budget compares with them. */
  async availability(userId: string) {
    const [slots, budget, stated, busy] = await Promise.all([
      this.freeSlots(userId),
      this.budget(userId),
      this.statedBudget(userId),
      this.db.query<{ weekday: number; label: string; all_day: boolean; start_at: string | null; end_at: string | null }>(
        'SELECT weekday, label, all_day, start_at, end_at FROM busy_slot WHERE user_id = $1 ORDER BY weekday, start_at',
        [userId],
      ),
    ]);
    const days = await this.week(userId, '2026-01-05'); // any past Monday: no tasks, only the weekly pattern
    return {
      slots,
      busy: busy.map((b) => ({ weekday: b.weekday, label: b.label, allDay: b.all_day, start: b.start_at ? hhmm(b.start_at) : null, end: b.end_at ? hhmm(b.end_at) : null })),
      freeMinutes: totalMinutes(days.flatMap(freeRanges)),
      restDays: days.flatMap((d, i) => (d.rest ? [i + 1] : [])),
      budget,
      budgetFromProfile: stated !== null,
    };
  }

  async saveAvailability(userId: string, raw: unknown) {
    const slots = parseFreeSlots(raw);
    if (!slots) throw new BadRequestException('Giờ rảnh không hợp lệ: mỗi khung cần thứ (1–7) và giờ kết thúc sau giờ bắt đầu.');
    await this.db.tx(async (q) => {
      await q('DELETE FROM free_slot WHERE user_id = $1', [userId]);
      for (const s of slots) await q('INSERT INTO free_slot (user_id, weekday, start_at, end_at) VALUES ($1, $2, $3, $4)', [userId, s.weekday, s.start, s.end]);
    });
    return this.availability(userId);
  }

  /** Weekly study budget in minutes: the one set for that week, else the profile's (180 when the student gave none). */
  async budget(userId: string, weekStart?: string): Promise<number> {
    const own = weekStart ? await this.weekBudget(userId, weekStart) : null;
    return own ?? Math.min(2400, Math.max(30, (await this.statedBudget(userId)) ?? 180));
  }

  /** The minutes set for this one week, or null when the week follows the profile. */
  async weekBudget(userId: string, weekStart: string): Promise<number | null> {
    const [row] = await this.db.query<{ minutes: number }>('SELECT minutes FROM week_budget WHERE user_id = $1 AND week_start = $2', [userId, weekStart]);
    return row?.minutes ?? null;
  }

  /** Adds minutes to one week only. Open plans of that week take the new budget, so every course is checked against it. */
  async addBudget(userId: string, weekStart: string, extra: number): Promise<number> {
    let total = 0;
    await this.db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`budget:${userId}`]); // two additions at once both count
      total = (await this.budget(userId, weekStart)) + extra;
      if (total > 2400) throw new BadRequestException('Quỹ giờ một tuần tối đa 2400 phút.');
      await q(
        `INSERT INTO week_budget (user_id, week_start, minutes) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, week_start) DO UPDATE SET minutes = EXCLUDED.minutes`,
        [userId, weekStart, total],
      );
      await q(
        `UPDATE plan p SET budget_minutes = $3 FROM goal g
          WHERE g.id = p.goal_id AND g.user_id = $1 AND p.week_start = $2 AND p.status IN ('draft', 'active')`,
        [userId, weekStart, total],
      );
    });
    return total;
  }

  /** The minutes written in the latest profile, or null when there is no profile or no budget in it. */
  private async statedBudget(userId: string): Promise<number | null> {
    const [p] = await this.db.query<{ v: string | null }>(
      `SELECT COALESCE(data->>'weekly_budget_min', data->>'budget') AS v FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1`,
      [userId],
    );
    return Math.round(Number(String(p?.v ?? '').replace(/[^\d.]/g, ''))) || null;
  }

  /** Minutes per week for each course that has an active roadmap (see shareBudget). */
  async shares(userId: string, budget: number): Promise<Map<string, number>> {
    const goals = await this.db.query<{ course_id: string; priority: string; deadline: string }>(
      `SELECT DISTINCT ON (g.course_id) g.course_id, g.priority, g.deadline FROM goal g
        WHERE g.user_id = $1 AND g.status = 'active' AND EXISTS (SELECT 1 FROM roadmap r WHERE r.goal_id = g.id AND r.status = 'active') ORDER BY g.course_id, g.deadline, g.id`,
      [userId],
    );
    return shareBudget(budget, goals.map((g) => ({ courseId: g.course_id, priority: g.priority, daysLeft: daysBetween(today(), g.deadline) })));
  }
}
