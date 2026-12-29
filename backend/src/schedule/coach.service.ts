import { Injectable } from '@nestjs/common';
import { addDays, appNow, daysBetween, ddmm, today, weekStartOf } from '../common/dates';
import { DataService } from '../data/data.service';
import { DbService } from '../db/db.service';
import { InsightsService, skillStats } from '../insights/insights.service';
import { DUE_EXERCISES, MAX_SQL_REVIEWS } from '../quiz/review';
import { ScheduleService } from './schedule.service';
import { freeRanges, subtract, toMin, totalMinutes } from './slots';

export type CoachItem = {
  kind: 'setup' | 'review' | 'sql' | 'task' | 'overdue' | 'topic';
  title: string;
  /** Why this is suggested, always from the student's own data. */
  reason: string;
  minutes: number;
  time?: string | null;
  courseId: string | null;
  topicId?: number;
  taskId?: string;
  /** Still fits in the study time left today, counting from the top of the list. */
  fits: boolean;
};

const TOPIC_MINUTES = 10;
const SQL_MINUTES = 5; // one exercise

/**
 * "What should I do now", across every course. Fixed rules, no LLM: reviews due → today's tasks → overdue tasks → weak
 * topics (courses with a closer deadline first). Items are then fitted into the free time left today.
 */
@Injectable()
export class CoachService {
  constructor(
    private readonly db: DbService,
    private readonly data: DataService,
    private readonly insights: InsightsService,
    private readonly schedule: ScheduleService,
  ) {}

