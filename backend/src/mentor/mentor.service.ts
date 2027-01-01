import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { addDays, ddmm, today, weekStartOf } from '../common/dates';
import { RateLimit } from '../auth/login-throttle';
import { DbService } from '../db/db.service';
import { COURSE } from '../data/data.service';
import { InsightsService } from '../insights/insights.service';
import { MISS_REASONS, RemindersService } from '../reminders/reminders.service';

/**
 * Mentor accounts (advisor request #1).
 * A mentor sends a request by the student's email; the student must accept it before the mentor sees anything (privacy, consent).
 * The mentor only reads: progress, tasks, logs, strengths/weaknesses. The only write is a nudge (a reminder sent to the student).
 * Every mentor query goes through `assertLinked`, so a mentor never reads a student who has not accepted.
 */

const TASK_STATUS: Record<string, string> = { planned: 'Chưa làm', in_progress: 'Đang làm', done: 'Xong', skipped: 'Bỏ lỡ' };
const LINK_STATUS: Record<string, string> = { pending: 'Chờ học viên đồng ý', accepted: 'Đang theo dõi', declined: 'Học viên từ chối', revoked: 'Đã ngừng' };

@Injectable()
export class MentorService {
  /** Invitations to an email that has no student account, per mentor and day: each answer says whether an email is registered. */
  private readonly misses = new RateLimit(10, 24 * 60 * 60_000);
  /** Invitations per mentor and student and day, so cancelling and inviting again cannot flood the student. */
  private readonly invites = new RateLimit(3, 24 * 60 * 60_000);

  constructor(
    private readonly db: DbService,
    private readonly insights: InsightsService,
    private readonly reminders: RemindersService,
  ) {}

  private async assertMentor(userId: string) {
    const [u] = await this.db.query<{ role: string; display_name: string }>(`SELECT role, display_name FROM app_user WHERE id = $1`, [userId]);
    if (u?.role !== 'mentor') throw new ForbiddenException('Chỉ tài khoản mentor mới dùng được chức năng này.');
    return u;
  }

  private async assertLinked(mentorId: string, studentId: string) {
    await this.assertMentor(mentorId);
    const [l] = await this.db.query(`SELECT 1 FROM mentor_link WHERE mentor_id = $1 AND student_id = $2 AND status = 'accepted'`, [mentorId, studentId]);
    // Same 404 for "no such student" and "not linked", so a mentor cannot probe which ids exist.
    if (!l) throw new NotFoundException('Không tìm thấy học viên hoặc học viên chưa đồng ý cho bạn theo dõi.');
  }

  /* ---------------- Mentor side ---------------- */

