import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { appNow, addDays, daysBetween, ddmm, ddmmyyyy, isIsoDate, isoWeekday, parseDeadline, today, vnDay, weekStartOf, WEEKDAY, WEEKDAY_SHORT } from '../common/dates';
import { DbService } from '../db/db.service';
import { aiFetch } from '../llm/ai-service';
import { parseBusySlots } from '../profile/busy-slots';
import { canonicalValue } from '../profile/time-words';
import { fieldNumber, NUMERIC_FIELDS, profileIssues } from '../profile/profile-checks';
import { fitChange, PlanChange, PlanState } from '../plan/plan-change';
import { PlanValidatorService, ValidateOptions } from '../plan/plan-validator.service';
import { QuizService } from '../quiz/quiz.service';
import { ScheduleService } from '../schedule/schedule.service';
import { placeTasks, toMin, toTime } from '../schedule/slots';
import { generateCourseCode } from './course-code';
import { BuiltInCourse, matchBuiltInCourse } from './course-match';
import { PlanDayInput } from '../plan/plan.types';

// Every method takes userId from the login session (AccessGuard) and filters by owner_id (AUTH-03).
export const COURSE = 'csdl';
const PLAN_STATUS: Record<string, string> = { draft: 'Bản nháp', active: 'Đang áp dụng', superseded: 'Đã thay thế', discarded: 'Đã bỏ' };
const PRIORITY: Record<string, string> = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };
const PRIORITY_IN: Record<string, string> = { Cao: 'high', 'Trung bình': 'medium', Thấp: 'low' };
const KIND: Record<string, string> = { course: 'Tài liệu môn', reference: 'Tham khảo', own_work: 'Bài làm của tôi' };
const KIND_IN: Record<string, string> = { 'Tài liệu môn': 'course', 'Tham khảo': 'reference', 'Bài làm của tôi': 'own_work' };
const DOC_STATUS: Record<string, string> = { indexed: 'Đã lập chỉ mục', processing: 'Đang xử lý', failed: 'Lỗi' };
const TASK_STATUS: Record<string, string> = { planned: 'Chưa làm', in_progress: 'Đang làm', done: 'Xong', skipped: 'Bỏ qua' };
const LOG_STATUS_IN: Record<string, string> = { Xong: 'done', 'Đang làm': 'in_progress', 'Bỏ qua': 'skipped' };
const ORIGIN: Record<string, string> = { confirmed: 'Đã xác nhận', extracted: 'Trích xuất', typed: 'Tự nhập' };
const ORIGIN_IN: Record<string, string> = { 'Đã xác nhận': 'confirmed', 'Trích xuất': 'extracted', 'Tự nhập': 'typed' };
// The 12 profile fields (ONB, SRS Appendix B); keys match frontend/lib/mock.ts profile12.
export const PROFILE_FIELDS: { key: string; label: string; question: string }[] = [
  { key: 'study_year_major', label: 'Năm học, ngành', question: 'Bạn học năm mấy, ngành gì?' },
  { key: 'busy_slots', label: 'Giờ bận cố định', question: 'Bạn bận vào những khung giờ cố định nào trong tuần?' },
  { key: 'preferred_times', label: 'Khung giờ học ưa thích', question: 'Bạn thường học hiệu quả nhất vào buổi nào (sáng, chiều hay tối)?' },
  { key: 'weekly_budget_min', label: 'Số phút tự học mỗi tuần', question: 'Mỗi tuần bạn dành được khoảng bao nhiêu phút để tự học?' },
  { key: 'session_length_min', label: 'Độ dài buổi học ưa thích (phút)', question: 'Một buổi học của bạn thường kéo dài bao lâu?' },
  { key: 'rest_days', label: 'Ngày nghỉ học', question: 'Bạn muốn nghỉ học vào ngày nào trong tuần?' },
  { key: 'work_hours_week', label: 'Giờ làm thêm mỗi tuần', question: 'Mỗi tuần bạn đi làm thêm khoảng bao nhiêu giờ?' },
  { key: 'strengths', label: 'Điểm mạnh', question: 'Bạn tự tin nhất ở phần nào của môn học?' },
  { key: 'weaknesses', label: 'Chỗ hay nhầm', question: 'Bạn hay nhầm hoặc thấy khó ở phần nào?' },
  { key: 'learning_style', label: 'Cách học', question: 'Bạn học tốt nhất bằng cách nào (đọc, xem ví dụ, hay làm bài)?' },
  { key: 'semester_goal', label: 'Mục tiêu học kỳ', question: 'Mục tiêu của bạn trong học kỳ này là gì?' },
  { key: 'explain_language', label: 'Ngôn ngữ giải thích', question: 'Bạn muốn giải thích bằng tiếng Việt, tiếng Anh hay kết hợp?' },
];
// Profile versions saved before the 12-field form used 5 keys; read them through this map so old data still shows.
const LEGACY_KEYS: Record<string, string> = { budget: 'weekly_budget_min', busy: 'busy_slots', goal: 'semester_goal', skill: 'weaknesses', best: 'preferred_times' };
const SCANNED_ERROR = 'Không tìm thấy chữ (PDF quét). PersoAI chưa hỗ trợ OCR.';

const hhmm = (t: string | null): string | undefined => (t ? t.slice(0, 5) : undefined);

type TaskRow = {
  id: number;
  plan_id: number;
  date: string;
  start_time: string | null;
  minutes: number;
  title: string;
  output: string;
  done_criterion: string;
  material: string | null;
  status: string;
  copied_from: number | null;
};
type Tx = <R extends object>(sql: string, params?: unknown[]) => Promise<R[]>;
/** The copies `n` in plan $2 of the tasks `o` of plan $1 ($3 = status of plan $1, $4 = only these tasks): a copy of a draft's task points at the task the draft was made from. */
const COPY_OF = `task n JOIN task o ON o.plan_id = $1 AND n.copied_from = CASE WHEN $3 = 'draft' THEN COALESCE(o.copied_from, o.id) ELSE o.id END AND ($4::int[] IS NULL OR o.id = ANY($4))`;
/** What a student did for a task; it moves to the task's copy when a new version of the plan is confirmed. */
const PROGRESS_TABLES = ['study_log', 'quiz_session', 'exercise_attempt', 'code_attempt', 'interaction', 'notification', 'mentor_message'];
/** A task that a new version of the plan must not lose: started, finished, missed, or a make-up session the student chose. */
const WORTH_KEEPING = `(t.status <> 'planned' OR t.makeup_of IS NOT NULL OR EXISTS (SELECT 1 FROM study_log l WHERE l.task_id = t.id) OR EXISTS (SELECT 1 FROM quiz_session s WHERE s.task_id = t.id))`;
export type KeptTask = { id: number; date: string; start_time: string | null; minutes: number; title: string; material: string | null; status: string };
type PlanRow = { id: number; goal_id: number; version: number; status: string; week_start: string; budget_minutes: number; note: string | null; created_at: Date };

const MAX_TASK_TITLE = 200;
/** Documents of one account, all courses together (each is at most 20 MB). */
const MAX_DOCUMENTS = 50;
const CUT_OFF = 'Việc xử lý bị ngắt giữa chừng nên chưa lập chỉ mục xong. Hãy xoá rồi tải lại tài liệu.';

@Injectable()
export class DataService {
  private readonly logger = new Logger('DataService');
  constructor(
    private readonly db: DbService,
    private readonly validator: PlanValidatorService,
    private readonly quiz: QuizService,
    private readonly schedule: ScheduleService,
  ) {}

  private weekStartOf(d: string): string {
    return weekStartOf(d);
  }

  /* ---------------- Today ---------------- */

