import { plainName } from '../i18n/text';
import { TranslateService } from '../i18n/translate.service';
import { DUE_EXERCISES } from '../quiz/review';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { addDays, appNow, ddmm, isoWeekday, today, WEEKDAY, weekStartOf } from '../common/dates';
import { DbService } from '../db/db.service';
import { ScheduleService } from '../schedule/schedule.service';
import { findStart, freeRanges, subtract, toMin, toTime } from '../schedule/slots';
import { MailerService } from './mailer.service';
import { dailyHtml, dailyText, quickLinks, MailLang, pick } from './mail-templates';
import { QuickLinksService } from './quick-links.service';

/**
 * Reminders and make-up tasks (advisor request #4).
 * - Reminder rules run when the student opens the app (GET /notifications) and on a timer for every student,
 *   so an opted-in student also gets the email when they do not open the app. dedupe_key keeps one reminder per rule per day.
 * - A missed task keeps its row (status 'skipped' + reason); the make-up task is a new row in the active plan that covers
 *   the chosen day, linked by makeup_of. It is added to the active plan directly instead of a new draft version (PLN-05),
 *   because the student picks the day from slots that already fit the daily load.
 */

export const MISS_REASONS: Record<string, string> = {
  no_access: 'Không vào học được (mạng, máy, tài liệu)',
  busy: 'Đang bận việc khác',
  sick: 'Ốm, mệt',
  forgot: 'Quên',
  other: 'Lý do khác',
};

type Kind = 'today' | 'review' | 'overdue' | 'inactive' | 'mentor_nudge' | 'mentor_request' | 'makeup' | 'mentor_message';
type NewNotification = { kind: Kind; title: string; body: string; taskId?: number | null; senderId?: string | null; dedupeKey?: string | null };
/** `mail` = longer text for the daily email, which must be enough to read on a phone without opening the app. */
type DailyReminder = NewNotification & { mail?: string };

const DEFAULT_INTERVAL_MIN = 60;
/** First run after start, so a computer switched on during the day still sends that day's email. */
const FIRST_RUN_MS = 15_000;