  async today(userId: string) {
    const day = today();
    const weekStart = weekStartOf(day);
    const [courses, slots, week, budget, due, tasks, goals, minutes, skills, [sql]] = await Promise.all([
      this.data.courses(userId),
      this.schedule.freeSlots(userId),
      this.schedule.week(userId, weekStart),
      this.schedule.budget(userId, weekStart),
      this.db.query<{ course_id: string; n: string }>(
        `SELECT c.course_id, COUNT(*) AS n FROM review_card c JOIN quiz_item i ON i.id = c.item_id
          WHERE c.user_id = $1 AND NOT c.done AND c.due_on <= $2 AND i.status = 'active' GROUP BY 1`,
        [userId, day],
      ),
      this.db.query<{ id: number; date: string; time: string | null; title: string; minutes: number; status: string; course_id: string; makeup: boolean }>(
        `SELECT t.id, t.date, to_char(t.start_time, 'HH24:MI') AS time, t.title, t.minutes, t.status, g.course_id,
                EXISTS (SELECT 1 FROM task m WHERE m.makeup_of = t.id) AS makeup
           FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
          WHERE g.user_id = $1 AND p.status = 'active' AND t.date BETWEEN $2 AND $3 ORDER BY t.date, t.start_time NULLS LAST, t.id`,
        [userId, addDays(day, -7), day],
      ),
      this.db.query<{ course_id: string; deadline: string }>(
        `SELECT DISTINCT ON (course_id) course_id, deadline FROM goal WHERE user_id = $1 AND status = 'active' AND deadline >= $2 ORDER BY course_id, deadline, id`,
        [userId, day],
      ),
      this.db.query<{ course_id: string; planned: string; logged: string }>(
        `SELECT g.course_id, COALESCE(SUM(t.minutes) FILTER (WHERE t.status <> 'skipped'), 0) AS planned,
                COALESCE(SUM((SELECT SUM(l.minutes) FROM study_log l WHERE l.task_id = t.id)), 0) AS logged
           FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
          WHERE g.user_id = $1 AND p.status = 'active' AND p.week_start = $2 GROUP BY 1`,
        [userId, weekStart],
      ),
      skillStats(this.db, userId, null),
      this.db.query<{ n: number }>(`SELECT COUNT(*)::int AS n ${DUE_EXERCISES}`, [userId, day]),
    ]);
    const shares = await this.schedule.shares(userId, budget);
    const stats = await Promise.all(courses.map(async (course) => ({ course, topics: await this.insights.topics(userId, course.id) })));
    const nameOf = (id: string) => courses.find((c) => c.id === id)?.name ?? 'môn khác';
    const deadlineOf = new Map(goals.map((g) => [g.course_id, g.deadline]));
    const daysLeft = (id: string): number | null => (deadlineOf.has(id) ? daysBetween(day, deadlineOf.get(id)!) : null);

    const items: Omit<CoachItem, 'fits'>[] = [];
    if (!slots.length) {
      items.push({ kind: 'setup', title: 'Chọn giờ rảnh trong tuần', reason: 'Chưa có giờ rảnh nên lịch đang xếp theo khung chung 07:00–22:30.', minutes: 2, courseId: null });
    }
    const dueTotal = due.reduce((s, d) => s + Number(d.n), 0);
    if (dueTotal) {
      items.push({
        kind: 'review',
        title: `Làm lại ${dueTotal} câu từng sai`,
        reason: `Đến hạn ôn: ${due.map((d) => `${nameOf(d.course_id)} ${d.n} câu`).join(', ')}.`,
        minutes: Math.max(2, Math.min(dueTotal, 10)), // one round has at most 10 questions
        courseId: due.length === 1 ? due[0].course_id : null,
      });
    }
    if (sql.n) {
      const round = Math.min(sql.n, MAX_SQL_REVIEWS);
      items.push({ kind: 'sql', title: `Làm lại ${round} bài SQL từng sai`, reason: 'Đến hạn ôn: viết lại câu lệnh mà không xem lời giải.', minutes: round * SQL_MINUTES, courseId: null });
    }
    const open = tasks.filter((t) => t.status === 'planned' || t.status === 'in_progress');
    for (const t of open.filter((x) => x.date === day)) {
      items.push({ kind: 'task', title: t.title, reason: `Nhiệm vụ hôm nay, ${nameOf(t.course_id)}${deadlineNote(daysLeft(t.course_id))}.`, minutes: t.minutes, time: t.time, courseId: t.course_id, taskId: String(t.id) });
    }
    for (const t of open.filter((x) => x.date < day && !x.makeup).slice(-2)) {
      items.push({ kind: 'overdue', title: t.title, reason: `Lỡ ngày ${ddmm(t.date)}, ${nameOf(t.course_id)}. Nên chọn buổi làm bù.`, minutes: t.minutes, courseId: t.course_id, taskId: String(t.id) });
    }
    const weak = stats
      .flatMap(({ course, topics }) => topics.filter((t) => t.level === 'weak' && t.topicId !== null).map((t) => ({ course, t })))
      .sort((a, b) => (daysLeft(a.course.id) ?? 999) - (daysLeft(b.course.id) ?? 999) || rate(a.t.quiz) - rate(b.t.quiz));
    for (const { course, t } of weak.slice(0, 2)) {
      items.push({
        kind: 'topic',
        title: `Luyện thêm: ${t.topic}`,
        reason: `${course.name}: mới đúng ${t.quiz.correct}/${t.quiz.total} câu${deadlineNote(daysLeft(course.id))}.`,
        minutes: TOPIC_MINUTES,
        courseId: course.id,
        topicId: t.topicId!,
      });
    }

    const now = toMin(appNow().slice(11, 16));
    const freeToday = totalMinutes(subtract(freeRanges(week.find((d) => d.iso === day)!), [[0, now]]));
    let left = freeToday;
    return {
      freeToday,
      hasFreeSlots: slots.length > 0,
      budget,
      items: items.map((i): CoachItem => {
        const fits = i.minutes <= left;
        if (fits) left -= i.minutes;
        return { ...i, fits };
      }),
      courses: stats.map(({ course, topics }) => {
        const m = minutes.find((x) => x.course_id === course.id);
        return {
          id: course.id,
          name: course.name,
          daysLeft: daysLeft(course.id),
          share: shares.get(course.id) ?? null,
          planned: Number(m?.planned ?? 0),
          logged: Number(m?.logged ?? 0),
          due: Number(due.find((d) => d.course_id === course.id)?.n ?? 0),
          topics: topics.length,
          strong: topics.filter((t) => t.level === 'strong').length,
          weak: topics.filter((t) => t.level === 'weak').length,
        };
      }),
      skills,
    };
  }
}

const rate = (q: { correct: number; total: number }) => (q.total ? q.correct / q.total : 0);
const deadlineNote = (d: number | null) => (d !== null && d <= 14 ? `, còn ${d} ngày tới hạn` : '');