  /**
   * Today's session. With several active plans this week (one per course) the page shows one course at a time:
   * the requested course if it has a plan, else the first course with a task still open today, else one with a task today, else the first plan.
   * `taskId` opens one of today's tasks (its course comes with it); without it the first one still open today is shown.
   * `courses` lists every course with an active plan so the page can show all of them and how many tasks are due today.
   */
  async today(userId: string, courseId?: string, taskId?: number) {
    const now = today();
    const weekStart = this.weekStartOf(now);
    const dateLabel = `${WEEKDAY[isoWeekday(now)]}, ${ddmmyyyy(now)}`;
    const rows = await this.db.query<PlanRow & { course_id: string; course_name: string; today_tasks: string; open_today: string }>(
      `SELECT p.*, g.course_id, c.name AS course_name,
              (SELECT COUNT(*) FROM task t WHERE t.plan_id = p.id AND t.date = $3)                          AS today_tasks,
              (SELECT COUNT(*) FROM task t WHERE t.plan_id = p.id AND t.date = $3 AND t.status NOT IN ('done', 'skipped')) AS open_today
         FROM plan p JOIN goal g ON g.id = p.goal_id JOIN course c ON c.id = g.course_id
        WHERE g.user_id = $1 AND p.week_start = $2 AND p.status = 'active'
        ORDER BY c.name, (g.status = 'active') DESC, p.id`,
      [userId, weekStart, now],
    );
    const plans = rows.filter((p, i) => rows.findIndex((x) => x.course_id === p.course_id) === i); // a goal replaced this week also left a plan
    const courses = plans.map((p) => ({ courseId: p.course_id, courseName: p.course_name, tasksToday: Number(p.today_tasks), openToday: Number(p.open_today) }));
    const [asked] = Number.isSafeInteger(taskId) && plans.length
      ? await this.db.query<{ id: number; plan_id: number }>('SELECT id, plan_id FROM task WHERE id::text = $1 AND plan_id = ANY($2) AND date = $3', [String(taskId), plans.map((p) => p.id), now])
      : [];
    const plan = plans.find((p) => p.id === asked?.plan_id) ?? plans.find((p) => p.course_id === courseId) ?? plans.find((p) => Number(p.open_today) > 0) ?? plans.find((p) => Number(p.today_tasks) > 0) ?? plans[0];
    if (!plan) return { hasPlan: false, dateLabel, weekLabel: 'Chưa có kế hoạch đang áp dụng', courses, task: null, others: [], week: [] };
    const tasks = await this.db.query<TaskRow>('SELECT * FROM task WHERE plan_id = $1 ORDER BY date, start_time', [plan.id]);
    // Week number of this course's goal (counted per course, not across every goal).
    const [{ n }] = await this.db.query<{ n: string }>(
      `SELECT COUNT(DISTINCT p.week_start) AS n FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND g.course_id = $2 AND p.week_start <= $3`,
      [userId, plan.course_id, weekStart],
    );
    const done = tasks.filter((t) => t.status === 'done').length;
    const due = tasks.filter((t) => t.date === now);
    // Reported as missed but never given another day: the week list still offers one.
    const missed = new Set(
      (await this.db.query<{ id: number }>(
        `SELECT t.id FROM task t WHERE t.plan_id = $1 AND t.status = 'skipped' AND t.miss_reason IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task m WHERE m.makeup_of = t.id)`,
        [plan.id],
      )).map((t) => t.id),
    );
    const current = due.find((t) => t.id === asked?.id) ?? due.find((t) => t.status !== 'done' && t.status !== 'skipped') ?? due[0] ?? null;
    // The same task in earlier versions of the plan, newest first: the browser kept its steps and answers under those ids.
    const earlier = current
      ? await this.db.query<{ id: number }>(
          `WITH RECURSIVE up AS (SELECT copied_from AS id FROM task WHERE id = $1 UNION SELECT t.copied_from FROM up JOIN task t ON t.id = up.id)
           SELECT id FROM up WHERE id IS NOT NULL ORDER BY id DESC`,
          [current.id],
        )
      : [];
    return {
      hasPlan: true,
      dateLabel,
      courses,
      courseId: plan.course_id,
      courseName: plan.course_name,
      weekLabel: `Tuần ${n} · ${done}/${tasks.length} nhiệm vụ xong`,
      task: current && {
        id: String(current.id),
        earlierIds: earlier.map((e) => String(e.id)),
        title: current.title,
        minutes: current.minutes,
        status: TASK_STATUS[current.status],
        output: current.output,
        criteria: current.done_criterion,
        material: current.material ?? '',
      },
      // The whole week in order, for the list beside the session. Overdue is computed here too, never stored.
      week: tasks.map((t) => ({
        id: String(t.id),
        title: t.title,
        minutes: t.minutes,
        day: WEEKDAY_SHORT[isoWeekday(t.date)],
        date: ddmm(t.date),
        current: t.id === current?.id,
        dueToday: t.date === now,
        canMakeup: missed.has(t.id) || undefined,
        state: t.status === 'done' ? 'done' : t.status === 'skipped' ? 'skipped' : t.date < now ? 'overdue' : t.date === now ? 'today' : 'next',
      })),
      others: tasks
        .filter((t) => t.id !== current?.id && t.date < now)
        .map((t) => ({
          id: String(t.id),
          title: t.title,
          minutes: t.minutes,
          due: `${WEEKDAY_SHORT[isoWeekday(t.date)]} ${ddmm(t.date)}`,
          // Overdue is computed at read time by date, not stored in the database (LOG-02).
          status: t.status === 'done' ? 'Đã xong' : t.status === 'skipped' ? 'Bỏ qua' : 'Quá hạn',
        })),
    };
  }