  async request(mentorId: string, body: { email?: unknown }) {
    const mentor = await this.assertMentor(mentorId);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email) throw new BadRequestException('Hãy nhập email của học viên.');
    if (this.misses.full(mentorId)) throw new HttpException('Bạn đã nhập quá nhiều email không có học viên. Hãy thử lại vào ngày mai.', 429);
    const [s] = await this.db.query<{ id: string }>(`SELECT id FROM app_user WHERE email = $1 AND role = 'student'`, [email]);
    if (!s) {
      this.misses.add(mentorId);
      throw new NotFoundException('Không có học viên nào dùng email này.');
    }
    const pair = `${mentorId}|${s.id}`;
    if (this.invites.full(pair)) throw new HttpException('Bạn đã mời học viên này 3 lần trong 24 giờ qua. Hãy đợi đến ngày mai.', 429);
    const [link] = await this.db.query<{ id: number; status: string }>(
      `INSERT INTO mentor_link (mentor_id, student_id) VALUES ($1, $2)
       ON CONFLICT (mentor_id, student_id) DO UPDATE SET status = 'pending', created_at = now(), decided_at = NULL
         WHERE mentor_link.status IN ('declined', 'revoked')
       RETURNING id, status`,
      [mentorId, s.id],
    );
    if (!link) throw new BadRequestException('Bạn đã gửi lời mời hoặc đang theo dõi học viên này.');
    this.invites.add(pair);
    await this.reminders.notify(s.id, {
      kind: 'mentor_request',
      title: `${mentor.display_name} muốn theo dõi tiến độ học của bạn`,
      body: 'Mentor sẽ xem được kế hoạch, nhật ký, kết quả luyện tập và điểm mạnh/yếu của bạn. Vào Hồ sơ để đồng ý hoặc từ chối.',
      senderId: mentorId,
      dedupeKey: `mentor_request:${link.id}:${Date.now()}`,
    });
    return { id: String(link.id), status: link.status };
  }

  async students(mentorId: string) {
    await this.assertMentor(mentorId);
    const d = today();
    const week = weekStartOf(d);
    const rows = await this.db.query<{
      link_id: number;
      status: string;
      student_id: string;
      name: string;
      email: string;
      class_name: string | null;
      total: string;
      done: string;
      overdue: string;
      missed: string;
      last_log: string | null;
      unread_nudges: string;
    }>(
      // Progress figures are only computed for accepted links (CASE), pending/declined rows show the name and email only.
      `SELECT l.id AS link_id, l.status, u.id AS student_id, u.display_name AS name, u.email, u.class_name,
              CASE WHEN l.status = 'accepted' THEN w.total END AS total,
              CASE WHEN l.status = 'accepted' THEN w.done END AS done,
              CASE WHEN l.status = 'accepted' THEN w.overdue END AS overdue,
              CASE WHEN l.status = 'accepted' THEN w.missed END AS missed,
              CASE WHEN l.status = 'accepted' THEN (SELECT MAX(date)::text FROM study_log WHERE user_id = u.id) END AS last_log,
              (SELECT COUNT(*) FROM notification n WHERE n.user_id = u.id AND n.sender_id = $1 AND n.kind = 'mentor_nudge' AND n.read_at IS NULL) AS unread_nudges
         FROM mentor_link l JOIN app_user u ON u.id = l.student_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE t.status = 'done') AS done,
                  COUNT(*) FILTER (WHERE t.status IN ('planned', 'in_progress') AND t.date < $2) AS overdue,
                  COUNT(*) FILTER (WHERE t.status = 'skipped') AS missed
             FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
            WHERE g.user_id = u.id AND p.status = 'active' AND t.date BETWEEN $3 AND $4
         ) w ON TRUE
        WHERE l.mentor_id = $1 AND l.status IN ('pending', 'accepted')
        ORDER BY l.status, u.display_name`,
      [mentorId, d, week, addDays(week, 6)],
    );
    const out = [];
    for (const r of rows) {
      let weak: string[] = [];
      if (r.status === 'accepted') {
        const ins = await this.insights.analyze(r.student_id, await this.mainCourse(r.student_id));
        weak = ins.weaknesses.map((w) => w.title);
      }
      const total = r.total === null ? null : Number(r.total);
      const daysSince = r.last_log ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${r.last_log}T00:00:00Z`)) / 86400000) : null;
      out.push({
        linkId: String(r.link_id),
        status: r.status,
        statusLabel: LINK_STATUS[r.status],
        studentId: r.student_id,
        name: r.name,
        email: r.email,
        className: r.class_name,
        week: total === null ? null : { label: `${ddmm(week)} – ${ddmm(addDays(week, 6))}`, total, done: Number(r.done), overdue: Number(r.overdue), missed: Number(r.missed) },
        lastLog: r.last_log,
        daysSinceLog: daysSince,
        weakTopics: weak,
        unreadNudges: Number(r.unread_nudges),
        // Simple flag so the mentor sees who needs attention first.
        needsAttention: r.status === 'accepted' && (Number(r.overdue) > 0 || daysSince === null || daysSince >= 3 || weak.length > 0),
      });
    }
    return out;
  }

  /** The course of the student's most recent goal (default: csdl). */
  private async mainCourse(studentId: string): Promise<string> {
    const [g] = await this.db.query<{ course_id: string }>(`SELECT course_id FROM goal WHERE user_id = $1 ORDER BY id DESC LIMIT 1`, [studentId]);
    return g?.course_id ?? COURSE;
  }

  async student(mentorId: string, studentId: string, courseId?: string) {
    await this.assertLinked(mentorId, studentId);
    const [u] = await this.db.query<{ display_name: string; email: string; class_name: string | null }>(
      `SELECT display_name, email, class_name FROM app_user WHERE id = $1`,
      [studentId],
    );
    const courses = await this.db.query<{ id: string; name: string }>(
      `SELECT DISTINCT c.id, c.name FROM goal g JOIN course c ON c.id = g.course_id WHERE g.user_id = $1 ORDER BY c.name`,
      [studentId],
    );
    const course = courseId && courses.some((c) => c.id === courseId) ? courseId : await this.mainCourse(studentId);
    // The chat thread of this link (assertLinked already proved an accepted link exists).
    const [link] = await this.db.query<{ id: number }>(`SELECT id FROM mentor_link WHERE mentor_id = $1 AND student_id = $2 AND status = 'accepted'`, [mentorId, studentId]);
    const d = today();
    const week = weekStartOf(d);
    const [insights, tasks, logs, goals, nudges] = await Promise.all([
      this.insights.analyze(studentId, course),
      this.db.query<{ id: number; date: string; title: string; minutes: number; status: string; miss_reason: string | null; miss_note: string | null; makeup_of: number | null }>(
        `SELECT t.id, t.date, t.title, t.minutes, t.status, t.miss_reason, t.miss_note, t.makeup_of
           FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
          WHERE g.user_id = $1 AND g.course_id = $2 AND p.status = 'active' AND t.date BETWEEN $3 AND $4
          ORDER BY t.date, t.start_time NULLS LAST, t.id`,
        [studentId, course, week, addDays(week, 6)],
      ),
      this.db.query<{ date: string; minutes: number; status: string; note: string | null; title: string }>(
        `SELECT l.date, l.minutes, l.status, l.note, t.title FROM study_log l JOIN task t ON t.id = l.task_id
          WHERE l.user_id = $1 ORDER BY l.date DESC, l.id DESC LIMIT 10`,
        [studentId],
      ),
      this.db.query<{ output: string; deadline: string; status: string }>(
        `SELECT output, deadline, status FROM goal WHERE user_id = $1 AND course_id = $2 ORDER BY deadline`,
        [studentId, course],
      ),
      this.db.query<{ title: string; body: string; created_at: Date; read_at: Date | null }>(
        `SELECT title, body, created_at, read_at FROM notification WHERE user_id = $1 AND sender_id = $2 AND kind = 'mentor_nudge' ORDER BY created_at DESC LIMIT 5`,
        [studentId, mentorId],
      ),
    ]);
    return {
      linkId: String(link.id),
      student: { id: studentId, name: u.display_name, email: u.email, className: u.class_name },
      courses: courses.map((c) => ({ id: c.id, name: c.name })),
      course,
      goals: goals.map((g) => ({ output: g.output, deadline: g.deadline, status: g.status })),
      week: { start: week, label: `${ddmm(week)} – ${ddmm(addDays(week, 6))}` },
      tasks: tasks.map((t) => ({
        id: String(t.id),
        date: t.date,
        title: t.title,
        minutes: t.minutes,
        status: t.status,
        statusLabel: t.status !== 'done' && t.status !== 'skipped' && t.date < d ? 'Quá hạn' : TASK_STATUS[t.status],
        missReason: t.miss_reason ? MISS_REASONS[t.miss_reason] : null,
        missNote: t.miss_note,
        makeup: t.makeup_of !== null,
      })),
      logs: logs.map((l) => ({ date: l.date, minutes: l.minutes, status: TASK_STATUS[l.status] ?? l.status, note: l.note, task: l.title })),
      insights,
      nudges: nudges.map((n) => ({ title: n.title, body: n.body, createdAt: n.created_at, read: n.read_at !== null })),
    };
  }

  async nudge(mentorId: string, studentId: string, body: { message?: unknown }) {
    await this.assertLinked(mentorId, studentId);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) : '';
    if (!message) throw new BadRequestException('Hãy viết lời nhắc.');
    const [m] = await this.db.query<{ display_name: string }>(`SELECT display_name FROM app_user WHERE id = $1`, [mentorId]);
    // At most 3 nudges per mentor per student per day, so a student is not flooded.
    const title = `Lời nhắc từ ${m.display_name}`;
    const id = await this.db.alone(`nudge:${mentorId}:${studentId}`, async () => {
      const [{ n }] = await this.db.query<{ n: string }>(
        `SELECT COUNT(*) AS n FROM notification WHERE user_id = $1 AND sender_id = $2 AND kind = 'mentor_nudge' AND created_at > now() - interval '1 day'`,
        [studentId, mentorId],
      );
      if (Number(n) >= 3) throw new BadRequestException('Bạn đã nhắc học viên này 3 lần trong 24 giờ qua.');
      return this.reminders.notify(studentId, { kind: 'mentor_nudge', title, body: message, senderId: mentorId, dedupeKey: null }, false);
    });
    if (id) await this.reminders.emailEvent(studentId, title, message, id); // outside the lock: sending takes seconds
    return { ok: true };
  }

  async removeLink(mentorId: string, linkId: number) {
    await this.assertMentor(mentorId);
    const rows = await this.db.query<{ student_id: string }>(
      `UPDATE mentor_link SET status = 'revoked', decided_at = now() WHERE id = $1 AND mentor_id = $2 AND status IN ('pending', 'accepted') RETURNING student_id`,
      [linkId, mentorId],
    );
    if (!rows.length) throw new NotFoundException('Không tìm thấy liên kết.');
    // The invitation is gone, so the student is no longer asked to answer it.
    await this.db.query(`DELETE FROM notification WHERE user_id = $1 AND sender_id = $2 AND kind = 'mentor_request'`, [rows[0].student_id, mentorId]);
    return { ok: true };
  }

  /* ---------------- Student side ---------------- */

  async myMentors(studentId: string) {
    const rows = await this.db.query<{ id: number; status: string; name: string; email: string; created_at: Date }>(
      `SELECT l.id, l.status, u.display_name AS name, u.email, l.created_at FROM mentor_link l JOIN app_user u ON u.id = l.mentor_id
        WHERE l.student_id = $1 AND l.status IN ('pending', 'accepted') ORDER BY l.created_at DESC`,
      [studentId],
    );
    return rows.map((r) => ({ id: String(r.id), status: r.status, statusLabel: LINK_STATUS[r.status], name: r.name, email: r.email, createdAt: r.created_at }));
  }

  async decide(studentId: string, linkId: number, decision: unknown) {
    const allowed: Record<string, string[]> = { accepted: ['pending'], declined: ['pending'], revoked: ['accepted'] };
    if (typeof decision !== 'string' || !allowed[decision]) throw new BadRequestException('Quyết định không hợp lệ.');
    const rows = await this.db.query(
      `UPDATE mentor_link SET status = $3, decided_at = now() WHERE id = $1 AND student_id = $2 AND status = ANY($4::text[]) RETURNING id`,
      [linkId, studentId, decision, allowed[decision]],
    );
    if (!rows.length) throw new NotFoundException('Không tìm thấy lời mời hoặc lời mời đã được xử lý.');
    return { status: decision };
  }
}