@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('RemindersService');
  private timer: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;

  constructor(
    private readonly translator: TranslateService,
    private readonly db: DbService,
    private readonly mailer: MailerService,
    private readonly schedule: ScheduleService,
    private readonly quick: QuickLinksService,
  ) {}

  onModuleInit(): void {
    const minutes = Number(process.env.REMINDER_INTERVAL_MIN ?? DEFAULT_INTERVAL_MIN);
    if (!Number.isFinite(minutes) || minutes <= 0) return; // REMINDER_INTERVAL_MIN=0 turns the timer off (tests)
    this.timer = setInterval(() => void this.runAll(), minutes * 60_000);
    this.timer.unref();
    this.firstRun = setTimeout(() => void this.runAll(), FIRST_RUN_MS);
    this.firstRun.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  /** Runs the reminder rules for every student who has an active plan. */
  async runAll(): Promise<number> {
    if (!this.db.available) return 0;
    const users = await this.db.query<{ id: string }>(
      `SELECT DISTINCT g.user_id AS id FROM goal g JOIN plan p ON p.goal_id = g.id JOIN app_user u ON u.id = g.user_id
        WHERE p.status = 'active' AND u.role = 'student'
        UNION SELECT c.user_id FROM review_card c WHERE NOT c.done
        UNION SELECT r.user_id FROM exercise_review r WHERE NOT r.done`,
    );
    let created = 0;
    for (const u of users) {
      try {
        created += await this.evaluate(u.id);
      } catch (err) {
        this.logger.warn(`Không chạy được nhắc nhở cho ${u.id}: ${(err as Error).message}`);
      }
    }
    return created;
  }

  /** Creates today's reminders for one student (at most one per rule per day). Returns how many are new. */
  async evaluate(userId: string): Promise<number> {
    const d = today();
    const tasks = await this.db.query<{ id: number; date: string; title: string; minutes: number; status: string; start_time: string | null }>(
      `SELECT t.id, t.date, t.title, t.minutes, t.status, t.start_time FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
        WHERE g.user_id = $1 AND p.status = 'active' AND t.date BETWEEN $2 AND $3 ORDER BY t.date, t.start_time NULLS LAST, t.id`,
      [userId, addDays(d, -7), d],
    );
    const open = (s: string) => s === 'planned' || s === 'in_progress';
    const out: DailyReminder[] = [];

    const due = tasks.filter((t) => t.date === d && open(t.status));
    if (due.length) {
      const minutes = due.reduce((s, t) => s + t.minutes, 0);
      out.push({
        kind: 'today',
        title: `Hôm nay bạn có ${due.length} việc (${minutes} phút)`,
        body: due.slice(0, 3).map((t) => `• ${t.title}`).join('\n'),
        mail: due.map((t) => `• ${t.start_time ? `${t.start_time.slice(0, 5)}: ` : ''}${t.title} (${t.minutes} phút)`).join('\n'),
        dedupeKey: `today:${d}`,
      });
    }

    const [{ n: reviews }] = await this.db.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM review_card c JOIN quiz_item i ON i.id = c.item_id WHERE c.user_id = $1 AND NOT c.done AND c.due_on <= $2 AND i.status = 'active'`,
      [userId, d],
    );
    const [{ n: sql }] = await this.db.query<{ n: number }>(`SELECT COUNT(*)::int AS n ${DUE_EXERCISES}`, [userId, d]);
    if (reviews || sql) {
      const what = [reviews && `${reviews} câu`, sql && `${sql} bài SQL`].filter(Boolean).join(' và ');
      out.push({ kind: 'review', title: `${what} từng sai đến hạn làm lại`, body: reviews ? 'Làm lại ở trang Luyện tập trước khi tạo câu hỏi mới.' : 'Làm lại ở trang Luyện tập.', dedupeKey: `review:${d}` });
    }

    const overdue = tasks.filter((t) => t.date < d && open(t.status));
    if (overdue.length) {
      out.push({
        kind: 'overdue',
        title: `${overdue.length} việc đã quá hạn`,
        body: `${overdue.slice(0, 3).map((t) => `• ${t.title} (${ddmm(t.date)})`).join('\n')}\nBạn có thể đánh dấu lý do bỏ lỡ và chọn ngày làm bù ở trang Hôm nay.`,
        taskId: overdue[0].id,
        dedupeKey: `overdue:${d}`,
      });
    }

    // Inactive: there were tasks on the last 2 days but no study log at all on those days.
    const last2 = [addDays(d, -1), addDays(d, -2)];
    if (last2.every((day) => tasks.some((t) => t.date === day))) {
      const logs = await this.db.query(`SELECT 1 FROM study_log WHERE user_id = $1 AND date = ANY($2::date[]) LIMIT 1`, [userId, last2]);
      if (!logs.length) {
        out.push({
          kind: 'inactive',
          title: '2 ngày rồi bạn chưa ghi nhật ký học',
          body: 'Nếu bạn đang bận, hãy đánh dấu lý do cho các việc đã lỡ để PersoAI xếp lịch làm bù cho nhẹ hơn.',
          dedupeKey: `inactive:${d}`,
        });
      }
    }

    let created = 0;
    for (const n of out) if (await this.notify(userId, n, false)) created++;
    if (out.length) await this.emailDaily(userId, d, out);
    return created;
  }

  /** The address to email, or null when the student did not opt in or has not proved the address is theirs. */
  private async mailTarget(userId: string): Promise<{ email: string; display_name: string; lang: MailLang } | null> {
    const [u] = await this.db.query<{ email: string; display_name: string; lang: MailLang }>(
      `SELECT email, display_name, lang FROM app_user WHERE id = $1 AND email_reminders AND email_verified_at IS NOT NULL`,
      [userId],
    );
    return u ?? null;
  }

  /** All of today's reminders in one email, once per day and only during the sending hours. */
  private async emailDaily(userId: string, d: string, items: DailyReminder[]): Promise<void> {
    if (!this.mailer.inHours) return;
    const u = await this.mailTarget(userId);
    if (!u) return;
    const lines = items.map((n) => (n.mail ?? n.body).split('\n'));
    const shown = await this.show(userId, u.lang, [...items.map((n) => n.title), ...lines.flat()]);
    let at = items.length;
    const sections = items.map((n, i) => ({ title: shown[i], lines: shown.slice(at, (at += lines[i].length)), today: n.kind === 'today' }));
    const footer = this.mailFooter(u.lang);
    const name = u.lang === 'en' ? plainName(u.display_name) : u.display_name;
    const base = this.mailer.actionUrl;
    // The buttons' link is made only after this email has won the day's slot in email_outbox, so two parallel runs cannot leave a dead link.
    const buttons = !!base && sections.some((x) => x.today);
    this.mailer.sendLater({
      userId,
      to: u.email,
      subject: `[PersoAI] ${shown[0]}`,
      body: dailyText(name, sections, footer, undefined, u.lang),
      dedupeKey: `daily:${d}`,
      build: buttons
        ? async () => {
            const links = quickLinks(base, await this.quick.issue(userId, d));
            return { text: dailyText(name, sections, footer, links, u.lang), html: dailyHtml(name, sections, footer, links, u.lang) };
          }
        : undefined,
    });
  }

  private mailFooter(lang: MailLang): string {
    const url = this.mailer.config.appUrl;
    return `${url ? `${pick(lang, 'Mở', 'Open')} PersoAI: ${url}\n` : ''}${pick(lang, 'Bạn có thể tắt email nhắc nhở ở trang Hồ sơ.', 'You can turn reminder emails off on the Profile page.')}`;
  }

  /** Reminder texts are written in Vietnamese; an English account gets them translated. */
  private show(userId: string, lang: MailLang, texts: string[]): Promise<string[]> {
    return this.translator.translate(userId, lang, texts).catch(() => texts);
  }

  /** One email for one event (mentor, chat, make-up), when the student opted in. Does not wait for SMTP. */
  async emailEvent(userId: string, title: string, body: string, notificationId: number): Promise<void> {
    const u = await this.mailTarget(userId);
    if (!u) return;
    const [subject, text] = await this.show(userId, u.lang, [title, body]);
    this.mailer.sendLater({
      userId,
      to: u.email,
      subject: `[PersoAI] ${subject}`,
      body: `${pick(u.lang, 'Chào', 'Hi')} ${u.lang === 'en' ? plainName(u.display_name) : u.display_name},\n\n${text}\n\n${this.mailFooter(u.lang)}`,
      notificationId,
    });
  }

  /** Inserts a notification (skipped if the dedupe key exists) and emails it when the student opted in. Returns the new id or null. */
  async notify(userId: string, n: NewNotification, email = true): Promise<number | null> {
    const [row] = await this.db.query<{ id: number }>(
      `INSERT INTO notification (user_id, kind, title, body, task_id, sender_id, dedupe_key) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`,
      [userId, n.kind, n.title, n.body, n.taskId ?? null, n.senderId ?? null, n.dedupeKey ?? null],
    );
    if (!row) return null;
    if (email) await this.emailEvent(userId, n.title, n.body, row.id);
    return row.id;
  }

  async list(userId: string) {
    await this.evaluate(userId);
    const rows = await this.db.query<{ id: number; kind: Kind; title: string; body: string; task_id: number | null; created_at: Date; read_at: Date | null; sender: string | null }>(
      `SELECT n.id, n.kind, n.title, n.body, n.task_id, n.created_at, n.read_at, s.display_name AS sender
         FROM notification n LEFT JOIN app_user s ON s.id = n.sender_id
        WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 20`,
      [userId],
    );
    const [{ n }] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM notification WHERE user_id = $1 AND read_at IS NULL`, [userId]);
    const [u] = await this.db.query<{ email: string; email_reminders: boolean; verified: boolean }>(
      `SELECT email, email_reminders, email_verified_at IS NOT NULL AS verified FROM app_user WHERE id = $1`,
      [userId],
    );
    return {
      unread: Number(n),
      emailReminders: !!u?.email_reminders && !!u.verified,
      email: u?.email ?? null,
      emailVerified: !!u?.verified,
      mailReal: this.mailer.real,
      items: rows.map((r) => ({
        id: String(r.id),
        kind: r.kind,
        title: r.title,
        body: r.body,
        taskId: r.task_id ? String(r.task_id) : null,
        sender: r.sender,
        createdAt: r.created_at,
        read: r.read_at !== null,
      })),
    };
  }

  async markRead(userId: string, id: number | 'all') {
    if (id === 'all') await this.db.query(`UPDATE notification SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
    else await this.db.query(`UPDATE notification SET read_at = now() WHERE user_id = $1 AND id = $2 AND read_at IS NULL`, [userId, id]);
    return { ok: true };
  }

  async setEmailReminders(userId: string, on: unknown) {
    if (typeof on !== 'boolean') throw new BadRequestException('Giá trị không hợp lệ.');
    const rows = await this.db.query(`UPDATE app_user SET email_reminders = $2 WHERE id = $1 AND (NOT $2 OR email_verified_at IS NOT NULL) RETURNING id`, [userId, on]);
    if (!rows.length) throw new ConflictException('Hãy xác minh email trước khi bật nhắc nhở qua email.');
    return { emailReminders: on };
  }

  /* ---------------- Missed tasks and make-up ---------------- */

  private async ownTask(userId: string, taskId: number) {
    const [t] = await this.db.query<{
      id: number;
      plan_id: number;
      goal_id: number;
      date: string;
      title: string;
      minutes: number;
      status: string;
      plan_status: string;
      miss_reason: string | null;
      makeup_of: number | null;
    }>(
      `SELECT t.id, t.plan_id, p.goal_id, t.date, t.title, t.minutes, t.status, p.status AS plan_status, t.miss_reason, t.makeup_of
         FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
      [taskId, userId],
    );
    if (!t) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
    return t;
  }

  /** Marks a task as missed with a reason and returns up to 3 days that can take the make-up. */
  async miss(userId: string, taskId: number, body: { reason?: unknown; note?: unknown }) {
    const reason = typeof body.reason === 'string' ? body.reason : '';
    if (!MISS_REASONS[reason]) throw new BadRequestException('Hãy chọn lý do bỏ lỡ.');
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : null;
    const t = await this.ownTask(userId, taskId);
    if (t.plan_status !== 'active') throw new BadRequestException('Chỉ đánh dấu được nhiệm vụ của kế hoạch đang áp dụng.');
    if (t.status === 'done') throw new BadRequestException('Nhiệm vụ này đã xong.');
    await this.db.query(`UPDATE task SET status = 'skipped', miss_reason = $2, miss_note = $3 WHERE id = $1`, [taskId, reason, note]);
    return { taskId: String(taskId), reason, reasonLabel: MISS_REASONS[reason], slots: await this.slots(userId, taskId) };
  }

  /**
   * Days from today to 6 days later where the make-up fits: the day belongs to an active plan of the same goal,
   * has a free hour long enough that no task of any course uses, and the day's load plus the task stays under the daily
   * cap (the larger of 90 minutes and one fifth of the weekly budget). Least-loaded days first; `time` is that free hour.
   */
  async slots(userId: string, taskId: number) {
    const t = await this.ownTask(userId, taskId);
    const d = today();
    const plans = await this.db.query<{ id: number; week_start: string; budget_minutes: number }>(
      `SELECT id, week_start, budget_minutes FROM plan WHERE goal_id = $1 AND status = 'active' AND week_start + 6 >= $2 AND week_start <= $3`,
      [t.goal_id, d, addDays(d, 6)],
    );
    const monday = weekStartOf(d);
    const week = [...(await this.schedule.week(userId, monday, { allTasks: true })), ...(await this.schedule.week(userId, addDays(monday, 7), { allTasks: true }))];
    const now = toMin(appNow().slice(11, 16));
    const out: { date: string; time: string; label: string; load: number; cap: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(d, i);
      const plan = plans.find((p) => p.week_start <= date && date <= addDays(p.week_start, 6));
      const day = week.find((x) => x.iso === date);
      if (!plan || !day) continue;
      const at = findStart(subtract(freeRanges(day), i === 0 ? [[0, now]] : []), t.minutes, null);
      if (at === null) continue;
      const [{ load }] = await this.db.query<{ load: string }>(
        `SELECT COALESCE(SUM(minutes), 0) AS load FROM task WHERE plan_id = $1 AND date = $2 AND status <> 'skipped'`,
        [plan.id, date],
      );
      const cap = Math.max(90, Math.ceil(plan.budget_minutes / 5));
      if (Number(load) + t.minutes > cap) continue;
      out.push({ date, time: toTime(at), label: `${i === 0 ? 'Hôm nay' : WEEKDAY[isoWeekday(date)]}, ${ddmm(date)}, ${toTime(at)}`, load: Number(load), cap });
    }
    return out.sort((a, b) => a.load - b.load || a.date.localeCompare(b.date)).slice(0, 3);
  }

  /** Creates the make-up task on one of the offered days. */
  async makeup(userId: string, taskId: number, body: { date?: unknown }) {
    const { notice, ...booked } = await this.db.alone(`makeup:${userId}`, () => this.bookMakeup(userId, taskId, body));
    await this.notify(userId, notice); // afterwards: it may send an email, which takes seconds
    return booked;
  }

  private async bookMakeup(userId: string, taskId: number, body: { date?: unknown }) {
    const date = typeof body.date === 'string' ? body.date : '';
    const t = await this.ownTask(userId, taskId);
    if (t.status !== 'skipped' || !t.miss_reason) throw new BadRequestException('Hãy đánh dấu lý do bỏ lỡ trước khi làm bù.');
    const [existing] = await this.db.query<{ id: number }>(`SELECT id FROM task WHERE makeup_of = $1 LIMIT 1`, [taskId]);
    if (existing) throw new BadRequestException('Nhiệm vụ này đã có lịch làm bù.');
    const slot = (await this.slots(userId, taskId)).find((s) => s.date === date);
    if (!slot) throw new BadRequestException('Ngày này không còn chỗ cho buổi làm bù.');
    const [plan] = await this.db.query<{ id: number }>(
      `SELECT id FROM plan WHERE goal_id = $1 AND status = 'active' AND week_start <= $2 AND week_start + 6 >= $2 ORDER BY version DESC LIMIT 1`,
      [t.goal_id, date],
    );
    const title = t.title.startsWith('Làm bù: ') ? t.title : `Làm bù: ${t.title}`;
    const [created] = await this.db.query<{ id: number }>(
      `INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, material, status, topic_id, makeup_of)
       SELECT $1, $2, $5, minutes, $3, output, done_criterion, material, 'planned', topic_id, id FROM task WHERE id = $4 RETURNING id`,
      [plan.id, date, title, taskId, slot.time],
    );
    await this.db.query('INSERT INTO task_exercise (task_id, exercise_id, position) SELECT $1, exercise_id, position FROM task_exercise WHERE task_id = $2', [created.id, taskId]);
    await this.db.query('INSERT INTO task_code_exercise (task_id, exercise_id, position) SELECT $1, exercise_id, position FROM task_code_exercise WHERE task_id = $2', [created.id, taskId]);
    const notice: NewNotification = {
      kind: 'makeup',
      title: `Đã xếp buổi làm bù: ${slot.label}`,
      body: `• ${title} (${t.minutes} phút)`,
      taskId: created.id,
      dedupeKey: `makeup:${taskId}`,
    };
    return { taskId: String(created.id), date, label: slot.label, notice };
  }
}
