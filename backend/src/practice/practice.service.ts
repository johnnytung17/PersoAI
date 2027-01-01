import { appNow, today } from '../common/dates';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DbService } from '../db/db.service';
import { courseSections } from '../lessons/section-match';
import { DUE_EXERCISES, MAX_SQL_REVIEWS, nextCard } from '../quiz/review';
import { Grade, ResultSet, describeDiff, display, grade } from './grader';
import { SECOND_DATA } from './second-data';
import { GRADING_ROWS, SandboxService, SandboxSqlError } from './sandbox.service';
import { type Candidate, chooseExercises, exerciseCount, TASK_EXERCISES, taskSkills } from './skills';
import { checkSql } from './sql-guard';

type ExerciseRow = {
  id: number;
  course_id: string;
  kind: 'sql_select' | 'sql_dml';
  level: string | null;
  prompt: string;
  reference_sql: string;
  check_sql: string | null;
  order_matters: boolean;
  hint_concept: string | null;
  topic: string | null;
};

type Fixture = {
  exercises: {
    code: string;
    topicId: number;
    kind: 'sql_select' | 'sql_dml';
    level: string;
    prompt: string;
    conceptHint: string;
    referenceSql: string;
    checkSql?: string;
    orderMatters?: boolean;
  }[];
};

// Tables shown beside the editor (mirrors db/sandbox/schema.sql).
const SCHEMA = [
  { name: 'SinhVien', columns: ['MaSV PK', 'HoTen', 'Lop', 'NamSinh'] },
  { name: 'MonHoc', columns: ['MaMH PK', 'TenMH', 'SoTC'] },
  { name: 'Diem', columns: ['MaSV FK', 'MaMH FK', 'Diem'] },
];

const EXERCISE_SELECT = `SELECT e.id, e.course_id, e.kind, e.level, e.prompt, e.reference_sql, e.check_sql, e.order_matters, e.hint_concept, t.name AS topic
  FROM exercise e LEFT JOIN topic t ON t.id = e.topic_id`;

/** The exercises every student can get, and whether this one ($1) has passed them. */
const BANK = `SELECT x.id, x.kind, x.reference_sql AS sql,
    EXISTS (SELECT 1 FROM exercise_attempt a WHERE a.user_id = $1 AND a.exercise_id = x.id AND a.action = 'submit' AND a.passed) AS done
  FROM exercise x WHERE x.owner_id IS NULL AND x.status = 'active' AND x.kind IN ('sql_select', 'sql_dml') AND x.reference_sql IS NOT NULL ORDER BY x.id`;