  async addLog(userId: string, body: { taskId?: unknown; status?: unknown; minutes?: unknown; note?: unknown; submitted?: unknown }) {
    const sentFor = Number(body.taskId);
    const status = LOG_STATUS_IN[String(body.status)];
    const blank = body.minutes === undefined || body.minutes === null || String(body.minutes).trim() === ''; // Number('') is 0
    const minutes = Number(body.minutes ?? 0);
    if (!Number.isInteger(sentFor)) throw new BadRequestException('Nhật ký phải gắn với một nhiệm vụ.');
    if (!status) throw new BadRequestException('Trạng thái không hợp lệ.');
    if (blank && status !== 'skipped') throw new BadRequestException('Hãy nhập số phút bạn đã học.');
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 600) throw new BadRequestException('Số phút phải là số nguyên từ 0 đến 600.');
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    const submitted = body.submitted === true;
    const owned = await this.db.query<{ id: number; course_id: string }>(
      `SELECT t.id, g.course_id FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
      [sentFor, userId],
    );
    if (!owned.length) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
    // Wrong quiz answers of an earlier day must be redone before a new session can be logged (409 otherwise).
    await this.quiz.assertNoBlocking(userId, owned[0].course_id);
    // A page opened before the plan got a new version still sends the old task.
    const taskId = await this.quiz.currentTask(userId, sentFor);
    return this.db.tx(async (q) => {
      // One log at a time per student; the same log again within a minute is a double click or a retry, not a second session.
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`log:${userId}`]);
      const [same] = await q<{ id: number }>(
        `SELECT id FROM study_log WHERE task_id = $1 AND user_id = $2 AND date = $3 AND minutes = $4 AND status = $5 AND note IS NOT DISTINCT FROM $6 AND output_submitted = $7
           AND created_at > clock_timestamp() - interval '1 minute' ORDER BY id DESC LIMIT 1`,
        [taskId, userId, today(), minutes, status, note, submitted],
      );
      if (same) return { id: same.id };
      const [log] = await q<{ id: number }>(
        `INSERT INTO study_log (task_id, user_id, date, minutes, status, note, output_submitted) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [taskId, userId, today(), minutes, status, note, submitted],
      );
      // A task reported as missed and studied after all keeps no reason for being missed.
      await q(`UPDATE task SET status = $1, miss_reason = CASE WHEN $1 = 'skipped' THEN miss_reason END, miss_note = CASE WHEN $1 = 'skipped' THEN miss_note END WHERE id = $2`, [status, taskId]);
      return { id: log.id };
    });
  }

  /* ---------------- Plan ---------------- */

  /**
   * Inputs of V2, V3 (other courses), V7 and V10 for one plan: its week, the minutes of the student's other active
   * plans in that week, the documents they own for the course, and the milestone of that week in the active roadmap.
   */
  async validationContext(userId: string, plan: { id: number; goal_id: number; week_start: string }): Promise<ValidateOptions> {
    const [{ other }] = await this.db.query<{ other: number }>(
      `SELECT COALESCE(SUM(t.minutes), 0)::int AS other FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
        WHERE g.user_id = $1 AND p.status = 'active' AND p.week_start = $2 AND p.goal_id <> $3 AND t.status <> 'skipped' AND (g.status = 'active' OR t.status = 'done')`,
      [userId, plan.week_start, plan.goal_id],
    );
    const docs = await this.db.query<{ name: string }>(
      `SELECT d.name FROM document d JOIN goal g ON g.course_id = d.course_id WHERE g.id = $1 AND (d.owner_id = $2 OR d.owner_id IS NULL)`,
      [plan.goal_id, userId],
    );
    const [ms] = await this.db.query<{ target_minutes: number; topic: string | null }>(
      `SELECT m.target_minutes, m.topic FROM milestone m JOIN roadmap r ON r.id = m.roadmap_id
        WHERE r.goal_id = $1 AND r.status = 'active' AND m.week_start = $2`,
      [plan.goal_id, plan.week_start],
    );
    return { weekStart: plan.week_start, otherMinutes: other, ownedDocs: docs.map((d) => d.name), milestone: ms ? { minutes: ms.target_minutes, topic: ms.topic } : null };
  }

  /** A plan as the suggestion check needs it: its days (with rest days), budget, deadline and rule inputs. */
  async planState(userId: string, plan: { id: number; goal_id: number; week_start: string; budget_minutes: number }): Promise<PlanState> {
    const [days, week, opts, [goal]] = await Promise.all([
      this.planDays(userId, plan),
      this.schedule.week(userId, plan.week_start, { goalId: plan.goal_id }),
      this.validationContext(userId, plan),
      this.db.query<{ deadline: string | null }>('SELECT deadline FROM goal WHERE id = $1', [plan.goal_id]),
    ]);
    return { days: days.map((d, i) => ({ ...d, rest: week[i].rest })) as PlanDayInput[], budget: plan.budget_minutes, deadline: goal?.deadline ?? null, opts };
  }

  private async planDays(userId: string, plan: { id: number; goal_id: number; week_start: string }) {
    const tasks = await this.db.query<TaskRow>('SELECT * FROM task WHERE plan_id = $1 ORDER BY date, start_time', [plan.id]);
    const week = await this.schedule.week(userId, plan.week_start, { goalId: plan.goal_id });
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(plan.week_start, i);
      const wd = i + 1;
      const dayTasks = tasks.filter((t) => t.date === date);
      return {
        key: WEEKDAY_SHORT[wd].toLowerCase(),
        short: WEEKDAY_SHORT[wd],
        date: ddmm(date),
        iso: date,
        full: WEEKDAY[wd],
        busy: week[i].busy,
        free: week[i].free,
        tasks: dayTasks.map((t) => ({
          id: String(t.id),
          title: t.title,
          minutes: t.minutes,
          time: hhmm(t.start_time),
          output: t.output,
          criteria: t.done_criterion,
          material: t.material ?? '',
          missed: t.status === 'skipped' || undefined,
          done: t.status === 'done' || undefined,
        })),
        rest: week[i].rest && dayTasks.length === 0 ? true : undefined,
        restDay: week[i].rest,
      };
    });
  }

  /** The plan of this week; on a weekend with none, the plan of next week (a roadmap made then starts next Monday). */
  async currentPlan(userId: string, courseId?: string) {
    const course = courseId ? await this.resolveCourse(userId, courseId) : null;
    const find = (ws: string) =>
      this.db.query<PlanRow & { output: string; deadline: string }>(
        `SELECT p.*, g.output, g.deadline FROM plan p JOIN goal g ON g.id = p.goal_id
          WHERE g.user_id = $1 AND p.week_start = $2 AND ($3::text IS NULL OR g.course_id = $3) ORDER BY (g.status = 'active') DESC, p.version DESC`,
        [userId, ws, course],
      );
    let weekStart = this.weekStartOf(today());
    let plans = await find(weekStart);
    if (!plans.length && isoWeekday(today()) >= 6) {
      weekStart = addDays(weekStart, 7);
      plans = await find(weekStart);
    }
    if (!plans.length) throw new NotFoundException('Chưa có kế hoạch cho tuần này.');
    const latest = plans[0];
    if (course) plans = plans.filter((p) => p.goal_id === latest.goal_id);
    return {
      plan: {
        id: latest.id,
        version: latest.version,
        status: PLAN_STATUS[latest.status],
        title: `Kế hoạch tuần ${ddmm(weekStart)} – ${ddmm(addDays(weekStart, 6))}`,
        goal: `${latest.output}, hạn ${ddmm(latest.deadline)}`,
        deadline: latest.deadline,
        budget: latest.budget_minutes,
        /** Minutes the roadmap asks for this week; null without a milestone. */
        target: (await this.validationContext(userId, latest)).milestone?.minutes ?? null,
      },
      days: await this.planDays(userId, latest),
      versions: plans.map((p) => ({
        version: p.version,
        status: PLAN_STATUS[p.status],
        date: ddmm(vnDay(p.created_at)),
        note: p.note ?? '',
      })),
    };
  }

  /** One plan per later week (the confirmed one, else the newest draft), with its 7 days, for the multi-week calendar. */
  async planWeeks(userId: string, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    const rows = await this.db.query<PlanRow>(
      `SELECT p.* FROM plan p JOIN goal g ON g.id = p.goal_id
        WHERE g.user_id = $1 AND g.course_id = $2 AND p.week_start > $3 AND p.status IN ('active', 'draft')
        ORDER BY p.week_start, (g.status = 'active') DESC, p.version DESC`,
      [userId, course, this.weekStartOf(today())],
    );
    const picked = new Map<string, PlanRow>();
    for (const r of rows) {
      const cur = picked.get(r.week_start);
      if (!cur || (r.status === 'active' && cur.status !== 'active')) picked.set(r.week_start, r);
    }
    const weeks = [];
    for (const [weekStart, p] of picked) {
      weeks.push({ weekStart, planId: p.id, version: p.version, status: PLAN_STATUS[p.status], days: await this.planDays(userId, p) });
    }
    return { weeks };
  }

  async confirmPlan(userId: string, planId: number) {
    const [plan] = await this.db.query<PlanRow>(
      `SELECT p.* FROM plan p JOIN goal g ON g.id = p.goal_id WHERE p.id = $1 AND g.user_id = $2`,
      [planId, userId],
    );
    if (!plan) throw new NotFoundException('Không tìm thấy kế hoạch.');
    const applied = { version: plan.version, status: PLAN_STATUS.active };
    const notDraft = () => new ConflictException('Bản kế hoạch này đã được thay bằng bản khác nên không xác nhận được nữa. Hãy tải lại trang để xem bản mới nhất.');
    if (plan.status === 'active') return applied; // a second click
    if (plan.status !== 'draft') throw notDraft();
    const days = await this.planDays(userId, plan);
    const [goal] = await this.db.query<{ deadline: string }>('SELECT deadline FROM goal WHERE id = $1', [plan.goal_id]);
    const report = this.validator.check(days as PlanDayInput[], plan.budget_minutes, goal?.deadline, await this.validationContext(userId, plan));
    if (!report.canConfirm) {
      // Name the failing rules: some (documents, other courses' minutes) are only known here, so the screen cannot show them.
      const why = report.checks.filter((c) => c.blocking && !c.ok).map((c) => (c.detail ? `${c.label} (${c.detail})` : c.label));
      throw new BadRequestException(`Kế hoạch còn vi phạm quy tắc chặn, chưa thể xác nhận: ${why.join('; ')}.`);
    }
    await this.db.tx(async (q) => {
      const versions = await q<{ id: number; status: string }>(`SELECT id, status FROM plan WHERE goal_id = $1 AND week_start = $2 ORDER BY id FOR UPDATE`, [plan.goal_id, plan.week_start]);
      const now = versions.find((v) => v.id === plan.id)?.status;
      if (now === 'active') return;
      if (now !== 'draft') throw notDraft();
      const old = versions.find((v) => v.status === 'active');
      await q(`UPDATE plan SET status = 'superseded' WHERE goal_id = $1 AND week_start = $2 AND status = 'active'`, [plan.goal_id, plan.week_start]);
      await q(`UPDATE plan SET status = 'active' WHERE id = $1`, [plan.id]);
      if (old) await this.carryProgress(q, old.id, plan.id);
    });
    return applied;
  }

  /** What the student did on the version in use until now, also after the draft was written, continues on the confirmed one. */
  private async carryProgress(q: Tx, from: number, to: number): Promise<void> {
    // Two tasks are the same one when they were copied from the same first task, over however many versions.
    const pairs = () =>
      q<{ old_id: number; new_id: number }>(
        `WITH RECURSIVE up AS (
           SELECT id AS task, plan_id, id AS at, copied_from FROM task WHERE plan_id IN ($1, $2)
           UNION ALL SELECT up.task, up.plan_id, t.id, t.copied_from FROM up JOIN task t ON t.id = up.copied_from)
         SELECT o.task AS old_id, n.task AS new_id FROM up o JOIN up n ON n.at = o.at WHERE o.plan_id = $1 AND n.plan_id = $2 AND o.copied_from IS NULL AND n.copied_from IS NULL`,
        [from, to],
      );
    const copied = (await pairs()).map((p) => p.old_id);
    const left = await q<{ id: number }>(`SELECT t.id FROM task t WHERE t.plan_id = $1 AND NOT (t.id = ANY($2)) AND ${WORTH_KEEPING}`, [from, copied]);
    if (left.length) await this.copyTasks(q, { id: from, status: 'superseded' }, to, left.map((t) => t.id));

    const all = await pairs();
    const ids = [all.map((p) => p.old_id), all.map((p) => p.new_id)];
    const same = 'unnest($1::int[], $2::int[]) AS m(old_id, new_id)';
    await q(
      `UPDATE task n SET status = o.status, miss_reason = o.miss_reason, miss_note = o.miss_note FROM ${same} JOIN task o ON o.id = m.old_id WHERE n.id = m.new_id AND o.status <> 'planned'`,
      ids,
    );
    for (const table of PROGRESS_TABLES) await q(`UPDATE ${table} x SET task_id = m.new_id FROM ${same} WHERE x.task_id = m.old_id`, ids);
    // The topics found for a lesson still hold while the task is about the same thing.
    await q(
      `INSERT INTO task_topic (task_id, topic_id) SELECT n.id, k.topic_id FROM ${same} JOIN task o ON o.id = m.old_id JOIN task n ON n.id = m.new_id JOIN task_topic k ON k.task_id = o.id
        WHERE n.title = o.title AND n.material IS NOT DISTINCT FROM o.material ON CONFLICT DO NOTHING`,
      ids,
    );
  }

  /** Tasks of the plan in use that a newly written plan for the same week keeps. */
  async tasksToKeep(goalId: number, weekStart: string): Promise<{ planId: number; tasks: KeptTask[] } | null> {
    const [plan] = await this.db.query<{ id: number }>(`SELECT id FROM plan WHERE goal_id = $1 AND week_start = $2 AND status = 'active'`, [goalId, weekStart]);
    if (!plan) return null;
    const tasks = await this.db.query<KeptTask>(
      `SELECT t.id, t.date, t.start_time, t.minutes, t.title, t.material, t.status FROM task t WHERE t.plan_id = $1 AND ${WORTH_KEEPING} ORDER BY t.date, t.start_time, t.id`,
      [plan.id],
    );
    return tasks.length ? { planId: plan.id, tasks } : null;
  }

  /** Copies tasks (all of them, or only `ids`) into another plan with their documents and exercises. */
  async copyTasks(q: Tx, source: { id: number; status: string }, to: number, ids: number[] | null = null): Promise<void> {
    const params = [source.id, to, source.status, ids];
    // Finished and skipped tasks stay finished and skipped in the copy.
    await q(
      `INSERT INTO task (plan_id, date, start_time, minutes, title, output, done_criterion, material, status, topic_id, miss_reason, miss_note, makeup_of, copied_from)
       SELECT $2, date, start_time, minutes, title, output, done_criterion, material, status, topic_id, miss_reason, miss_note, makeup_of,
              CASE WHEN $3 = 'draft' THEN COALESCE(copied_from, id) ELSE id END FROM task WHERE plan_id = $1 AND ($4::int[] IS NULL OR id = ANY($4))`,
      params,
    );
    // A make-up inside the copy points at the copied missed task, which may have been copied earlier.
    await q(
      `UPDATE task m SET makeup_of = n.id FROM task n, task o WHERE m.plan_id = $2 AND n.plan_id = $2 AND o.id = m.makeup_of AND o.plan_id = $1
        AND n.copied_from = CASE WHEN $3 = 'draft' THEN COALESCE(o.copied_from, o.id) ELSE o.id END`,
      params.slice(0, 3),
    );
    await q(`INSERT INTO task_document (task_id, document_id) SELECT n.id, d.document_id FROM ${COPY_OF} JOIN task_document d ON d.task_id = o.id WHERE n.plan_id = $2 ON CONFLICT DO NOTHING`, params);
    // Same exercises on the new version, so what the student passed still belongs to the task.
    for (const table of ['task_exercise', 'task_code_exercise'])
      await q(`INSERT INTO ${table} (task_id, exercise_id, position) SELECT n.id, e.exercise_id, e.position FROM ${COPY_OF} JOIN ${table} e ON e.task_id = o.id WHERE n.plan_id = $2 ON CONFLICT DO NOTHING`, params);
  }

  /** Create a new draft version copied from a plan; the old draft (if any) is discarded. */
  private async cloneAsDraft(
    q: Tx,
    source: PlanRow,
    note: string,
  ): Promise<number> {
    await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan:${source.goal_id}`]); // one new version at a time
    await q(`UPDATE plan SET status = 'discarded' WHERE goal_id = $1 AND week_start = $2 AND status = 'draft'`, [source.goal_id, source.week_start]);
    const [{ max }] = await q<{ max: number }>(`SELECT MAX(version) AS max FROM plan WHERE goal_id = $1 AND week_start = $2`, [
      source.goal_id,
      source.week_start,
    ]);
    const [created] = await q<{ id: number }>(
      `INSERT INTO plan (goal_id, version, profile_version_id, parent_id, status, week_start, budget_minutes, note)
       SELECT goal_id, $2, profile_version_id, id, 'draft', week_start, budget_minutes, $3 FROM plan WHERE id = $1 RETURNING id`,
      [source.id, max + 1, note],
    );
    await this.copyTasks(q, source, created.id);
    return created.id;
  }

  async updateTask(userId: string, taskId: number, body: { title?: unknown; minutes?: unknown; date?: unknown; time?: unknown }) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const minutes = Number(body.minutes);
    const date = typeof body.date === 'string' ? body.date : '';
    const time = typeof body.time === 'string' && body.time ? body.time : null;
    if (title.length > MAX_TASK_TITLE) throw new BadRequestException(`Tên nhiệm vụ dài tối đa ${MAX_TASK_TITLE} ký tự.`);
    if (!title || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440 || !isIsoDate(date)) {
      throw new BadRequestException('Nhiệm vụ cần tên, số phút và ngày hợp lệ.');
    }
    if (time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) throw new BadRequestException('Giờ bắt đầu cần có dạng giờ:phút, ví dụ 19:30.');
    return this.db.tx(async (q) => {
      const [row] = await q<TaskRow & PlanRow & { task_id: number }>(
        `SELECT t.id AS task_id, t.title, t.date, p.* FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
          WHERE t.id = $1 AND g.user_id = $2`,
        [taskId, userId],
      );
      if (!row) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
      if (date !== row.date) {
        if (date < today()) throw new BadRequestException('Không chuyển được nhiệm vụ về một ngày đã qua.');
        if (this.weekStartOf(date) !== row.week_start) throw new BadRequestException('Nhiệm vụ phải nằm trong tuần của kế hoạch này.');
      }
      let targetTask = taskId;
      // Editing an applied plan creates a new draft and keeps the old snapshot unchanged (PLN-05).
      if (row.status !== 'draft') {
        await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan:${row.goal_id}`]);
        // The same change sent again (a double click) is already in the draft the first one made.
        const [made] = await q<{ id: number }>(
          `SELECT t.id FROM task t JOIN plan p ON p.id = t.plan_id WHERE t.copied_from = $1 AND p.status = 'draft' AND p.parent_id = $2
            AND t.title = $3 AND t.minutes = $4 AND t.date = $5 AND t.start_time IS NOT DISTINCT FROM $6::time`,
          [taskId, row.id, title, minutes, date, time],
        );
        if (made) return { taskId: String(made.id) };
        const draftId = await this.cloneAsDraft(q, row, 'Sửa nhiệm vụ giữa tuần');
        const [copy] = await q<{ id: number }>(
          `SELECT t2.id FROM task t1 JOIN task t2 ON t2.plan_id = $2 AND t2.date = t1.date AND t2.title = t1.title
            AND t2.start_time IS NOT DISTINCT FROM t1.start_time WHERE t1.id = $1 LIMIT 1`,
          [taskId, draftId],
        );
        targetTask = copy.id;
      }
      await q('UPDATE task SET focus_at = CASE WHEN title = $1 THEN focus_at END, title = $1, minutes = $2, date = $3, start_time = $4 WHERE id = $5', [title, minutes, date, time, targetTask]);
      return { taskId: String(targetTask) };
    });
  }

  /**
   * Moves the open tasks of this week that are still ahead into the student's free hours, as a new draft to confirm.
   * No LLM: the tasks stay the same, only day and time change. Finished, missed and past tasks are not touched.
   */
  async reschedule(userId: string, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    const now = today();
    const [plan] = await this.db.query<PlanRow & { deadline: string }>(
      `SELECT p.*, g.deadline FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND g.course_id = $2 AND p.week_start = $3 AND p.status IN ('active', 'draft')
        ORDER BY p.version DESC LIMIT 1`,
      [userId, course, this.weekStartOf(now)],
    );
    if (!plan) throw new NotFoundException('Chưa có kế hoạch tuần này để xếp lại.');
    const tasks = await this.db.query<TaskRow>('SELECT * FROM task WHERE plan_id = $1 ORDER BY date, start_time, id', [plan.id]);
    const open = tasks.filter((t) => t.status === 'planned' && t.date >= now);
    const days = await this.schedule.week(userId, plan.week_start, { goalId: plan.goal_id });
    // Tasks that stay where they are keep their hour.
    for (const t of tasks) {
      if (open.includes(t) || !t.start_time || t.status === 'skipped') continue;
      const start = toMin(t.start_time);
      days.find((d) => d.iso === t.date)?.busy.push({ label: t.title, start: toTime(start), end: toTime(Math.min(start + t.minutes, 24 * 60 - 1)) });
    }
    const usable = new Set(days.filter((d) => d.iso! >= now && d.iso! < plan.deadline).map((d) => d.iso!));
    const before = open.map((t) => ({ id: t.id, date: t.date, time: hhmm(t.start_time) ?? null, minutes: t.minutes }));
    const moved = placeTasks(days, usable, before, { date: now, minute: toMin(appNow().slice(11, 16)) }).filter((m) => {
      const b = before.find((x) => x.id === m.id)!;
      return b.date !== m.date || b.time !== m.time;
    });
    if (!moved.length) throw new BadRequestException('Không có nhiệm vụ nào cần hoặc có thể chuyển sang giờ rảnh khác.');
    await this.db.tx(async (q) => {
      const draft = await this.cloneAsDraft(q, plan, `Xếp lại ${moved.length} nhiệm vụ theo giờ rảnh`);
      const root = new Map(tasks.map((t) => [t.id, plan.status === 'draft' ? (t.copied_from ?? t.id) : t.id]));
      for (const m of moved) await q('UPDATE task SET date = $1, start_time = $2 WHERE plan_id = $3 AND copied_from = $4', [m.date, m.time, draft, root.get(m.id)]);
    });
    return { ...(await this.currentPlan(userId, course)), moved: moved.length };
  }

  async newDraft(userId: string) {
    const weekStart = this.weekStartOf(today());
    const [latest] = await this.db.query<PlanRow>(
      `SELECT p.* FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND p.week_start = $2 ORDER BY p.version DESC LIMIT 1`,
      [userId, weekStart],
    );
    if (!latest) throw new NotFoundException('Chưa có kế hoạch để làm gốc.');
    // Demo version: the "AI-written" draft is simulated by copying the most recent one.
    await this.db.tx((q) => this.cloneAsDraft(q, latest, 'Bản nháp mới do AI soạn sau 3 câu hỏi làm rõ'));
    return this.currentPlan(userId);
  }

  /* ---------------- Courses ---------------- */

  /**
   * Validates the course id against the logged-in user (AUTH-03): a built-in course (owner_id NULL) or one the user created.
   * No id → the default course. Throws 404 for an unknown or someone else's course.
   */
  async resolveCourse(userId: string, id?: string): Promise<string> {
    if (id !== undefined && id !== null && typeof id !== 'string') throw new BadRequestException('Môn học không hợp lệ.'); // ?course=a&course=b
    const cid = id && id.trim() ? id.trim() : COURSE;
    if (!this.db.available) return cid; // Q&A still works without a database; ai-service filters by owner + course anyway
    const rows = await this.db.query(`SELECT 1 FROM course WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2)`, [cid, userId]);
    if (!rows.length) throw new NotFoundException('Không tìm thấy môn học.');
    return cid;
  }

  /** Course name and the student's readable documents by file name (Q&A: prompt wording and links to the cited page). */
  /** The VI | EN choice of the account: the language of what the AI writes for this user. */
  async userLang(userId: string): Promise<'vi' | 'en'> {
    const [u] = await this.db.query<{ lang: string }>('SELECT lang FROM app_user WHERE id = $1', [userId]);
    return u?.lang === 'en' ? 'en' : 'vi';
  }

  async courseInfo(userId: string, course: string): Promise<{ name: string; documents: Map<string, number> }> {
    const [c] = await this.db.query<{ name: string }>('SELECT name FROM course WHERE id = $1', [course]);
    const docs = await this.db.query<{ id: number; name: string }>(
      `SELECT id, name FROM document WHERE course_id = $1 AND status = 'indexed' AND (owner_id = $2 OR owner_id IS NULL) ORDER BY owner_id NULLS FIRST, id`,
      [course, userId],
    );
    return { name: c?.name ?? '', documents: new Map(docs.map((d) => [d.name, d.id])) };
  }

  async courses(userId: string) {
    const rows = await this.db.query<{ id: string; code: string; name: string; built_in: boolean; goals: string; docs: string; shared_docs: string; enrolled: boolean }>(
      `SELECT * FROM (
         SELECT c.id, c.code, c.name, (c.owner_id IS NULL) AS built_in,
                (SELECT COUNT(*) FROM goal g WHERE g.user_id = $1 AND g.course_id = c.id)     AS goals,
                (SELECT COUNT(*) FROM document d WHERE d.owner_id = $1 AND d.course_id = c.id) AS docs,
                (SELECT COUNT(*) FROM document d WHERE d.owner_id IS NULL AND d.course_id = c.id AND d.status = 'indexed') AS shared_docs,
                EXISTS (SELECT 1 FROM course_enrollment e WHERE e.user_id = $1 AND e.course_id = c.id) AS enrolled
           FROM course c
          WHERE c.owner_id IS NULL OR c.owner_id = $1
       ) x
       -- A built-in course (csdl) is listed only for students who need it: they named it in the survey or added it by name
       -- (course_enrollment), or they have a goal or an own document in it. A student of another major never sees it.
       WHERE NOT x.built_in OR x.enrolled OR x.goals > 0 OR x.docs > 0
       ORDER BY x.built_in, x.name`,
      [userId],
    );
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      label: `${c.code} — ${c.name}`,
      builtIn: c.built_in,
      goals: Number(c.goals),
      documents: Number(c.docs) + Number(c.shared_docs),
    }));
  }

  /**
   * A student adds a course, by hand or from the courses named in their survey (SurveyView calls this for each one).
   * A name that means a built-in course (e.g. "Cơ sở dữ liệu", "CSDL") joins that course, which comes with its built-in
   * documents already indexed; any other name creates the student's own course, with no corpus: Q&A only answers from
   * documents they upload for it.
   */
  async addCourse(userId: string, body: { name?: unknown }) {
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 2 || name.length > 80) throw new BadRequestException('Tên môn học phải từ 2 đến 80 ký tự.');
    const builtIn = matchBuiltInCourse(name, await this.db.query<BuiltInCourse>('SELECT id, code, name FROM course WHERE owner_id IS NULL ORDER BY id'));
    if (builtIn) {
      await this.db.query('INSERT INTO course_enrollment (user_id, course_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, builtIn.id]);
      return { id: builtIn.id, builtIn: true, courses: await this.courses(userId) };
    }
    const id = `c${randomBytes(6).toString('hex')}`; // 13 chars: fits ai-service's 32-char course limit
    await this.db.alone(`course:${userId}`, async () => {
      const visible = await this.courses(userId);
      if (visible.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new BadRequestException('Bạn đã có môn học cùng tên.');
      if (visible.filter((c) => !c.builtIn).length >= 20) throw new BadRequestException('Mỗi tài khoản có tối đa 20 môn học.');
      const code = generateCourseCode(name, visible.map((c) => c.code));
      await this.db.query(`INSERT INTO course (id, code, name, owner_id) VALUES ($1, $2, $3, $4)`, [id, code, name, userId]);
    });
    return { id, courses: await this.courses(userId) };
  }

  /**
   * Deletes one or more courses of this student together with everything the student has in them: goals (and their roadmaps,
   * plans and tasks), weekly reports, documents (also removed from the search index), quiz and SQL exercises, review and
   * redo queues, chat threads and topics. A course the student added is removed; a built-in one (csdl) stays for others and
   * only disappears from this student's list. All courses go or none: the index is cleaned first, then one transaction.
   */
  async deleteCourses(userId: string, ids: unknown) {
    const list = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))] : [];
    if (!list.length) throw new BadRequestException('Hãy chọn ít nhất một môn học để xoá.');
    if (list.length > 20) throw new BadRequestException('Mỗi lần xoá tối đa 20 môn học.');
    const found = await this.db.query<{ id: string; owner_id: string | null }>(
      `SELECT id, owner_id FROM course WHERE id = ANY($1::text[]) AND (owner_id IS NULL OR owner_id = $2)`,
      [list, userId],
    );
    if (found.length !== list.length) throw new NotFoundException('Không tìm thấy môn học.');
    // Remove the student's chunks from the index first; if ai-service fails nothing is deleted (no orphan chunks, AUTH-04).
    const docs = await this.db.query<{ name: string; course_id: string }>(
      `SELECT name, course_id FROM document WHERE owner_id = $1 AND course_id = ANY($2::text[]) AND (status = 'indexed' OR error = $3)`,
      [userId, list, CUT_OFF],
    );
    await this.unindex(userId, docs, 'Chưa xoá được môn học vì dịch vụ AI không phản hồi để gỡ tài liệu khỏi chỉ mục. Hãy thử lại.');
    await this.db.tx(async (q) => {
      const u = [userId, list];
      // Reports first: they point at plans without cascade (their suggestions go with them).
      await q(`DELETE FROM report WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM goal WHERE user_id = $1 AND course_id = ANY($2::text[])`, u); // roadmaps, plans, tasks, logs
      await q(`DELETE FROM retest_item WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM review_card WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM exercise_review WHERE user_id = $1 AND exercise_id IN (SELECT id FROM exercise WHERE course_id = ANY($2::text[]))`, u);
      await q(`DELETE FROM quiz_item WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM exercise WHERE owner_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM interaction WHERE thread_id IN (SELECT id FROM chat_thread WHERE user_id = $1 AND course_id = ANY($2::text[]))`, u);
      await q(`DELETE FROM chat_thread WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM topic WHERE owner_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM document WHERE owner_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM course_enrollment WHERE user_id = $1 AND course_id = ANY($2::text[])`, u);
      await q(`DELETE FROM course WHERE owner_id = $1 AND id = ANY($2::text[])`, u);
    });
    return { deleted: list.length, courses: await this.courses(userId) };
  }

  /* ---------------- Goals & documents ---------------- */

  async goals(userId: string, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    const rows = await this.db.query<{ id: number; output: string; deadline: string; priority: string; status: string; plans: string }>(
      `SELECT g.id, g.output, g.deadline, g.priority, g.status,
              (SELECT COUNT(*) FROM plan p WHERE p.goal_id = g.id) + (SELECT COUNT(*) FROM roadmap r WHERE r.goal_id = g.id) AS plans
         FROM goal g WHERE g.user_id = $1 AND g.course_id = $2 ORDER BY (g.status = 'active') DESC, g.deadline DESC`,
      [userId, course],
    );
    // `plans`: how many plans and roadmaps hang on this goal (they are deleted with it, so the screen warns first).
    return rows.map((g) => ({
      id: String(g.id),
      output: g.output,
      deadline: ddmmyyyy(g.deadline),
      deadlineIso: String(g.deadline).slice(0, 10),
      priority: PRIORITY[g.priority],
      status: g.status !== 'active' ? 'Đã kết thúc' : String(g.deadline).slice(0, 10) < today() ? 'Đã quá hạn' : 'Đang theo đuổi',
      plans: Number(g.plans),
    }));
  }

  /** The goal the student wrote in the survey, for a course that has no goal yet (and not already used for another course). */
  async goalSuggestion(userId: string, courseId?: string): Promise<{ output: string | null; deadline: string | null }> {
    const course = await this.resolveCourse(userId, courseId);
    const [has] = await this.db.query('SELECT 1 FROM goal WHERE user_id = $1 AND course_id = $2', [userId, course]);
    if (has) return { output: null, deadline: null };
    const text = (await this.profileContext(userId))?.values.semester_goal?.trim();
    if (!text) return { output: null, deadline: null };
    const [used] = await this.db.query('SELECT 1 FROM goal WHERE user_id = $1 AND lower(output) = lower($2)', [userId, text]);
    // The deadline is only taken when the student wrote a date in the goal itself (e.g. "thi ngày 20/12"); otherwise they pick it.
    // Only a date the goal form accepts: a past day rolls to next year, which is far beyond the 20-week limit.
    let deadline = used ? null : parseDeadline(text, today());
    if (deadline) {
      try {
        this.goalHorizon(deadline);
      } catch {
        deadline = null;
      }
    }
    return { output: used ? null : text, deadline };
  }

  async updateGoal(userId: string, id: number, body: { output?: unknown; deadline?: unknown; priority?: unknown }) {
    const output = typeof body.output === 'string' ? body.output.trim() : '';
    const deadline = typeof body.deadline === 'string' ? body.deadline : '';
    const priority = PRIORITY_IN[String(body.priority)];
    if (!output) throw new BadRequestException('Hãy nhập đầu ra mong muốn.');
    if (output.length > 300) throw new BadRequestException('Mục tiêu tối đa 300 ký tự.');
    if (!isIsoDate(deadline)) throw new BadRequestException('Mục tiêu cần có hạn chót.');
    if (!priority) throw new BadRequestException('Mức ưu tiên không hợp lệ.');
    const horizon = this.goalHorizon(deadline);
    // A new deadline takes an ended goal up again, unless another one has its place (one goal per course).
    const [g] = await this.db.alone(`goal:${userId}`, async () => {
      const [other] = await this.db.query(
        `SELECT 1 FROM goal g JOIN goal o ON o.user_id = g.user_id AND o.course_id = g.course_id AND o.id <> g.id AND o.status = 'active' WHERE g.id = $1 AND g.user_id = $2 AND g.status <> 'active'`,
        [id, userId],
      );
      if (other) throw new BadRequestException('Môn này đã có mục tiêu mới nên không mở lại được mục tiêu cũ.');
      return this.db.query<{ course_id: string }>(
        `UPDATE goal SET output = $3, deadline = $4, priority = $5, horizon = $6, status = 'active' WHERE id = $1 AND user_id = $2 RETURNING course_id`,
        [id, userId, output, deadline, priority, horizon],
      );
    });
    if (!g) throw new NotFoundException('Không tìm thấy mục tiêu.');
    return this.goals(userId, g.course_id);
  }

  /** Deleting a goal also deletes its plans, tasks, logs and roadmap (foreign keys cascade); the screen asks before calling this. */
  async deleteGoal(userId: string, id: number) {
    const [g] = await this.db.query<{ course_id: string }>('DELETE FROM goal WHERE id = $1 AND user_id = $2 RETURNING course_id', [id, userId]);
    if (!g) throw new NotFoundException('Không tìm thấy mục tiêu.');
    return this.goals(userId, g.course_id);
  }

  /** CRS-01: a deadline 1–4 weeks ahead is a short goal, 5–20 weeks a semester goal; past or > 20 weeks is refused. */
  private goalHorizon(deadline: string): 'short' | 'semester' {
    const now = today();
    if (deadline <= now) throw new BadRequestException('Hạn chót phải sau hôm nay.');
    const weeks = Math.ceil(daysBetween(now, deadline) / 7);
    if (weeks > 20) throw new BadRequestException(`Hạn chót cách ${weeks} tuần; tối đa 20 tuần (1–4 tuần là ngắn hạn, 5–20 tuần là học kỳ).`);
    return weeks <= 4 ? 'short' : 'semester';
  }

  async addGoal(userId: string, body: { output?: unknown; deadline?: unknown; priority?: unknown }, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    const output = typeof body.output === 'string' ? body.output.trim() : '';
    const deadline = typeof body.deadline === 'string' ? body.deadline : '';
    const priority = PRIORITY_IN[String(body.priority)];
    if (!output) throw new BadRequestException('Hãy nhập đầu ra mong muốn.');
    if (output.length > 300) throw new BadRequestException('Mục tiêu tối đa 300 ký tự.');
    if (!isIsoDate(deadline)) throw new BadRequestException('Mục tiêu cần có hạn chót.');
    if (!priority) throw new BadRequestException('Mức ưu tiên không hợp lệ.');
    const horizon = this.goalHorizon(deadline);
    // One goal per course: the roadmap and the weekly plan follow a single goal, so a second one would never get a plan.
    await this.db.alone(`goal:${userId}`, async () => {
      const [open] = await this.db.query(`SELECT 1 FROM goal WHERE user_id = $1 AND course_id = $2 AND status = 'active' AND deadline >= $3`, [userId, course, today()]);
      if (open) throw new BadRequestException('Môn này đã có một mục tiêu đang theo đuổi. Hãy thêm môn khác, hoặc dùng mục tiêu hiện có.');
      // A goal past its deadline gives its place to the new one; its plans, logs and reports stay.
      await this.db.query(`UPDATE goal SET status = 'ended' WHERE user_id = $1 AND course_id = $2 AND status = 'active'`, [userId, course]);
      await this.db.query(`INSERT INTO goal (user_id, course_id, output, deadline, priority, horizon) VALUES ($1, $2, $3, $4, $5, $6)`, [
        userId,
        course,
        output,
        deadline,
        priority,
        horizon,
      ]);
    });
    return this.goals(userId, course);
  }

  /** An upload still "processing" after its time limit was cut off (the backend stopped), so nobody will finish it. */
  private async closeCutOff(userId: string): Promise<void> {
    await this.db.query(`UPDATE document SET status = 'failed', error = $2 WHERE owner_id = $1 AND status = 'processing' AND created_at < now() - interval '6 minutes'`, [userId, CUT_OFF]);
  }

  async documents(userId: string, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    await this.closeCutOff(userId);
    // Built-in documents of the course (owner_id NULL, shared by every account) first, then the student's own uploads.
    const rows = await this.db.query<{ id: number; name: string; kind: string; pages: number | null; status: string; error: string | null; ocrPages: number | null; shared: boolean }>(
      `SELECT id, name, kind, pages, status, error, ocr_pages AS "ocrPages", (owner_id IS NULL) AS shared FROM document
        WHERE (owner_id = $1 OR owner_id IS NULL) AND course_id = $2 ORDER BY (owner_id IS NULL) DESC, id`,
      [userId, course],
    );
    for (const d of rows) if (!d.shared && !d.pages && d.status === 'indexed' && /\.pdf$/i.test(d.name)) void this.documentPages(userId, d.id).catch(() => undefined); // uploaded before the count was saved: shown from the next load
    return rows.map((d) => ({
      id: String(d.id),
      name: d.name,
      kind: KIND[d.kind],
      pages: d.pages ? `${d.pages} trang` : undefined,
      status: DOC_STATUS[d.status],
      error: d.error ?? undefined,
      ocrPages: d.ocrPages ?? undefined,
      shared: d.shared || undefined,
    }));
  }

  /** The student's own document or a built-in one of the course (owner comes from the session, so another student's id is a 404). */
  private async ownDocument(userId: string, id: number): Promise<{ name: string; course_id: string }> {
    const [d] = await this.db.query<{ name: string; course_id: string }>('SELECT name, course_id FROM document WHERE id = $1 AND (owner_id = $2 OR owner_id IS NULL)', [id, userId]);
    if (!d) throw new NotFoundException('Không tìm thấy tài liệu.');
    return d;
  }

  private async pages(userId: string, id: number, path: 'info' | 'page', extra: Record<string, string> = {}): Promise<Response> {
    const d = await this.ownDocument(userId, id);
    const q = new URLSearchParams({ owner: userId, course: d.course_id, doc: d.name, ...extra });
    let res: Response;
    try {
      res = await aiFetch(`/doc/${path}?${q}`, { timeoutMs: 20_000 });
    } catch {
      throw new ServiceUnavailableException('Chưa kết nối được dịch vụ AI để hiển thị slide.');
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { detail?: { message?: string } };
      throw new NotFoundException(body.detail?.message ?? 'Chưa có slide cho tài liệu này.');
    }
    return res;
  }

  /** Number of pages when the original PDF is available (404 otherwise, so the screen can fall back to the task summary). */
  async documentPages(userId: string, id: number) {
    const res = await this.pages(userId, id, 'info');
    const { pages } = (await res.json()) as { pages: number };
    if (pages > 0) await this.db.query('UPDATE document SET pages = $3 WHERE id = $1 AND owner_id = $2 AND pages IS NULL', [id, userId, pages]);
    return { pages };
  }

  async documentPage(userId: string, id: number, page: number, width: number): Promise<Buffer> {
    const res = await this.pages(userId, id, 'page', { page: String(page), width: String(Math.min(1600, Math.max(320, width))) });
    return Buffer.from(await res.arrayBuffer());
  }

  /** Only the student's own uploads: the shared course documents are not theirs to change. */
  private async scannedDocument(userId: string, id: number): Promise<{ name: string; course_id: string; kind: string }> {
    const [d] = await this.db.query<{ name: string; course_id: string; kind: string }>(
      `SELECT name, course_id, kind FROM document WHERE id = $1 AND owner_id = $2 AND status = 'indexed'`,
      [id, userId],
    );
    if (!d) throw new NotFoundException('Không tìm thấy tài liệu.');
    return d;
  }

  async documentText(userId: string, id: number) {
    const d = await this.scannedDocument(userId, id);
    const q = new URLSearchParams({ owner: userId, course: d.course_id, doc: d.name });
    const res = await aiFetch(`/doc/text?${q}`, { timeoutMs: 30_000 }).catch(() => null);
    if (!res) throw new ServiceUnavailableException('Chưa kết nối được dịch vụ AI.');
    if (!res.ok) throw new NotFoundException('Chưa có bản gốc PDF của tài liệu này.');
    // `content`, not `text`: the student's document is shown as it is, never translated with the VI | EN switch.
    return (await res.json()) as { pages: Array<{ page: number; content: string }> };
  }

  async saveDocumentText(userId: string, id: number, page: number, body: { content?: unknown }) {
    if (typeof body?.content !== 'string' || body.content.length > 8000) throw new BadRequestException('Nội dung trang tối đa 8000 ký tự.');
    const d = await this.scannedDocument(userId, id);
    const req = { owner: userId, course: d.course_id, doc: d.name, kind: d.kind === 'own_work' ? 'own_work' : 'course', page, content: body.content };
    const r = await this.callAi('PUT', '/doc/text', req).catch(() => null);
    if (!r) throw new ServiceUnavailableException('Chưa kết nối được dịch vụ AI.');
    if (!r.ok) throw new BadRequestException(r.data?.detail?.message ?? 'Chưa lưu được nội dung trang.');
    return { page, content: body.content };
  }

  /** Call ai-service; errors are returned as {code, message} (FastAPI wraps them in `detail`). */
  private async callAi(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, timeoutMs = 120000): Promise<{ ok: boolean; status: number; data: any }> {
    const res = await aiFetch(path, { method, body, timeoutMs });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  }

  async addDocument(userId: string, body: { name?: unknown; kind?: unknown; size?: unknown; contentB64?: unknown }, courseId?: string) {
    const course = await this.resolveCourse(userId, courseId);
    // Keep only the file name, drop any accompanying directories.
    const name = typeof body.name === 'string' ? body.name.trim().replace(/^.*[\\/]/, '') : '';
    const kind = KIND_IN[String(body.kind)];
    const content = typeof body.contentB64 === 'string' ? body.contentB64 : '';
    const size = Number(body.size) || Math.floor((content.length * 3) / 4);
    if (!name || !/\.(pdf|docx|txt)$/i.test(name)) throw new BadRequestException('Chỉ nhận PDF có chữ, DOCX hoặc TXT.');
    if (!kind) throw new BadRequestException('Loại tài liệu không hợp lệ.');
    const fail = async (message: string) => {
      await this.db.query(`INSERT INTO document (owner_id, course_id, name, kind, status, error) VALUES ($1, $2, $3, $4, 'failed', $5)`, [userId, course, name, kind, message]);
      return this.documents(userId, course);
    };
    if (size > 20 * 1024 * 1024) return fail('File vượt quá 20 MB.');
    if (!content) throw new BadRequestException('Thiếu nội dung file.');
    const doc = await this.db.alone(`document:${userId}`, async () => {
      await this.closeCutOff(userId);
      const dup = await this.db.query<{ shared: boolean }>(
        `SELECT (owner_id IS NULL) AS shared FROM document WHERE (owner_id = $1 OR owner_id IS NULL) AND course_id = $2 AND name = $3 AND status <> 'failed'`,
        [userId, course, name],
      );
      if (dup.some((d) => d.shared)) throw new BadRequestException('Tài liệu này đã có sẵn trong môn học, không cần tải lên.');
      if (dup.length) throw new BadRequestException('Đã có tài liệu cùng tên. Hãy xoá bản cũ trước khi tải lại.');
      const [{ n }] = await this.db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM document WHERE owner_id = $1 AND status <> 'failed'`, [userId]);
      if (n >= MAX_DOCUMENTS) throw new BadRequestException(`Mỗi tài khoản lưu tối đa ${MAX_DOCUMENTS} tài liệu. Hãy xoá bớt tài liệu cũ trước khi tải thêm.`);
      const [created] = await this.db.query<{ id: number }>(
        `INSERT INTO document (owner_id, course_id, name, kind, status) VALUES ($1, $2, $3, $4, 'processing') RETURNING id`,
        [userId, course, name, kind],
      );
      return created;
    });
    // owner comes from the login session; ai-service only accepts it from NestJS. "Reference material" goes into the trusted source group (course).
    let status = 'failed';
    let error: string | null = null;
    let ocrPages: number | null = null;
    let pages: number | null = null;
    try {
      // Scanned pages are read one by one by the model, so a long scanned file takes minutes.
      const r = await this.callAi('POST', '/ingest', { owner: userId, course, filename: name, content_b64: content, kind: kind === 'own_work' ? 'own_work' : 'course' }, 290000);
      if (r.ok && Number(r.data?.chunks) > 0) {
        status = 'indexed';
        ocrPages = Number(r.data?.ocrPages) || null;
        pages = Number(r.data?.pages) || null;
      } else if (r.ok) {
        error = 'Dịch vụ AI trả lời không hợp lệ nên chưa lập chỉ mục được. Hãy thử lại sau.';
        this.logger.warn('/ingest: HTTP 200 nhưng không có số đoạn đã lập chỉ mục');
      }
      else error = r.data?.detail?.message ?? `Dịch vụ AI từ chối tài liệu (HTTP ${r.status}).`;
    } catch (e) {
      error = 'Dịch vụ AI chưa phản hồi nên chưa lập chỉ mục được. Hãy thử lại sau.';
      this.logger.warn(`/ingest lỗi: ${(e as Error).message}`);
    }
    await this.db.query(`UPDATE document SET status = $1, error = $2, ocr_pages = $3, pages = $4 WHERE id = $5`, [status, error, ocrPages, pages, doc.id]);
    return this.documents(userId, course);
  }

  /** Removes documents (chunks and stored PDF) from ai-service; throws 503 with `message` if it does not answer. */
  async unindex(userId: string, docs: { name: string; course_id: string }[], message: string): Promise<void> {
    for (const d of docs) {
      try {
        const r = await this.callAi('DELETE', `/ingest?owner=${encodeURIComponent(userId)}&course=${encodeURIComponent(d.course_id)}&doc=${encodeURIComponent(d.name)}`, undefined, 60000);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
      } catch (e) {
        this.logger.warn(`Không gỡ được tài liệu khỏi chỉ mục: ${(e as Error).message}`);
        throw new ServiceUnavailableException(message);
      }
    }
  }

  async deleteDocument(userId: string, id: number) {
    // `indexed`: an upload that was cut off may have reached the index too, unless a later upload of the same file owns what is there.
    const [doc] = await this.db.query<{ name: string; indexed: boolean; course_id: string }>(
      `SELECT d.name, d.course_id, (d.status = 'indexed' OR (d.error = $3 AND NOT EXISTS (
                SELECT 1 FROM document o WHERE o.owner_id = d.owner_id AND o.course_id = d.course_id AND o.name = d.name AND o.status <> 'failed'))) AS indexed
         FROM document d WHERE d.id = $1 AND d.owner_id = $2`,
      [id, userId, CUT_OFF],
    );
    if (!doc) throw new NotFoundException('Không tìm thấy tài liệu.');
    // Remove the chunks from the index first; if ai-service fails, keep the record so no "orphan" chunks remain that could still be retrieved (AUTH-04).
    if (doc.indexed) await this.unindex(userId, [doc], 'Chưa gỡ được tài liệu khỏi chỉ mục vì dịch vụ AI không phản hồi. Hãy thử lại.');
    await this.db.query(`DELETE FROM document WHERE id = $1 AND owner_id = $2`, [id, userId]);
    return this.documents(userId, doc.course_id);
  }

  /* ---------------- Weekly report ---------------- */

  /** Weeks offered in the weekly report, newest first: the current week plus up to 8 earlier weeks that end on/after signup. */
  async reportWeeks(userId: string) {
    const current = this.weekStartOf(today());
    const [u] = await this.db.query<{ since: string | null }>(
      `SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS since FROM app_user WHERE id = $1`,
      [userId],
    );
    const since = u?.since ?? null;
    const earlier = Array.from({ length: 8 }, (_, k) => addDays(current, -7 * (k + 1))).filter((s) => !since || addDays(s, 6) >= since);
    return [current, ...earlier].map((s, k) => ({ start: s, label: `${ddmm(s)} – ${ddmm(addDays(s, 6))}`, current: k === 0 }));
  }

  async decideSuggestion(userId: string, id: number, decision: unknown) {
    if (decision !== 'accepted' && decision !== 'rejected') throw new BadRequestException('Quyết định không hợp lệ.');
    return this.db.tx(async (q) => {
      const [s] = await q<{ id: number; status: string; course_id: string; base_version_id: number | null; diff: { change?: PlanChange } }>(
        `SELECT s.id, s.status, r.course_id, s.base_version_id, s.diff FROM suggestion s JOIN report r ON r.id = s.report_id WHERE s.id = $1 AND r.user_id = $2 FOR UPDATE OF s`,
        [id, userId],
      );
      if (!s) throw new NotFoundException('Không tìm thấy gợi ý.');
      if (s.status !== 'pending') throw new BadRequestException('Gợi ý này đã được xử lý.');
      if (decision === 'rejected') {
        // Skip suggestions that do not change the plan (RPT-03).
        await q(`UPDATE suggestion SET status = 'rejected' WHERE id = $1`, [id]);
        return { status: 'rejected' };
      }
      // Before the plan is locked below: an edit of the same plan takes its locks in this order too.
      await q(`SELECT pg_advisory_xact_lock(hashtext('plan:' || id)) FROM goal WHERE user_id = $1 AND course_id = $2 ORDER BY id`, [userId, s.course_id]);
      // The plan of the report's own course: a student with several courses has one active plan in each.
      const [active] = await q<PlanRow>(
        `SELECT p.* FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND g.course_id = $3 AND p.status = 'active' AND p.week_start <= $2 ORDER BY p.week_start DESC, (g.status = 'active') DESC LIMIT 1 FOR UPDATE OF p`,
        [userId, this.weekStartOf(today()), s.course_id],
      );
      // RPT-03: a suggestion written against an older plan expires instead of being applied to a plan it never saw.
      if (s.base_version_id !== null && active?.id !== s.base_version_id) {
        await q(`UPDATE suggestion SET status = 'expired' WHERE id = $1`, [id]);
        return { status: 'expired' };
      }
      let change = s.diff?.change;
      let base = active;
      if (active && change) {
        // A draft already waiting (an earlier accepted suggestion, the student's own edits) is built on, never thrown away.
        const [draft] = await q<PlanRow>(`SELECT * FROM plan WHERE goal_id = $1 AND week_start = $2 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [active.goal_id, active.week_start]);
        let target = change.taskId;
        if (draft) {
          base = draft;
          if (target !== null) {
            const [copy] = await q<{ id: number }>('SELECT id FROM task WHERE plan_id = $1 AND copied_from = $2', [draft.id, target]);
            if (!copy) throw new BadRequestException('Tuần này đang có một bản nháp soạn mới, không còn nhiệm vụ mà gợi ý nhắc tới. Hãy xác nhận bản nháp đó rồi tạo lại báo cáo.');
            target = copy.id;
          }
        }
        // Checked again: days pass, busy hours change, and other suggestions may have used up the budget.
        const fit = fitChange(this.validator, await this.planState(userId, base), { ...change, taskId: target }, today());
        if (!fit) throw new BadRequestException('Gợi ý này không còn phù hợp: ngày đã qua, trùng ngày bận hoặc ngày nghỉ, hoặc làm vượt quỹ giờ tuần. Bạn có thể bỏ qua gợi ý hoặc tạo lại báo cáo.');
        change = { ...fit.change, taskId: change.taskId };
      }
      const newPlanId = active ? await this.cloneAsDraft(q, base, `Từ gợi ý #${id} trong báo cáo tuần`) : null;
      if (newPlanId && change) {
        if (change.taskId === null) {
          await q(
            `INSERT INTO task (plan_id, date, minutes, title, output, done_criterion) VALUES ($1, $2, $3, $4, $5, $6)`,
            [newPlanId, change.date, change.minutes, change.title, 'Ôn lại theo gợi ý báo cáo tuần', 'Làm lại đúng các câu đã sai'],
          );
        } else {
          // cloneAsDraft records which task each copy comes from.
          await q(
            `UPDATE task SET title = COALESCE($3, title), minutes = COALESCE($4, minutes), date = COALESCE($5::date, date), start_time = CASE WHEN $6::boolean THEN NULL ELSE start_time END WHERE plan_id = $1 AND copied_from = $2`,
            [newPlanId, change.taskId, change.title ?? null, change.minutes ?? null, change.date ?? null, change.time === null],
          );
        }
      }
      await q(`UPDATE suggestion SET status = 'accepted', new_plan_id = $2 WHERE id = $1`, [id, newPlanId]);
      const [v] = newPlanId ? await q<{ version: number }>(`SELECT version FROM plan WHERE id = $1`, [newPlanId]) : [];
      return { status: 'accepted', newPlanVersion: v?.version ?? null };
    });
  }

  /* ---------------- Profile ---------------- */

  async profile(userId: string) {
    const [p] = await this.db.query<{ version: number; data: Record<string, string | null>; origins: Record<string, string>; source_text: string | null; confirmed_at: Date | null }>(
      `SELECT version, data, origins, source_text, confirmed_at FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1`,
      [userId],
    );
    if (!p) return null;
    const history = await this.db.query<{ version: number; confirmed_at: string | null }>('SELECT version, confirmed_at FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 10', [userId]);
    const data: Record<string, string | null> = {};
    const origins: Record<string, string> = {};
    for (const [k, v] of Object.entries(p.data)) {
      const key = LEGACY_KEYS[k] ?? k;
      if (data[key]) continue; // a current key wins over a legacy one
      data[key] = v;
      if (p.origins[k]) origins[key] = p.origins[k];
    }
    return {
      version: p.version,
      confirmedAt: p.confirmed_at ? ddmmyyyy(vnDay(p.confirmed_at)) : null,
      sourceText: p.source_text ?? '',
      history: history.map((h) => ({ version: h.version, date: h.confirmed_at ? ddmmyyyy(vnDay(h.confirmed_at)) : '' })),
      fields: PROFILE_FIELDS.map((f) => ({
        key: f.key,
        label: f.label,
        value: data[f.key] ?? null,
        source: data[f.key] ? ORIGIN[origins[f.key]] : undefined,
        question: data[f.key] ? undefined : f.question,
      })),
    };
  }

  async saveProfile(userId: string, body: { sourceText?: unknown; fields?: unknown }) {
    if (!Array.isArray(body.fields)) throw new BadRequestException('Thiếu danh sách trường hồ sơ.');
    const data: Record<string, string | null> = {};
    const origins: Record<string, string> = {};
    for (const f of body.fields as ({ key: string; value: string | null; source?: string } | null)[]) {
      if (!f || typeof f !== 'object') throw new BadRequestException('Danh sách trường hồ sơ không hợp lệ.');
      if (!PROFILE_FIELDS.some((x) => x.key === f.key)) continue;
      data[f.key] = f.value && String(f.value).trim() ? canonicalValue(f.key, String(f.value)).slice(0, 300) : null;
      if (data[f.key]) origins[f.key] = ORIGIN_IN[f.source ?? ''] === 'typed' ? 'typed' : 'confirmed';
    }
    // ONB-02: a value of the wrong type or out of range is refused, not guessed ("4 tiếng" used to be read as 4 minutes). Warnings do not block.
    const errors = profileIssues(data).filter((i) => i.level === 'error');
    if (errors.length) throw new BadRequestException(errors.map((i) => `${PROFILE_FIELDS.find((f) => f.key === i.key)?.label ?? i.key}: ${i.message}`).join(' '));
    for (const k of NUMERIC_FIELDS) if (data[k]) data[k] = String(fieldNumber(k, data[k]!));
    // Editing single fields sends no narrative: keep the one from the survey.
    const sourceText = typeof body.sourceText === 'string' ? body.sourceText.slice(0, 2000) : null;
    // Saved only when the user confirms; each confirmation is a new version (PRO-04).
    // The fixed busy hours are copied into busy_slot in the same transaction: the weekly plan and its validator read that table.
    const slots = parseBusySlots(data.busy_slots);
    await this.db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile:${userId}`]); // the version number follows the last one saved
      const [same] = await q(
        `SELECT 1 FROM (SELECT data, origins, confirmed_at FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1) p
          WHERE p.data = $2::jsonb AND p.origins = $3::jsonb AND p.confirmed_at > clock_timestamp() - interval '1 minute'`,
        [userId, JSON.stringify(data), JSON.stringify(origins)],
      );
      if (same) return; // a double click
      await q(
        `INSERT INTO profile_version (user_id, version, data, origins, source_text, confirmed_at)
         SELECT $1, COALESCE(MAX(version), 0) + 1, $2, $3, COALESCE($4, (SELECT source_text FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1)), now()
           FROM profile_version WHERE user_id = $1`,
        [userId, JSON.stringify(data), JSON.stringify(origins), sourceText],
      );
      await q('DELETE FROM busy_slot WHERE user_id = $1', [userId]);
      for (const s of slots) {
        await q(`INSERT INTO busy_slot (user_id, weekday, label, all_day, start_at, end_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
          userId,
          s.weekday,
          s.label.slice(0, 80),
          s.allDay,
          s.start,
          s.end,
        ]);
      }
    });
    return this.profile(userId);
  }

  /** Latest profile as {id of the version row, key → value}; null when the student has not confirmed a profile yet. */
  async profileContext(userId: string): Promise<{ id: number; values: Record<string, string | null> } | null> {
    const [p] = await this.db.query<{ id: number; data: Record<string, string | null> }>(
      `SELECT id, data FROM profile_version WHERE user_id = $1 ORDER BY version DESC LIMIT 1`,
      [userId],
    );
    if (!p) return null;
    const values: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(p.data)) {
      const key = LEGACY_KEYS[k] ?? k;
      if (!values[key]) values[key] = v;
    }
    return { id: p.id, values };
  }

  /** Where the student is in the 4 "Get started" steps, computed from the database (not from the browser). */
  async setup(userId: string) {
    const [r] = await this.db.query<{ survey: boolean; course: boolean; roadmap: boolean; plan: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM profile_version WHERE user_id = $1) AS survey,
              EXISTS (SELECT 1 FROM goal g WHERE g.user_id = $1
                        AND EXISTS (SELECT 1 FROM document d WHERE (d.owner_id = $1 OR d.owner_id IS NULL) AND d.course_id = g.course_id AND d.status = 'indexed')) AS course,
              EXISTS (SELECT 1 FROM roadmap r JOIN goal g ON g.id = r.goal_id WHERE g.user_id = $1 AND r.status = 'active') AS roadmap,
              EXISTS (SELECT 1 FROM plan p JOIN goal g ON g.id = p.goal_id WHERE g.user_id = $1 AND p.status = 'active') AS plan`,
      [userId],
    );
    return r;
  }

  /** Course of a task that belongs to this user (null otherwise); lets Q&A from the Today page search the right course. */
  async courseOfTask(userId: string, taskId: number): Promise<string | null> {
    const [r] = await this.db.query<{ course_id: string }>(
      `SELECT g.course_id FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
      [taskId, userId],
    );
    return r?.course_id ?? null;
  }

  /* ---------------- Q&A ---------------- */

  async saveInteraction(userId: string, taskId: string | null, question: string, answer: string, cited: string[], config: object, latencyMs: number) {
    if (!this.db.available) return;
    let tid = taskId && /^\d+$/.test(taskId) ? Number(taskId) : null;
    if (tid !== null) {
      // Do not let a Q&A turn attach to someone else's task (AUTH-03).
      const owned = await this.db.query(
        `SELECT 1 FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
        [tid, userId],
      );
      if (!owned.length) tid = null;
    }
    await this.db.query(
      `INSERT INTO interaction (user_id, task_id, question, answer, cited_chunk_ids, config, latency_ms) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, tid, question, answer, cited, JSON.stringify(config), latencyMs],
    );
  }

  /** One row per Claude call made for a user (llm_call_log); skipped when the LLM was not called. */
  async saveLlmCall(userId: string, purpose: string, model: string | null, tokensIn: number, tokensOut: number, costUsd: number, cacheHit: boolean) {
    if (!this.db.available) return;
    await this.db.query(
      `INSERT INTO llm_call_log (user_id, purpose, model, tokens_in, tokens_out, cost_usd, cache_hit, app_day) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [userId, purpose, model, tokensIn, tokensOut, costUsd, cacheHit, today()],
    );
  }
}
