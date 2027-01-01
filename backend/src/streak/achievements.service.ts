import { Injectable } from '@nestjs/common';
import { today } from '../common/dates';
import { DbService } from '../db/db.service';
import { calendar, records } from './achievements';
import { computeStreak } from './streak';
import { REST, STUDIED } from './streak.service';

/** Minutes written in the study log, per day. Logs move with a task to the next plan version, so none is counted twice. */
const MINUTES = `SELECT date AS day, SUM(minutes)::int AS minutes FROM study_log WHERE user_id = $1 AND status <> 'skipped' AND date <= $2 GROUP BY date`;

/**
 * A new plan version copies its tasks, so a finished task is counted by the first task it was copied from (told apart by goal, date
 * and title, for copies made before that link was kept), and drafts are left out.
 * A perfect quiz is a finished one of at least 5 questions with every answer right.
 */
const TOTALS = `
  WITH RECURSIVE line AS (
    SELECT t.id, t.copied_from, t.date, t.title, p.goal_id FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
     WHERE g.user_id = $1 AND t.status = 'done' AND p.status IN ('active', 'superseded')
    UNION SELECT o.id, o.copied_from, o.date, o.title, l.goal_id FROM line l JOIN task o ON o.id = l.copied_from)
  SELECT
    (SELECT COUNT(*) FROM (SELECT DISTINCT goal_id, date, title FROM line WHERE copied_from IS NULL) x)::int AS "tasksDone",
    (SELECT COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = $1)::int AS questions,
    (SELECT COUNT(*) FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = $1 AND a.correct)::int AS correct,
    ((SELECT COUNT(DISTINCT exercise_id) FROM exercise_attempt WHERE user_id = $1 AND action = 'submit' AND passed)
     + (SELECT COUNT(DISTINCT exercise_id) FROM code_attempt WHERE user_id = $1 AND action = 'submit' AND passed))::int AS exercises,
    (SELECT COUNT(*) FROM llm_call_log WHERE user_id = $1 AND purpose = 'teach_back')::int AS "teachBacks",
    (SELECT COUNT(*) FROM (SELECT s.id FROM quiz_session s JOIN quiz_attempt a ON a.session_id = s.id
       WHERE s.user_id = $1 GROUP BY s.id HAVING bool_and(a.correct) AND COUNT(*) >= 5) y)::int AS "perfectQuizzes"`;

type Totals = { tasksDone: number; questions: number; correct: number; exercises: number; teachBacks: number; perfectQuizzes: number };

/** Everything on the achievements page, over all courses and all time. Computed on every read; nothing is stored. */
@Injectable()
export class AchievementsService {
  constructor(private readonly db: DbService) {}

  async of(userId: string) {
    const now = today();
    const [studiedRows, restRows, minuteRows, [totals]] = await Promise.all([
      this.db.query<{ day: string }>(STUDIED, [userId]),
      this.db.query<{ day: string }>(REST, [userId]),
      this.db.query<{ day: string; minutes: number }>(MINUTES, [userId, now]),
      this.db.query<Totals>(TOTALS, [userId]),
    ]);
    const studied = studiedRows.map((r) => r.day).filter((d) => d <= now);
    const rest = restRows.map((r) => r.day);
    const minutes = new Map(minuteRows.map((r) => [r.day, r.minutes]));
    return {
      streak: computeStreak(studied, rest, now),
      totals: { ...totals, studyDays: new Set(studied).size, minutes: minuteRows.reduce((sum, r) => sum + r.minutes, 0) },
      calendar: calendar(studied, rest, minutes, now),
      records: records(studied, minutes, now),
    };
  }
}
