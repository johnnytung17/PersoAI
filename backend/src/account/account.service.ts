import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { DataService } from '../data/data.service';
import { DbService } from '../db/db.service';

const MY_GOALS = 'SELECT id FROM goal WHERE user_id = $1';
const MY_PLANS = `SELECT id FROM plan WHERE goal_id IN (${MY_GOALS})`;

/**
 * The copy of a user's data: one list per section, every query limited to $1 = the user.
 * Left out on purpose: password and code hashes, answer keys of questions not answered yet, and technical logs.
 */
const EXPORT: Record<string, string> = {
  profileVersions: 'SELECT version, data, origins, source_text, confirmed_at FROM profile_version WHERE user_id = $1 ORDER BY version',
  busyHours: 'SELECT weekday, label, all_day, start_at, end_at FROM busy_slot WHERE user_id = $1 ORDER BY weekday, start_at',
  freeHours: 'SELECT weekday, start_at, end_at FROM free_slot WHERE user_id = $1 ORDER BY weekday, start_at',
  courses: `SELECT c.id, c.code, c.name FROM course c WHERE c.owner_id = $1
               OR c.id IN (SELECT course_id FROM course_enrollment WHERE user_id = $1) OR c.id IN (SELECT course_id FROM goal WHERE user_id = $1) ORDER BY c.name`,
  goals: 'SELECT id, course_id, output, deadline, priority, status FROM goal WHERE user_id = $1 ORDER BY id',
  documents: 'SELECT course_id, name, kind, status, created_at FROM document WHERE owner_id = $1 ORDER BY id',
  directions: `SELECT goal_id, questions, options FROM direction_session WHERE goal_id IN (${MY_GOALS}) ORDER BY id`,
  roadmaps: `SELECT id, goal_id, version, status, start_date, end_date FROM roadmap WHERE goal_id IN (${MY_GOALS}) ORDER BY id`,
  milestones: `SELECT roadmap_id, week_index, week_start, topic, target_minutes, output, verify_method, status FROM milestone
                WHERE roadmap_id IN (SELECT id FROM roadmap WHERE goal_id IN (${MY_GOALS})) ORDER BY roadmap_id, week_index`,
  weekBudgets: 'SELECT week_start, minutes FROM week_budget WHERE user_id = $1 ORDER BY week_start',
  plans: `SELECT id, goal_id, version, status, week_start, budget_minutes, note, created_at FROM plan WHERE goal_id IN (${MY_GOALS}) ORDER BY id`,
  tasks: `SELECT id, plan_id, date, start_time, minutes, title, output, done_criterion, material, status, miss_reason, miss_note FROM task WHERE plan_id IN (${MY_PLANS}) ORDER BY id`,
  studyLogs: 'SELECT task_id, date, minutes, status, note FROM study_log WHERE user_id = $1 ORDER BY date, id',
  questionsAsked: 'SELECT question, answer, created_at FROM interaction WHERE user_id = $1 ORDER BY id',
  quizAnswers: `SELECT q.stem, q.options, a.choice, a.correct, a.created_at FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id JOIN quiz_item q ON q.id = a.item_id
                 WHERE s.user_id = $1 ORDER BY a.id`,
  questionsToReview: `SELECT r.course_id, q.stem, r.step, r.due_on, r.lapses, r.last_on, r.done FROM review_card r JOIN quiz_item q ON q.id = r.item_id WHERE r.user_id = $1 ORDER BY r.due_on, r.item_id`,
  redoQueue: `SELECT r.course_id, r.kind, q.stem, r.exercise_id, r.wrong_count, r.status, r.skip_reason, r.skipped_on, r.created_at FROM retest_item r LEFT JOIN quiz_item q ON q.id = r.quiz_item_id
               WHERE r.user_id = $1 ORDER BY r.id`,
  sqlToReview: 'SELECT exercise_id, step, due_on, lapses, last_on, done FROM exercise_review WHERE user_id = $1 ORDER BY due_on, exercise_id',
  reportedQuestions: 'SELECT q.stem, r.created_at FROM question_report r JOIN quiz_item q ON q.id = r.item_id WHERE r.user_id = $1 ORDER BY r.created_at',
  uploadedQuestions: `SELECT course_id, stem, options, key FROM quiz_item WHERE user_id = $1 AND origin = 'provided' ORDER BY id`,
  sqlExercises: `SELECT exercise_id, action, content, passed, created_at FROM exercise_attempt WHERE user_id = $1 ORDER BY id`,
  codeExercises: `SELECT exercise_id, action, language, content, passed, created_at FROM code_attempt WHERE user_id = $1 ORDER BY id`,
  practiceSettings: 'SELECT course_id, language FROM course_practice WHERE user_id = $1',
  weeklyReports: 'SELECT id, course_id, period_start, period_end, version, narrative, snapshot, created_at FROM report WHERE user_id = $1 ORDER BY id',
  suggestions: 'SELECT s.report_id, s.title, s.reason, s.diff, s.status FROM suggestion s JOIN report r ON r.id = s.report_id WHERE r.user_id = $1 ORDER BY s.id',
  mentorLinks: `SELECT CASE WHEN l.mentor_id = $1 THEN 'mentor' ELSE 'student' END AS my_role, u.display_name AS with_person, l.status, l.created_at
                  FROM mentor_link l JOIN app_user u ON u.id = CASE WHEN l.mentor_id = $1 THEN l.student_id ELSE l.mentor_id END
                 WHERE $1 IN (l.mentor_id, l.student_id) ORDER BY l.id`,
  // Same reading right as the chat: a mentor only sees the other side's messages while the link is accepted.
  mentorMessages: `SELECT (m.sender_id = $1) AS sent_by_me, m.body, (m.image IS NOT NULL) AS has_image, m.created_at
                     FROM mentor_message m JOIN mentor_link l ON l.id = m.link_id
                    WHERE m.sender_id = $1 OR l.student_id = $1 OR (l.mentor_id = $1 AND l.status = 'accepted') ORDER BY m.id`,
  notifications: 'SELECT kind, title, body, created_at, read_at FROM notification WHERE user_id = $1 ORDER BY id',
};

