import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../db/db.service';
import type { QuickAccess } from './quick-links.service';
import { RemindersService } from './reminders.service';

export type QuickTask = { id: number; title: string; minutes: number; start_time: string | null };
export type MakeupItem = QuickTask & { slots: { date: string; time: string; label: string }[] };
export type DaySummary = { id: number; title: string; m_date: string | null; m_time: string | null };

const BASE = `FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND p.status = 'active' AND t.date = $2`;

/**
 * What the email buttons do. They only reuse the app's own rules (RemindersService.miss / makeup) and only for the tasks of the
 * link's day, so a link cannot read anything but task titles and cannot touch another day or another account.
 */
@Injectable()
export class QuickActionsService {
  private readonly logger = new Logger('QuickActions');

  constructor(
    private readonly db: DbService,
    private readonly reminders: RemindersService,
  ) {}

  openTasks(a: QuickAccess): Promise<QuickTask[]> {
    return this.db.query<QuickTask>(`SELECT t.id, t.title, t.minutes, t.start_time ${BASE} AND t.status IN ('planned', 'in_progress') ORDER BY t.start_time NULLS LAST, t.id`, [a.userId, a.day]);
  }

  /** Missed on this day (by a button or in the app) and still without a make-up task. */
  private waiting(a: QuickAccess): Promise<QuickTask[]> {
    return this.db.query<QuickTask>(
      `SELECT t.id, t.title, t.minutes, t.start_time ${BASE} AND t.status = 'skipped' AND t.miss_reason IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM task m WHERE m.makeup_of = t.id) ORDER BY t.start_time NULLS LAST, t.id`,
      [a.userId, a.day],
    );
  }

  /** Marks every open task of the day as missed. Returns how many were marked. */
  async dropToday(a: QuickAccess, reason: 'busy' | 'sick'): Promise<number> {
    let n = 0;
    for (const t of await this.openTasks(a)) {
      try {
        await this.reminders.miss(a.userId, t.id, { reason });
        n++;
      } catch (err) {
        this.logger.warn(`Không đánh dấu được việc ${t.id}: ${(err as Error).message}`);
      }
    }
    return n;
  }

  async makeupOptions(a: QuickAccess): Promise<MakeupItem[]> {
    const out: MakeupItem[] = [];
    // The student just said today is not possible, so today is not offered here (the app's own make-up list still can).
    for (const t of await this.waiting(a)) {
      const slots: MakeupItem['slots'] = await this.reminders.slots(a.userId, t.id).catch(() => []);
      out.push({ ...t, slots: slots.filter((s) => s.date !== a.day) });
    }
    return out;
  }

  /** choices: task id → chosen day. Tasks that are not waiting for a make-up are ignored; a day that is no longer free is skipped. */
  async saveMakeup(a: QuickAccess, choices: Map<number, string>): Promise<void> {
    const allowed = new Set((await this.waiting(a)).map((t) => t.id));
    for (const [id, date] of choices) {
      if (!allowed.has(id)) continue;
      try {
        await this.reminders.makeup(a.userId, id, { date });
      } catch (err) {
        this.logger.warn(`Không xếp được buổi làm bù cho việc ${id}: ${(err as Error).message}`);
      }
    }
  }

  summary(a: QuickAccess): Promise<DaySummary[]> {
    return this.db.query<DaySummary>(
      `SELECT t.id, t.title, m.date AS m_date, m.start_time AS m_time ${BASE.replace('WHERE', 'LEFT JOIN task m ON m.makeup_of = t.id WHERE')}
          AND t.status = 'skipped' AND t.miss_reason IS NOT NULL ORDER BY t.start_time NULLS LAST, t.id`,
      [a.userId, a.day],
    );
  }
}