/** The student's own task and the parts of SQL it is about (none: the task has not reached SQL); null for a task of someone else. */
export async function sqlTask(db: DbService, uid: string, taskId: number): Promise<{ courseId: string; skills: ReturnType<typeof taskSkills>; asked: number } | null> {
  const [t] = await db.query<{ course_id: string; title: string; output: string; criterion: string }>(
    `SELECT g.course_id, t.title, COALESCE(t.output, '') AS output, COALESCE(t.done_criterion, '') AS criterion
       FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
    [taskId, uid],
  );
  if (!t) return null;
  const docs = await db.query<{ id: number; name: string }>(
    `SELECT id, name FROM document WHERE course_id = $2 AND status = 'indexed' AND kind <> 'own_work' AND (owner_id = $1 OR owner_id IS NULL) ORDER BY owner_id NULLS LAST, id DESC`,
    [uid, t.course_id],
  );
  return { courseId: t.course_id, skills: taskSkills(t, await courseSections(db, uid, t.course_id), docs), asked: exerciseCount(`${t.title}. ${t.output}. ${t.criterion}`) };
}

function cell(v: unknown): string {
  return display(v);
}

/** What to say when the exercise asks for NOT EXISTS and the statement has none (the result alone cannot tell); null otherwise. */
function usesAskedForm(prompt: string, sql: string): string | null {
  const code = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ');
  return /\bdùng NOT EXISTS\b/iu.test(prompt) && !/\bnot\s+exists\b/i.test(code) ? 'Kết quả đúng, nhưng đề yêu cầu viết bằng NOT EXISTS.' : null;
}

@Injectable()
export class PracticeService {
  private readonly logger = new Logger('PracticeService');
  private bankLoaded = false;
  private readonly answers = new Map<string, ResultSet>();

  constructor(
    private readonly db: DbService,
    private readonly sandbox: SandboxService,
  ) {}

  /** Load the standard exercise bank (tests/fixtures/sql-exercises.json) into the database by stable code; runs once per start. */
  private async ensureBank(): Promise<void> {
    if (this.bankLoaded) return;
    let fixture: Fixture;
    try {
      fixture = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'sql-exercises.json'), 'utf8')) as Fixture;
    } catch (err) {
      this.logger.warn(`Không đọc được tests/fixtures/sql-exercises.json: ${(err as Error).message}`);
      this.bankLoaded = true;
      return;
    }
    await this.db.tx(async (q) => {
      for (const e of fixture.exercises) {
        await q(
          `INSERT INTO exercise (code, course_id, topic_id, owner_id, kind, level, prompt, reference_sql, check_sql, order_matters, hint_concept, origin, status)
           VALUES ($1, 'csdl', $2, NULL, $3, $4, $5, $6, $7, $8, $9, 'authored', 'active')
           ON CONFLICT (code) DO UPDATE SET topic_id = $2, kind = $3, level = $4, prompt = $5, reference_sql = $6, check_sql = $7, order_matters = $8, hint_concept = $9`,
          [e.code, e.topicId, e.kind, e.level, e.prompt, e.referenceSql, e.checkSql ?? null, e.orderMatters ?? false, e.conceptHint],
        );
      }
    });
    this.bankLoaded = true;
  }

  private async load(uid: string, id: unknown): Promise<ExerciseRow> {
    const n = Number(id);
    if (!Number.isInteger(n)) throw new BadRequestException('Thiếu mã bài tập.');
    await this.ensureBank();
    const [ex] = await this.db.query<ExerciseRow>(
      `${EXERCISE_SELECT} WHERE e.id = $1 AND e.status = 'active' AND e.kind IN ('sql_select', 'sql_dml') AND (e.owner_id IS NULL OR e.owner_id = $2)`,
      [n, uid],
    );
    if (!ex) throw new NotFoundException('Không tìm thấy bài tập.');
    return ex;
  }

  /** The task this attempt belongs to: the one the client names (if it is the student's), else a task linked to the exercise. */
  private async resolveTask(uid: string, exerciseId: number, taskId: unknown): Promise<number | null> {
    const t = Number(taskId);
    if (Number.isInteger(t)) {
      const own = await this.db.query(`SELECT t.id FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`, [t, uid]);
      if (own.length) return t;
    }
    const linked = await this.db.query<{ id: number }>(
      `SELECT t.id FROM task_exercise te JOIN task t ON t.id = te.task_id JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
       WHERE te.exercise_id = $1 AND g.user_id = $2 ORDER BY t.date DESC LIMIT 1`,
      [exerciseId, uid],
    );
    return linked[0]?.id ?? null;
  }

  /** Exercises due for review today, shown as not done yet: the student solves them again from memory. */
  async reviews(uid: string) {
    await this.ensureBank();
    const rows = await this.db.query<ExerciseRow>(
      `${EXERCISE_SELECT} JOIN (SELECT r.exercise_id, r.due_on, r.lapses ${DUE_EXERCISES}) d ON d.exercise_id = e.id ORDER BY d.due_on, d.lapses DESC, e.id LIMIT ${MAX_SQL_REVIEWS}`,
      [uid, today()],
    );
    return {
      taskId: null,
      schema: SCHEMA,
      exercises: rows.map((r, i) => ({ id: r.id, title: `Bài ${i + 1}`, topic: r.topic ?? 'SQL', level: r.level, kind: r.kind, prompt: r.prompt, attempts: 0, status: 'Chưa làm' })),
    };
  }

  /**
   * Moves the review card after a submission. Trying again on the day of a mistake changes nothing: only the first
   * answer of a due day says whether the student still remembers.
   */
  private async review(uid: string, exerciseId: number, passed: boolean): Promise<void> {
    const day = today();
    const [c] = await this.db.query<{ step: number; due_on: string; lapses: number; done: boolean; last_on: string | null }>(
      'SELECT step, due_on, lapses, done, last_on FROM exercise_review WHERE user_id = $1 AND exercise_id = $2',
      [uid, exerciseId],
    );
    if (c?.last_on === day) return;
    const next = nextCard(c ? { step: c.step, due: c.due_on, lapses: c.lapses, done: c.done } : null, passed, day);
    if (!next || (passed && (c.done || c.due_on > day))) return;
    await this.db.query(
      `INSERT INTO exercise_review (user_id, exercise_id, step, due_on, lapses, done, last_on) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, exercise_id) DO UPDATE SET step = $3, due_on = $4, lapses = $5, done = $6, last_on = $7`,
      [uid, exerciseId, next.step, next.due, next.lapses, next.done, day],
    );
  }

  /**
   * Gives a task of an SQL course its exercises the first time they are asked for, so attempts have a task to belong to.
   * Only exercises not passed yet: a passed one is not set again.
   */
  private async linkExercises(uid: string, taskId: number, task: { skills: ReturnType<typeof taskSkills>; asked: number }): Promise<void> {
    if (!task.skills.length || (await this.db.query('SELECT 1 FROM task_exercise WHERE task_id = $1 LIMIT 1', [taskId])).length) return;
    const bank = await this.db.query<Candidate>(BANK, [uid]);
    const { ids } = chooseExercises(task.skills, bank.filter((e) => !e.done), task.asked);
    // Opened twice at once: both make the same choice, and the second insert changes nothing.
    await this.db.query(
      `INSERT INTO task_exercise (task_id, exercise_id, position) SELECT $1, x.id, x.n FROM unnest($2::int[]) WITH ORDINALITY AS x(id, n) ON CONFLICT DO NOTHING`,
      [taskId, ids],
    );
  }

  /**
   * Exercises outside the task's own set, never linked to it: `redo` includes passed ones (the student asked to do
   * them again), without it only new ones. Without a task they come from every part of SQL.
   */
  private async pick(uid: string, task: { skills: ReturnType<typeof taskSkills>; asked: number } | null, redo: boolean): Promise<ExerciseRow[]> {
    if (!task)
      return this.db.query<ExerciseRow>(
        `${EXERCISE_SELECT} WHERE e.owner_id IS NULL AND e.status = 'active' AND e.kind IN ('sql_select', 'sql_dml')
           AND ($2 OR NOT EXISTS (SELECT 1 FROM exercise_attempt a WHERE a.user_id = $1 AND a.exercise_id = e.id AND a.action = 'submit' AND a.passed))
         ORDER BY e.topic_id, e.id LIMIT ${TASK_EXERCISES}`,
        [uid, redo],
      );
    const bank = await this.db.query<Candidate>(BANK, [uid]);
    const { ids } = chooseExercises(task.skills, bank.filter((e) => redo || !e.done), task.asked);
    return this.db.query<ExerciseRow>(`${EXERCISE_SELECT} WHERE e.id = ANY($1) ORDER BY array_position($1::int[], e.id)`, [ids]);
  }

  /**
   * The exercises of a task. `extra`: optional practice on a task that has not reached SQL. `redo`: the student has
   * passed everything and wants to solve it again. A task with nothing new left returns no exercises and `finished`.
   */
  async list(uid: string, taskParam?: string, { extra = false, redo = false } = {}) {
    await this.ensureBank();
    let taskId: number | null = null;
    let rows: ExerciseRow[] = [];
    let task: Awaited<ReturnType<typeof sqlTask>> = null; // the student's own task, when one is asked for
    const wanted = Number(taskParam);
    if (Number.isInteger(wanted)) {
      task = await sqlTask(this.db, uid, wanted);
      if (task) {
        taskId = wanted;
        if (!extra) await this.linkExercises(uid, wanted, task);
      }
    }
    if (taskId === null) {
      const latest = await this.db.query<{ task_id: number }>(
        `SELECT te.task_id FROM task_exercise te JOIN exercise e ON e.id = te.exercise_id AND e.kind IN ('sql_select', 'sql_dml')
         JOIN task t ON t.id = te.task_id JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id
         WHERE g.user_id = $1 ORDER BY t.date DESC, te.task_id DESC LIMIT 1`,
        [uid],
      );
      taskId = latest[0]?.task_id ?? null;
    }
    if (extra) {
      rows = await this.pick(uid, null, redo);
    } else if (taskId !== null) {
      rows = await this.db.query<ExerciseRow>(
        `${EXERCISE_SELECT} JOIN task_exercise te ON te.exercise_id = e.id
         WHERE te.task_id = $1 AND e.status = 'active' AND e.kind IN ('sql_select', 'sql_dml') AND (e.owner_id IS NULL OR e.owner_id = $2) ORDER BY te.position`,
        [taskId, uid],
      );
    }
    let finished = false;
    if (!rows.length && (extra || task)) {
      if (redo) rows = await this.pick(uid, extra ? null : task, true);
      finished = !rows.length && (extra || task!.skills.length > 0);
    } else if (!rows.length) {
      // No task to link exercises to (no plan yet): five standard JOIN exercises.
      taskId = null;
      rows = await this.db.query<ExerciseRow>(
        `${EXERCISE_SELECT} WHERE e.owner_id IS NULL AND e.status = 'active' AND e.kind IN ('sql_select', 'sql_dml') AND e.topic_id = 3 ORDER BY e.id LIMIT 5`,
      );
    }
    const stats = await this.db.query<{ exercise_id: number; submits: string; ok: boolean | null }>(
      `SELECT exercise_id, COUNT(*) FILTER (WHERE action = 'submit') AS submits, BOOL_OR(passed) FILTER (WHERE action = 'submit') AS ok
       FROM exercise_attempt WHERE user_id = $1 AND exercise_id = ANY($2) GROUP BY exercise_id`,
      [uid, rows.map((r) => r.id)],
    );
    const by = new Map(stats.map((s) => [s.exercise_id, s]));
    // Told on the screen when the bank has fewer exercises than the task asks for, or only related ones.
    const fitting = !extra && task?.skills.length ? chooseExercises(task.skills, rows.map((r) => ({ id: r.id, kind: r.kind, sql: r.reference_sql, done: false })), rows.length).fitting : null;
    return {
      taskId,
      finished,
      asked: fitting === null ? null : task!.asked,
      fitting,
      schema: SCHEMA,
      exercises: rows.map((r, i) => {
        const s = by.get(r.id);
        const attempts = Number(s?.submits ?? 0);
        return {
          id: r.id,
          title: `Bài ${i + 1}`,
          topic: r.topic ?? 'SQL',
          level: r.level,
          kind: r.kind,
          prompt: r.prompt,
          attempts,
          status: s?.ok ? 'Đạt' : attempts > 0 ? 'Chưa đạt' : 'Chưa làm',
        };
      }),
    };
  }

  private async record(uid: string, exerciseId: number, taskId: number | null, action: 'run' | 'submit', content: string, passed: boolean | null, diff: unknown, hint: number, ms: number) {
    if (taskId === null) return; // exercise_attempt needs a task; a student without one just is not logged
    await this.db.query(
      `INSERT INTO exercise_attempt (user_id, task_id, exercise_id, action, content, passed, diff, hint_level, ms, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uid, taskId, exerciseId, action, content.slice(0, 4000), passed, diff === null ? null : JSON.stringify(diff), hint, ms, appNow()],
    );
  }

  private toSet(r: { columns: string[]; rows: unknown[][] }): ResultSet {
    return { columns: r.columns, rows: r.rows };
  }

  /** Result of the exercise's own answer (cached: the sandbox data never changes). */
  private async answerOf(ex: ExerciseRow, before?: string): Promise<ResultSet> {
    const k = `${before ? '2|' : ''}${ex.id}|${ex.reference_sql}|${ex.check_sql ?? ''}`;
    const hit = this.answers.get(k);
    if (hit) return hit;
    const r =
      ex.kind === 'sql_dml'
        ? (await this.sandbox.run(ex.reference_sql, 'dml', { before, then: ex.check_sql ?? undefined, limit: GRADING_ROWS })).after
        : await this.sandbox.run(ex.reference_sql, 'select', { before, limit: GRADING_ROWS });
    if (!r) throw new Error(`Bài ${ex.id} thiếu check_sql`);
    const set = this.toSet(r);
    this.answers.set(k, set);
    return set;
  }

  /**
   * Grades a submission that is right on the sample data once more on the second data set; null when it is right there too.
   * An exercise whose own answer does not work on that set is graded on the sample data alone.
   */
  private async checkElsewhere(uid: string, ex: ExerciseRow, sql: string, kind: 'select' | 'dml'): Promise<string | null> {
    const answer = await this.answerOf(ex, SECOND_DATA).catch((e: Error) => {
      if (!(e instanceof SandboxSqlError)) throw e;
      this.logger.warn(`Bài ${ex.id}: đáp án không chạy được trên bộ dữ liệu thứ hai: ${e.message}`);
      return null;
    });
    if (!answer) return null;
    const start = 'Câu lệnh đúng với dữ liệu đang hiển thị nhưng chưa đúng khi chấm lại trên một bộ dữ liệu khác';
    const end = 'Hãy xem lại điều kiện (>, >=, tên cột, nhóm) và đừng ghi sẵn kết quả vào câu lệnh.';
    try {
      const r = await this.sandbox.runFor(uid, sql, kind, { before: SECOND_DATA, limit: GRADING_ROWS, then: kind === 'dml' ? (ex.check_sql ?? undefined) : undefined });
      const student = kind === 'dml' ? r.after : r;
      if (!student) return null;
      const again = grade(this.toSet(student), answer, ex.order_matters);
      return again.passed ? null : `${start}: ${describeDiff(again.diff, student.columns.length, answer.columns.length)}. ${end}`;
    } catch (e) {
      if (!(e instanceof SandboxSqlError)) throw e;
      return `${start}: ${e.message} ${end}`;
    }
  }

  private guard(ex: ExerciseRow, sql: unknown) {
    const g = checkSql(sql);
    if (!g.ok) return { error: { kind: 'error' as const, blocked: true, message: g.message } };
    if (ex.kind === 'sql_select' && g.kind !== 'select') {
      return { error: { kind: 'error' as const, blocked: false, message: 'Bài này cần một câu SELECT.' } };
    }
    if (ex.kind === 'sql_dml' && g.kind !== 'dml') {
      return { error: { kind: 'error' as const, blocked: false, message: 'Bài này cần một câu INSERT, UPDATE hoặc DELETE.' } };
    }
    return { g };
  }

  async run(uid: string, body: { exerciseId?: unknown; taskId?: unknown; sql?: unknown; hintLevel?: unknown }) {
    const ex = await this.load(uid, body.exerciseId);
    // "Run" may show any single SELECT/INSERT/UPDATE/DELETE, so only the safety check applies here, not the exercise type.
    const g = checkSql(body.sql);
    if (!g.ok) return { kind: 'error', blocked: true, message: g.message };
    const taskId = await this.resolveTask(uid, ex.id, body.taskId);
    try {
      const r = await this.sandbox.runFor(uid, g.sql, g.kind, { then: g.kind === 'dml' && ex.check_sql ? ex.check_sql : undefined });
      await this.record(uid, ex.id, taskId, 'run', String(body.sql), null, null, 0, r.ms);
      if (g.kind === 'select') {
        return { kind: 'rows', columns: r.columns, rows: r.rows.map((row) => row.map(cell)), truncated: r.truncated, ms: r.ms };
      }
      return {
        kind: 'changed',
        rowCount: r.rowCount,
        ms: r.ms,
        after: r.after ? { columns: r.after.columns, rows: r.after.rows.map((row) => row.map(cell)), truncated: r.after.truncated } : null,
      };
    } catch (err) {
      if (err instanceof SandboxSqlError) return { kind: 'error', blocked: false, timeout: err.timeout, message: err.message };
      throw err;
    }
  }

  async submit(uid: string, body: { exerciseId?: unknown; taskId?: unknown; sql?: unknown; hintLevel?: unknown }) {
    const ex = await this.load(uid, body.exerciseId);
    const checked = this.guard(ex, body.sql);
    if ('error' in checked && checked.error) return checked.error;
    const g = checked.g!;
    const taskId = await this.resolveTask(uid, ex.id, body.taskId);
    const hint = Math.min(3, Math.max(0, Math.trunc(Number(body.hintLevel)) || 0));
    const answer = await this.answerOf(ex);
    let result: Grade;
    let ms = 0;
    let studentColumns = 0;
    try {
      const r = await this.sandbox.runFor(uid, g.sql, g.kind, { limit: GRADING_ROWS, then: g.kind === 'dml' ? (ex.check_sql ?? undefined) : undefined });
      ms = r.ms;
      const student = g.kind === 'dml' ? r.after : r;
      if (!student) throw new SandboxSqlError('Bài này thiếu câu kiểm tra kết quả.');
      studentColumns = student.columns.length;
      result = grade(this.toSet(student), answer, ex.order_matters);
    } catch (err) {
      if (!(err instanceof SandboxSqlError)) throw err;
      // A SQL error in a submission counts as a failed attempt.
      await this.record(uid, ex.id, taskId, 'submit', String(body.sql), false, { error: err.message }, hint, 0);
      await this.review(uid, ex.id, false);
      return { kind: 'error', blocked: false, timeout: err.timeout, message: err.message, counted: true };
    }
    const why = !result.passed ? null : usesAskedForm(ex.prompt, g.sql) ?? (await this.checkElsewhere(uid, ex, g.sql, g.kind));
    const passed = result.passed && why === null;
    await this.record(uid, ex.id, taskId, 'submit', String(body.sql), passed, passed ? null : why ? { why } : result.diff, hint, ms);
    await this.review(uid, ex.id, passed);
    if (passed) return { kind: 'pass', ms };
    if (why) return { kind: 'fail', ms, diff: why, counts: result.diff, exampleColumns: [], examples: [] };
    return {
      kind: 'fail',
      ms,
      diff: describeDiff(result.diff, studentColumns, answer.columns.length),
      counts: result.diff,
      exampleColumns: answer.columns,
      examples: result.missingExamples,
    };
  }

  /** Hint level 2 (concept). Level 3 (AI hint without the answer) moves to N8; level 1 is the diff returned by submit. */
  async hint(uid: string, body: { exerciseId?: unknown; level?: unknown }) {
    const ex = await this.load(uid, body.exerciseId);
    const level = Number(body.level);
    if (level === 2) return { level, available: true, text: ex.hint_concept ?? 'Đọc lại đề và xác định bảng, điều kiện và kiểu nối cần dùng.' };
    if (level === 3) return { level, available: false, text: 'Gợi ý bằng AI chưa mở (việc N8).' };
    throw new BadRequestException('Bậc gợi ý phải là 2 hoặc 3.');
  }

  /** Show the reference solution: counts as not passed (unless already passed) and queues the exercise for redo. */
  async solution(uid: string, body: { exerciseId?: unknown; taskId?: unknown }) {
    const ex = await this.load(uid, body.exerciseId);
    const taskId = await this.resolveTask(uid, ex.id, body.taskId);
    const [done] = await this.db.query<{ ok: boolean | null }>(`SELECT BOOL_OR(passed) AS ok FROM exercise_attempt WHERE user_id = $1 AND exercise_id = $2 AND action = 'submit'`, [uid, ex.id]);
    const [due] = await this.db.query(`SELECT 1 ${DUE_EXERCISES} AND r.exercise_id = $3`, [uid, today(), ex.id]);
    const counted = !done?.ok || !!due;
    if (counted) await this.review(uid, ex.id, false);
    if (!done?.ok && taskId !== null) {
      await this.db.tx(async (q) => {
        const [att] = await q<{ id: number }>(
          `INSERT INTO exercise_attempt (user_id, task_id, exercise_id, action, content, passed, hint_level, created_at) VALUES ($1, $2, $3, 'submit', '-- đã xem lời giải', FALSE, 3, $4) RETURNING id`,
          [uid, taskId, ex.id, appNow()],
        );
        const pending = await q(`SELECT id FROM retest_item WHERE user_id = $1 AND exercise_id = $2 AND status = 'pending'`, [uid, ex.id]);
        if (!pending.length) {
          await q(
            `INSERT INTO retest_item (user_id, course_id, kind, exercise_id, first_exercise_attempt_id, wrong_count, status, created_at) VALUES ($1, $2, 'exercise', $3, $4, 1, 'pending', $5)`,
            [uid, ex.course_id, ex.id, att.id, appNow()],
          );
        }
      });
    }
    return { solution: ex.reference_sql, counted };
  }
}