/** Rows that point at other rows without cascade go first; the account itself takes the rest with it. */
const DELETE = [
  'DELETE FROM report WHERE user_id = $1',
  'DELETE FROM goal WHERE user_id = $1', // roadmaps, plans, tasks, logs
  'DELETE FROM retest_item WHERE user_id = $1',
  'DELETE FROM review_card WHERE user_id = $1',
  'DELETE FROM quiz_item WHERE user_id = $1',
  'DELETE FROM exercise WHERE owner_id = $1',
  'DELETE FROM interaction WHERE user_id = $1',
  'DELETE FROM chat_thread WHERE user_id = $1',
  'DELETE FROM topic WHERE owner_id = $1',
  'DELETE FROM document WHERE owner_id = $1',
  'DELETE FROM course_enrollment WHERE user_id = $1',
  'DELETE FROM course WHERE owner_id = $1',
  // Notices to others that carry this person's name, and the emails made from them.
  'DELETE FROM email_outbox WHERE notification_id IN (SELECT id FROM notification WHERE sender_id = $1)',
  'DELETE FROM notification WHERE sender_id = $1',
];

/** "Your data" on the Privacy page: download a copy, or delete the account. */
@Injectable()
export class AccountService {
  private readonly logger = new Logger('AccountService');

  constructor(
    private readonly db: DbService,
    private readonly data: DataService,
    private readonly auth: AuthService,
  ) {}

  async export(userId: string): Promise<Record<string, unknown>> {
    const [account] = await this.db.query('SELECT email, display_name, class_name, role, created_at, consent_at, email_verified_at, email_reminders, avatar, google_sub AS google_id FROM app_user WHERE id = $1', [userId]);
    if (!account) throw new UnauthorizedException('Tài khoản không còn tồn tại.');
    const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), account };
    for (const [section, sql] of Object.entries(EXPORT)) out[section] = await this.db.query(sql, [userId]);
    return out;
  }

  /** Everything or nothing: documents leave the search index first, then one transaction removes the rows. */
  async remove(userId: string, password: unknown, ip: string, googleConfirmed = false): Promise<void> {
    const me = await this.auth.me(userId);
    // A Google confirmation only stands in for a password the account does not have.
    if (!me || me.hasPassword) await this.auth.requirePassword(userId, password, ip);
    else if (!googleConfirmed) throw new BadRequestException('Hãy xác nhận bằng Google trước khi xoá tài khoản.');
    const docs = await this.db.query<{ name: string; course_id: string }>('SELECT DISTINCT name, course_id FROM document WHERE owner_id = $1', [userId]);
    await this.data.unindex(userId, docs, 'Chưa xoá được tài khoản vì dịch vụ AI không phản hồi để gỡ tài liệu của bạn. Dữ liệu trong tài khoản vẫn còn, hãy thử lại sau.');
    await this.db.tx(async (q) => {
      for (const sql of DELETE) await q(sql, [userId]);
      await q('DELETE FROM beta_invite WHERE email = (SELECT email FROM app_user WHERE id = $1)', [userId]);
      await q('DELETE FROM app_user WHERE id = $1', [userId]);
    });
    this.logger.log(`Đã xoá tài khoản ${userId}`);
  }
}
