import { Injectable } from '@nestjs/common';
import { today } from '../common/dates';
import { DbService } from '../db/db.service';
import { computeStreak, Streak } from './streak';

export const VN_DAY = (col: string) => `(${col} AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

/**
 * Days with study work already stored: a study log, an answered quiz question, or a run/submitted SQL exercise.
 * Not counted: a log marked skipped or with no time on it, and only opening a reference solution.
 * A teach-back explanation is not stored; the model call that gave its feedback is what counts.
 * Review rounds are quiz answers or SQL submissions, so they are covered by those.
 */
export const STUDIED = `
  SELECT date AS day FROM study_log WHERE user_id = $1 AND status <> 'skipped' AND (minutes > 0 OR status = 'done')
  UNION SELECT day FROM quiz_check WHERE user_id = $1
  UNION SELECT ${VN_DAY('a.created_at')} FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE s.user_id = $1
  UNION SELECT ${VN_DAY('created_at')} FROM exercise_attempt WHERE user_id = $1 AND content <> '-- đã xem lời giải'
  UNION SELECT ${VN_DAY('created_at')} FROM code_attempt WHERE user_id = $1
  UNION SELECT COALESCE(app_day, ${VN_DAY('created_at')}) FROM llm_call_log WHERE user_id = $1 AND purpose = 'teach_back'`;

/** Days of tasks the student marked as missed because they were busy or sick (app or email button). */
export const REST = `
  SELECT DISTINCT t.date AS day FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
   WHERE g.user_id = $1 AND t.miss_reason IN ('busy', 'sick')`;

/** Computed from existing data on every read; nothing is stored. */
@Injectable()
export class StreakService {
  constructor(private readonly db: DbService) {}

  async of(userId: string): Promise<Streak & { today: string }> {
    const [studied, rest] = await Promise.all([STUDIED, REST].map((sql) => this.db.query<{ day: string }>(sql, [userId])));
    const now = today();
    return { ...computeStreak(studied.map((r) => r.day), rest.map((r) => r.day), now), today: now };
  }
}
