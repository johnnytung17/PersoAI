import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { today, appNow } from '../common/dates';
import { DbService } from '../db/db.service';
import { nextCard } from './review';
import { quizGoal, type QuizGoal } from './goal';
import { askedCount, chapterDocs, chapterShares, chapterNumbers, chaptersIn, chaptersOf, courseChapters, excludedChapters, isReview, isTest, MAX_TASK_QUESTIONS, namedCount, onlySessions, shares, withoutChapters, type ChapterDoc } from './chapters';
import { courseSections, focusOf, MIN_SCORE, outsideCourse, rankSections, subjectsOf } from '../lessons/section-match';
import { withoutSql } from '../practice/skills';

type ItemRow = {
  id: number;
  topic: string | null;
  stem: string;
  options: string[];
  key: number;
  hint: string | null;
  why_correct: string | null;
  why_wrong: string[] | null;
  origin: string;
  source: QuizSource | null;
  place: { doc: string; pages: string; topic?: string | null } | null;
  skill: string | null;
  wrong_count?: number | null;
};
type Bucket = 'today' | 'earlier' | 'other';
/** A question chosen for a task, and why: today's lesson, a review of an earlier lesson of the week, or neither. */
type Picked = ItemRow & { bucket: Bucket };
/** How the end-of-session questions relate to the task's lesson; null when the task's topic is not known. */
export type QuizFocus = { topics: string[]; today: number; earlier: number; other: number } | null;
/** A task over several chapters: each chapter's document, its share of the quiz and how many of that share are there. */
export type QuizChapter = ChapterDoc & { quota: number; have: number };
type Chapters = { list: QuizChapter[]; missing: number[]; test: boolean };
type TaskRow = { course: string; minutes: number; material: string | null; title: string; goal: QuizGoal | null; chapters: number[]; /** The one chapter a reading task names. */ reads: number[]; docs: { id: number; name: string }[]; test: boolean; named: number | null; /** The number the title names, also beyond what one quiz can hold. */ asked: number | null };
/** Share of an end-of-session quiz taken from the lesson of the day when earlier lessons of the week can be reviewed. */
const TODAY_SHARE = 0.7;

/** Where a generated question comes from; `quote` is copied word for word from the document. */
export type QuizSource = { documentId: number | null; doc: string; pages: string; page: number | null; quote: string };

/** What the browser gets before answering: no answer key and no explanations (they would give the key away). */
export type QuizItemOut = {
  id: string;
  topic: string;
  stem: string;
  options: string[];
  hint: string;
  source: string;
  generated: boolean;
  /** Written by the AI and approved by a person (course content). */
  reviewed?: boolean;
  wrongCount?: number;
};

/** Feedback for one locked-in answer (SES-05, SES-10): returned only by check(). */
export type QuizCheckOut = { itemId: string; choice: number; correct: boolean; key: number; whyCorrect: string; whyWrong: string | null; locked: boolean; source: QuizSource | null };

/** One question of an already finished quiz, with what the student needs to read it again. */
export type FinishedResult = { id: string; topic: string; correct: boolean; flagged: boolean; choice: number; hintUsed: boolean; review: { stem: string; options: string[]; feedback: Omit<QuizCheckOut, 'itemId' | 'locked'> } };

type Tx = <R extends object>(sql: string, params?: unknown[]) => Promise<R[]>;
type Answer = { itemId: number; choice: number; hintUsed: boolean; seconds: number | null };

/** Questions this student reported as wrong are not asked again ($1 = the student, q = quiz_item). */
const NOT_REPORTED = `AND NOT EXISTS (SELECT 1 FROM question_report qr WHERE qr.user_id = $1 AND qr.item_id = q.id)`;

/** Sorts last the questions the student last answered right outside this task ($1 = the student, `task` = the task id as text). */
const knownElsewhere = (task: string): string =>
  `((SELECT a.correct FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id
      WHERE a.item_id = q.id AND s.user_id = $1 AND s.task_id::text IS DISTINCT FROM ${task}::text ORDER BY a.created_at DESC LIMIT 1) IS TRUE)`;

const ITEM_SELECT = `SELECT q.id, t.name AS topic, q.stem, q.options, q.key, q.hint, q.why_correct, q.why_wrong, q.origin, q.source, q.place, q.skill`;
const VN = `AT TIME ZONE 'Asia/Ho_Chi_Minh'`;

/** why_wrong is stored in the order of the wrong options, skipping the correct one. */
function explain(item: { key: number; why_correct: string | null; why_wrong: string[] | null }, choice: number) {
  const wrongIdx = choice === item.key ? -1 : choice < item.key ? choice : choice - 1;
  return { whyCorrect: item.why_correct ?? '', whyWrong: wrongIdx >= 0 ? (item.why_wrong ?? [])[wrongIdx] ?? null : null };
}

function out(r: ItemRow): QuizItemOut {
  return {
    id: String(r.id),
    topic: (r.origin === 'provided' ? null : r.place?.topic) ?? r.topic ?? r.place?.topic ?? (r.origin === 'provided' ? 'Chưa phân chương' : 'Khái niệm'), // a question of the student's own with no chapter shows the topic of the document it was found in
    stem: r.stem,
    options: r.options,
    hint: r.hint ?? '',
    // The document and page only: the quoted passage would give the answer away, so check() returns it.
    source: r.source
      ? [r.source.doc, r.source.page ? `trang ${r.source.page}` : r.source.pages.replace(/^tr\./, 'trang ')].filter(Boolean).join(' · ')
      : r.place // a question of the student's own, found in the documents by retrieval (the page range of the passage, not one page)
        ? [r.place.doc, r.place.pages.replace(/^tr\./, 'trang ')].filter(Boolean).join(' · ')
        : 'Tài liệu môn',
    generated: r.origin === 'generated', // reviewed and student-provided questions carry no "AI, not reviewed" label
    ...(r.origin === 'reviewed' ? { reviewed: true } : {}),
    ...(r.wrong_count ? { wrongCount: r.wrong_count } : {}),
  };
}

/**
 * End-of-session quiz and the redo queue (SES-05..SES-10).
 * Rule: wrong answers of a quiz go to the redo queue; on a LATER DAY the student must redo them before new content
 * (the screen shows the Redo step first, and the server refuses to log a new session until it is done).
 * A redo answered right is cleared; wrong again counts up, and the 3rd wrong stops the blocking ("escalated").
 */
@Injectable()
export class QuizService {
  constructor(private readonly db: DbService) {}

  /** Course of a task the student owns (404 for anyone else's task). */
  private async courseOfTask(userId: string, taskId: number): Promise<TaskRow> {
    const [t] = await this.db.query<{ course_id: string; minutes: number; material: string | null; title: string; output: string | null; done_criterion: string | null }>(
      `SELECT g.course_id, t.minutes, t.material, t.title, t.output, t.done_criterion FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
      [taskId, userId],
    );
    if (!t) throw new NotFoundException('Không tìm thấy nhiệm vụ.');
    const goal = quizGoal({ title: t.title, output: t.output ?? '', criterion: t.done_criterion ?? '' });
    const text = `${t.title} ${t.output ?? ''}`;
    const test = isTest(text);
    const docs = await this.db.query<{ id: number; name: string }>(
      `SELECT id, name FROM document WHERE course_id = $2 AND status = 'indexed' AND kind <> 'own_work' AND (owner_id = $1 OR owner_id IS NULL)
        ORDER BY owner_id NULLS LAST, id DESC`,
      [userId, t.course_id],
    );
    const available = courseChapters(docs);
    const own = chaptersIn(t.title, available);
    let chapters = own.length >= 2 ? own : chaptersOf(text);
    // One chapter counts as such when the task tests or reviews it; for "Đọc chương 3" see chapterList().
    if (!chapters.length && (isTest(t.title) || isReview(t.title))) chapters = own;
    const reads = chapters.length ? [] : own;
    return { course: t.course_id, minutes: t.minutes, material: t.material, title: t.title, goal, chapters, reads, docs, test, named: test ? namedCount({ title: t.title, output: t.output ?? '' }) : null, asked: test ? askedCount({ title: t.title, output: t.output ?? '' }) : null };
  }

  /** How many questions the task's quiz should have: the score or number it names, else by its length. */
  private wantFor(t: TaskRow): number {
    return t.goal?.total ?? t.named ?? this.countFor(t.minutes);
  }

  /** The documents of a task's chapters, and the chapters that have none; null for a task about one document. */
  private async chapterList(userId: string, taskId: number, t: TaskRow): Promise<{ found: ChapterDoc[]; missing: number[] } | null> {
    if (!t.chapters.length) {
      const read = chapterDocs(t.reads, t.docs);
      if (read.missing.length) return { found: [], missing: read.missing };
      // "Học chương 4" of a chapter with three files is about all three, unless the task names a lesson or the plan gave
      // the chapter's files to several tasks.
      const files = onlySessions(t.title, read.found);
      if (files.length < 2 || (await this.sharedChapter(taskId, t))) return null;
      const subject = focusOf(rankSections({ title: withoutSql(withoutChapters(t.title)) }, await courseSections(this.db, userId, t.course)));
      return subject.length ? null : { found: files, missing: [] };
    }
    const out = chapterDocs(t.chapters, t.docs);
    if (t.chapters.length === 1) out.found = onlySessions(t.title, out.found);
    if (t.chapters.length === 1 && out.found.length > 1) {
      // "Ôn tập chương 4: JOIN" names one lesson of the chapter, so it stays with that lesson's document.
      const files = new Set(out.found.map((d) => d.id));
      const ranked = rankSections({ title: withoutChapters(t.title) }, await courseSections(this.db, userId, t.course)).filter((s) => files.has(s.documentId));
      const focus = focusOf(ranked);
      if (new Set(ranked.filter((s) => focus.includes(s.title)).map((s) => s.documentId)).size === 1) return null;
    }
    return out;
  }

  /** Another task of the same plan is about the same chapter and has another document of it ("Học chương 4", "Học chương 4 (tiếp)"). */
  private async sharedChapter(taskId: number, t: TaskRow): Promise<boolean> {
    const others = await this.db.query<{ title: string; material: string }>(
      `SELECT o.title, o.material FROM task o JOIN task t ON t.plan_id = o.plan_id WHERE t.id = $1 AND o.id <> t.id AND o.status <> 'skipped' AND o.material IS NOT NULL AND o.material <> COALESCE(t.material, '')`,
      [taskId],
    );
    const files = new Set(chapterDocs(t.reads, t.docs).found.map((d) => d.name));
    return !!t.material && files.has(t.material) && others.some((o) => files.has(o.material) && chapterNumbers(o.title).join() === t.reads.join());
  }

  /**
   * The questions of a task, for the session and for counting what is still missing. A test over chapters takes the same
   * number from each; another task over chapters does too, but what one chapter lacks is made up from the rest. A task about
   * two subjects taught in different documents ("ER và chuẩn hoá") takes the same number from each of those documents.
   */
  private async choose(userId: string, taskId: number, t: TaskRow): Promise<{ rows: Picked[]; topics: string[]; chapters: Chapters | null; docIds?: number[] }> {
    const want = this.wantFor(t);
    const found = await this.chapterList(userId, taskId, t);
    if (!found?.found.length) {
      const split = found ? null : await this.pickBySubject(userId, taskId, t, want);
      if (split) return split;
      const { rows, topics } = await this.pickItems(userId, taskId, t, want);
      return { rows, topics, chapters: found && { list: [], missing: found.missing, test: false } };
    }
    const by = await this.pickByChapter(userId, taskId, t, found.found);
    const rows = by.rows.map((r): Picked => ({ ...r, bucket: 'today' }));
    if (t.test) return { rows, topics: [], chapters: { list: by.chapters, missing: found.missing, test: true } };
    if (rows.length < want) {
      const have = new Set(rows.map((r) => r.id));
      rows.push(...(await this.pickItems(userId, taskId, t, want)).rows.filter((r) => !have.has(r.id)).slice(0, want - rows.length));
    }
    return { rows, topics: [], chapters: { list: found.found.map((d) => ({ ...d, quota: 0, have: 0 })), missing: found.missing, test: false } };
  }

  /** The questions of a task about several subjects, each from the document that teaches it; null when one document is enough. */
  private async pickBySubject(userId: string, taskId: number, t: TaskRow, want: number): Promise<{ rows: Picked[]; topics: string[]; chapters: Chapters; docIds: number[] } | null> {
    const sections = await courseSections(this.db, userId, t.course);
    const among = chapterDocs(t.reads, t.docs).found.map((d) => d.name);
    const subjects = subjectsOf({ title: withoutChapters(t.title), material: t.material }, sections, among);
    if (!subjects.length) return null;
    const rows: Picked[] = [];
    const topics: string[] = [];
    const quotas = shares(want, subjects.length);
    for (const [i, s] of subjects.entries()) {
      const got = await this.pickItems(userId, taskId, t, quotas[i], { ...s, skip: rows.map((r) => r.id) });
      rows.push(...got.rows);
      topics.push(...got.topics.slice(0, 2));
    }
    if (rows.length < want) rows.push(...(await this.pickItems(userId, taskId, t, want - rows.length, { skip: rows.map((r) => r.id) })).rows);
    const list = subjects.map((s) => ({ n: 0, id: s.documentId, name: s.doc, quota: 0, have: 0 }));
    return { rows, topics: topics.slice(0, 4), chapters: { list, missing: [], test: false }, docIds: list.map((d) => d.id) };
  }

  /**
   * A test over several chapters: the same number of questions from each chapter's document, the student's own first, then
   * reviewed, then AI-generated, all mixed together. A chapter short of questions is not made up from another one: the missing
   * ones are written. Questions already answered for this task keep their place in the share and are not asked again.
   */
  private async pickByChapter(userId: string, taskId: number, t: TaskRow, docs: ChapterDoc[]): Promise<{ rows: ItemRow[]; chapters: QuizChapter[] }> {
    const answered = await this.db.query<{ id: number; doc: string | null; name: string | null }>(
      `SELECT DISTINCT q.id, COALESCE(q.place->>'documentId', q.source->>'documentId') AS doc, COALESCE(q.place->>'doc', q.source->>'doc') AS name
         FROM quiz_session s JOIN quiz_attempt a ON a.session_id = s.id JOIN quiz_item q ON q.id = a.item_id
        WHERE s.user_id = $1 AND s.task_id = $2 AND s.kind = 'end_of_session'`,
      [userId, taskId],
    );
    const rows: ItemRow[] = [];
    const chapters: QuizChapter[] = [];
    const quotas = chapterShares(this.wantFor(t), docs);
    for (const [i, d] of docs.entries()) {
      const done = answered.filter((a) => (a.doc ? a.doc === String(d.id) : a.name === d.name)).length;
      const got = await this.db.query<ItemRow>(
        `${ITEM_SELECT} FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id
          WHERE q.status = 'active' AND q.course_id = $2 AND (q.user_id IS NULL OR q.user_id = $1)
            AND (q.origin = 'provided' OR q.content_ref IS NOT NULL OR q.lang = (SELECT lang FROM app_user WHERE id = $1)) ${NOT_REPORTED}
            AND q.id NOT IN (SELECT quiz_item_id FROM retest_item WHERE user_id = $1 AND status = 'pending' AND quiz_item_id IS NOT NULL)
            AND NOT (q.id = ANY($3::int[]))
            AND (COALESCE(q.place->>'documentId', q.source->>'documentId') = $4::text
                 OR (COALESCE(q.place->>'documentId', q.source->>'documentId') IS NULL AND COALESCE(q.place->>'doc', q.source->>'doc') = $5::text))
          ORDER BY ${knownElsewhere('$6')}, CASE q.origin WHEN 'provided' THEN 0 WHEN 'reviewed' THEN 1 ELSE 2 END, md5(q.id::text || $6::text) LIMIT ${Math.max(0, quotas[i] - done)}`,
        [userId, t.course, [...answered.map((a) => a.id), ...rows.map((r) => r.id)], String(d.id), d.name, String(taskId)],
      );
      rows.push(...got);
      chapters.push({ ...d, quota: quotas[i], have: done + got.length });
    }
    const order = (r: ItemRow) => createHash('md5').update(`${r.id}:${taskId}`).digest('hex');
    rows.sort((a, b) => order(a).localeCompare(order(b)));
    return { rows, chapters };
  }

  /**
   * SES-02: a short task (< 60 min) → 10 questions, 60–120 → 15, longer → 20 (limited by what the bank and documents give).
   * A task that names a score ("16/20 câu") gets that many instead.
   */
  private countFor(minutes: number): number {
    return minutes < 60 ? 10 : minutes <= 120 ? 15 : 20;
  }

  /** `have` = questions of this task's course already usable now (the provided bank first), so only the rest is generated. */
  async taskInfo(userId: string, taskId: number): Promise<{ course: string; material: string | null; topicIds: number[]; count: number; have: number; chapters: QuizChapter[] | null; docIds: number[] }> {
    if (!Number.isInteger(taskId)) throw new BadRequestException('Thiếu nhiệm vụ.');
    const t = await this.courseOfTask(userId, taskId);
    const count = this.wantFor(t);
    const chosen = await this.choose(userId, taskId, t);
    const chapters = chosen.chapters?.test ? chosen.chapters.list : null;
    const have = chapters ? chapters.reduce((n, c) => n + c.have, 0) : chosen.rows.length;
    const topics = await this.db.query<{ topic_id: number }>('SELECT topic_id FROM task_topic WHERE task_id = $1 ORDER BY topic_id', [taskId]);
    return { course: t.course, material: t.material, topicIds: topics.map((r) => r.topic_id), count, have, chapters, docIds: chosen.docIds ?? [] };
  }

  /**
   * Questions for one task. When the task's topics are known (task_topic, found by retrieval over its title and output), they follow
   * the lesson: about 70% on today's topics and 30% reviewing topics of earlier finished tasks of the week (all of it on today's topics
   * when there is nothing to review), the ones last answered wrong first. Whatever is missing is filled from the rest of the course.
   * Questions of the course content (content_ref) belong to a section of a document: those of the sections the task is about
   * (found by the task's words, section-match.ts) count as today's lesson, then the closest other sections of the same
   * document; they are left out of a task about another document.
   * Within each part the student's own uploaded questions come first, then reviewed ones, then AI-generated ones; stable for a given task.
   * Questions waiting in the redo queue are left out.
   * `part` = one subject of the task (its words and its document), and the questions already chosen for the others.
   */
  private async pickItems(userId: string, taskId: number, task: TaskRow, count: number, part: { title?: string; documentId?: number; skip: number[] } = { skip: [] }): Promise<{ rows: Picked[]; topics: string[] }> {
    const { course } = task;
    const [t] = await this.db.query<{ plan_id: number; date: string; output: string | null; doc: number | null }>(
      `SELECT t.plan_id, t.date::text AS date, t.output, COALESCE((SELECT document_id FROM task_document WHERE task_id = t.id ORDER BY document_id LIMIT 1),
              (SELECT id FROM document WHERE owner_id IS NULL AND name = t.material ORDER BY id LIMIT 1)) AS doc FROM task t WHERE t.id = $1`,
      [taskId],
    );
    if (t && part.documentId !== undefined) t.doc = part.documentId;
    const todayTopics = await this.db.query<{ id: number; name: string }>(`SELECT tp.id, tp.name FROM task_topic tt JOIN topic tp ON tp.id = tt.topic_id WHERE tt.task_id = $1 ORDER BY tp.id`, [taskId]);
    const todayIds = todayTopics.map((r) => r.id);
    const ranked = rankSections({ title: part.title ?? task.title, output: part.title ? null : t?.output }, await courseSections(this.db, userId, course)).filter((s) => t?.doc == null || s.documentId === t.doc);
    const lesson = focusOf(ranked);
    // A weak match only shares a common word, so it does not decide which sections fill the quiz.
    const closest = ranked.length && ranked[0].score >= MIN_SCORE ? ranked.map((s) => s.title) : [];
    const earlier = todayIds.length
      ? (await this.db.query<{ topic_id: number }>(
          `SELECT DISTINCT tt.topic_id FROM task k JOIN task_topic tt ON tt.task_id = k.id
            WHERE k.plan_id = $1 AND k.date < $2::date AND k.status = 'done' AND NOT (tt.topic_id = ANY($3::int[]))`,
          [t.plan_id, t.date, todayIds],
        )).map((r) => r.topic_id)
      : [];
    // "Ôn chương 1, 2, 3, trừ chương 2": what is missing is not made up from the chapter left out.
    const leftOut = chapterDocs(excludedChapters(task.title), task.docs).found.map((d) => d.name);
    const picked: Picked[] = [];
    const take = async (bucket: Bucket, topics: number[] | null, limit: number, wrongFirst: boolean) => {
      if (limit < 1) return;
      const rows = await this.db.query<ItemRow>(
        `${ITEM_SELECT} FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id
          WHERE q.status = 'active' AND q.course_id = $3 AND (q.user_id IS NULL OR q.user_id = $1)
            AND (q.origin = 'provided' OR q.content_ref IS NOT NULL OR q.lang = (SELECT lang FROM app_user WHERE id = $1)) ${NOT_REPORTED}
            AND q.id NOT IN (SELECT quiz_item_id FROM retest_item WHERE user_id = $1 AND status = 'pending' AND quiz_item_id IS NOT NULL)
            AND NOT (q.id = ANY($4::int[]))
            AND ($5::int[] IS NULL
                 OR CASE WHEN q.content_ref IS NULL OR NOT $7 THEN (CASE WHEN q.origin = 'provided' THEN q.doc_topic_id ELSE q.topic_id END) = ANY($5::int[])
                         WHEN cardinality($8::text[]) > 0 THEN q.place->>'topic' = ANY($8::text[])
                         ELSE q.place->>'documentId' = $6::text END)
            AND (q.content_ref IS NULL OR $6::text IS NULL OR q.place->>'documentId' = $6::text) -- course content: only the lesson of the task's document
            AND COALESCE(COALESCE(q.place->>'doc', q.source->>'doc') <> ALL($10::text[]), TRUE)
          ORDER BY ${wrongFirst ? `((SELECT a.correct FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id WHERE a.item_id = q.id AND s.user_id = $1 ORDER BY a.created_at DESC LIMIT 1) IS FALSE) DESC,` : ''}
                   (COALESCE(q.place->>'documentId', q.source->>'documentId') = $6::text) DESC NULLS LAST,
                   ${knownElsewhere('$2')},
                   CASE q.origin WHEN 'provided' THEN 0 WHEN 'reviewed' THEN 1 ELSE 2 END,
                   ${bucket === 'other' ? `array_position($9::text[], q.place->>'topic') NULLS LAST,` : '($9::text[] IS NULL),'} md5(q.id::text || $2::text) LIMIT ${limit}`,
        [userId, String(taskId), course, [...part.skip, ...picked.map((p) => p.id)], topics, t?.doc == null ? null : String(t.doc), bucket === 'today', lesson, closest, leftOut],
      );
      for (const r of rows) picked.push({ ...r, bucket });
    };
    if (todayIds.length || lesson.length) {
      const quota = earlier.length ? Math.ceil(count * TODAY_SHARE) : count;
      await take('today', todayIds, quota, false);
      if (earlier.length) await take('earlier', earlier, count - picked.length, true);
    }
    await take('other', null, count - picked.length, false);
    return { rows: picked, topics: lesson.length ? lesson : todayTopics.map((r) => r.name) };
  }

  async itemsById(userId: string, ids: number[]): Promise<QuizItemOut[]> {
    const rows = await this.db.query<ItemRow>(
      `${ITEM_SELECT} FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id WHERE q.id = ANY($1) AND q.user_id = $2 ORDER BY q.id`,
      [ids, userId],
    );
    return rows.map(out);
  }

  /**
   * Redo items that block a new session today: pending, created on an earlier day, and not already redone today.
   * (An item answered wrong again today stays pending for tomorrow but does not block the rest of today.)
   */
  async blocking(userId: string, courseId: string): Promise<{ retestId: number; itemId: number; wrongCount: number }[]> {
    const day = today();
    const rows = await this.db.query<{ id: number; quiz_item_id: number; wrong_count: number }>(
      `SELECT ri.id, ri.quiz_item_id, ri.wrong_count FROM retest_item ri
        WHERE ri.user_id = $1 AND ri.course_id = $2 AND ri.kind = 'quiz' AND ri.status = 'pending' AND ri.blocks
          AND (ri.created_at ${VN})::date < $3::date
          AND (ri.skipped_on IS NULL OR ri.skipped_on < $3::date)
          AND NOT EXISTS (
            SELECT 1 FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id
             WHERE s.user_id = ri.user_id AND s.kind IN ('retest', 'practice') AND a.item_id = ri.quiz_item_id AND (s.started_at ${VN})::date >= $3::date)
        ORDER BY ri.created_at, ri.id`,
      [userId, courseId, day],
    );
    return rows.map((r) => ({ retestId: r.id, itemId: r.quiz_item_id, wrongCount: r.wrong_count }));
  }

  /** Throws 409 when the student still has wrong answers from an earlier day to redo. */
  async assertNoBlocking(userId: string, courseId: string): Promise<void> {
    const b = await this.blocking(userId, courseId);
    if (b.length) throw new ConflictException(`Bạn còn ${b.length} câu sai từ buổi trước cần làm lại trước khi học nội dung mới.`);
  }

  /**
   * SES-07 soft block: skip today's redo, but only with a reason (≥ 5 characters). The items stay in the queue and
   * block again from tomorrow; the reason is kept on each item for the weekly report.
   */
  async skipRetest(userId: string, body: { taskId?: unknown; reason?: unknown }) {
    const taskId = Number(body.taskId);
    if (!Number.isInteger(taskId)) throw new BadRequestException('Thiếu nhiệm vụ.');
    const reason = typeof body.reason === 'string' ? body.reason.trim().replace(/\s+/g, ' ').slice(0, 300) : '';
    if (reason.length < 5) throw new BadRequestException('Hãy ghi lý do bỏ qua (ít nhất 5 ký tự).');
    const { course } = await this.courseOfTask(userId, taskId);
    const b = await this.blocking(userId, course);
    if (!b.length) return { skipped: 0 };
    await this.db.query(`UPDATE retest_item SET skip_reason = $2, skipped_on = $3 WHERE id = ANY($1) AND user_id = $4`, [b.map((x) => x.retestId), reason, today(), userId]);
    return { skipped: b.length };
  }

  async retestItems(userId: string, taskId: number): Promise<{ items: QuizItemOut[] }> {
    const { course } = await this.courseOfTask(userId, taskId);
    const b = await this.blocking(userId, course);
    if (!b.length) return { items: [] };
    const rows = await this.db.query<ItemRow>(
      `${ITEM_SELECT}, ri.wrong_count FROM retest_item ri JOIN quiz_item q ON q.id = ri.quiz_item_id LEFT JOIN topic t ON t.id = q.topic_id
        WHERE ri.id = ANY($1) ORDER BY ri.created_at, ri.id`,
      [b.map((x) => x.retestId)],
    );
    return { items: rows.map(out) };
  }

  /**
   * Questions due for review today (spaced review, see review.ts), of one course or of all of them. One already answered
   * today is left out: it comes back on its next day.
   */
  async redoItems(userId: string, courseId: string | null): Promise<QuizItemOut[]> {
    const rows = await this.db.query<ItemRow>(
      `${ITEM_SELECT}, LEAST(rc.lapses, 3) AS wrong_count FROM review_card rc JOIN quiz_item q ON q.id = rc.item_id LEFT JOIN topic t ON t.id = q.topic_id
        WHERE rc.user_id = $1 AND ($2::text IS NULL OR rc.course_id = $2) AND NOT rc.done AND rc.due_on <= $3 AND q.status = 'active' ${NOT_REPORTED}
          AND NOT EXISTS (SELECT 1 FROM quiz_check c WHERE c.user_id = rc.user_id AND c.item_id = q.id AND c.day = $3::date AND c.choice IS NOT NULL)
        ORDER BY rc.due_on, rc.lapses DESC, rc.item_id LIMIT 10`,
      [userId, courseId, today()],
    );
    return rows.map(out);
  }

  /** New questions wait until today's reviews are done (at most 10 a day, so the student is never stuck on a long list). */
  /**
   * Practice from the student's own uploaded bank: questions never answered first, then the ones last answered wrong,
   * then the longest not seen; ties are broken at random so two rounds differ. A question already answered today waits until
   * tomorrow, because only the first answer of a day counts (an edited question is a new one).
   */
  async practiceBank(userId: string, courseId: string, count: number, chapter?: string): Promise<QuizItemOut[]> {
    const rows = await this.db.query<ItemRow>(
      `${ITEM_SELECT}
         FROM quiz_item q
         LEFT JOIN topic t ON t.id = q.topic_id
         LEFT JOIN quiz_attempt a ON a.item_id = q.id
        WHERE q.user_id = $1 AND q.course_id = $2 AND q.origin = 'provided' AND q.status = 'active' ${NOT_REPORTED}
          AND NOT EXISTS (SELECT 1 FROM quiz_check c WHERE c.user_id = $1 AND c.item_id = q.id AND c.day = $3::date AND c.choice IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM quiz_attempt x JOIN quiz_session s ON s.id = x.session_id WHERE s.user_id = $1 AND x.item_id = q.id
                            AND (x.created_at ${VN})::date = $3::date AND (q.edited_at IS NULL OR q.edited_at <= x.created_at))
          ${chapter === undefined ? '' : chapter === '' ? 'AND q.topic_id IS NULL' : 'AND t.name = $4'}
        GROUP BY q.id, t.name
        ORDER BY (COUNT(a.id) = 0) DESC, ((ARRAY_AGG(a.correct ORDER BY a.created_at DESC))[1] IS FALSE) DESC, MAX(a.created_at) ASC NULLS FIRST, random()
        LIMIT ${Math.max(1, Math.min(200, Math.floor(count)))}`,
      chapter ? [userId, courseId, today(), chapter] : [userId, courseId, today()],
    );
    return rows.map(out);
  }

  async assertReviewsDone(userId: string, courseId: string): Promise<void> {
    const due = await this.redoItems(userId, courseId);
    if (!due.length) return;
    const [r] = await this.db.query<{ n: string }>('SELECT COUNT(*) AS n FROM review_card WHERE user_id = $1 AND course_id = $2 AND last_on = $3', [userId, courseId, today()]);
    if (Number(r.n) < 10) throw new ConflictException(`Bạn còn ${due.length} câu từng sai đến hạn làm lại hôm nay. Hãy làm lại trước khi tạo câu hỏi mới.`);
  }

  /** Moves the review card of one answered question (see review.ts). */
  private async review(q: Tx, userId: string, course: string, itemId: number, correct: boolean): Promise<void> {
    const day = today();
    const [c] = await q<{ step: number; due_on: string; lapses: number; done: boolean }>('SELECT step, due_on, lapses, done FROM review_card WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
    const next = nextCard(c ? { step: c.step, due: c.due_on, lapses: c.lapses, done: c.done } : null, correct, day);
    if (!next) return;
    await q(
      `INSERT INTO review_card (user_id, item_id, course_id, step, due_on, lapses, done, last_on) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id, item_id) DO UPDATE SET step = $4, due_on = $5, lapses = $6, done = $7, last_on = $8`,
      [userId, itemId, course, next.step, next.due, next.lapses, next.done, day],
    );
  }

  /**
   * The end-of-session questions of the task's own course, stable for a given task. Empty when the course has none yet:
   * the screen then offers to write some from the student's documents (POST /study/quiz with taskId). Questions of
   * another course are never shown instead. `finished` is the saved result when this task's quiz was already done, and
   * `queued` counts the course's questions held back in the redo queue (so an empty list can be explained). `outside`: the task is
   * about something no document of the course teaches, so the questions are about other lessons and the screen asks first.
   */
  async sessionItems(userId: string, taskId: number): Promise<{ items: QuizItemOut[]; canGenerate: boolean; want: number; finished: FinishedResult[] | null; earlier: FinishedResult[] | null; chapters: Chapters | null; queued: number; focus: QuizFocus; goal: QuizGoal | null; outside: boolean; asked: number | null }> {
    const task = await this.courseOfTask(userId, taskId);
    const { course, goal } = task;
    const want = this.wantFor(task);
    // The chapters' documents are also listed for a task that only reads them (no share, nothing to write).
    const { rows, topics, chapters } = await this.choose(userId, taskId, task);
    const byChapter = chapters?.test ? chapters.list : null;
    const inBucket = (b: Bucket) => rows.filter((r) => r.bucket === b).length;
    const outside = await this.isOutside(userId, taskId, task);
    const focus: QuizFocus = topics.length && !outside ? { topics: topics.slice(0, 4), today: inBucket('today'), earlier: inBucket('earlier'), other: inBucket('other') } : null;
    // Fewer than wanted: the screen offers to write the missing ones from the task's document.
    const done = await this.finishedResults(userId, taskId, !!byChapter);
    const short = byChapter ? byChapter.some((c) => c.have < c.quota) : rows.length < want;
    // A chapter test submitted before all its questions were written goes on with the missing ones.
    const unfinished = !!byChapter && !!done && done.length < want && (rows.length > 0 || short);
    const docs = !short || outside
      ? []
      : await this.db.query(`SELECT 1 FROM document WHERE course_id = $2 AND status = 'indexed' AND kind <> 'own_work' AND (owner_id = $1 OR owner_id IS NULL) LIMIT 1`, [userId, course]);
    const [held] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM retest_item WHERE user_id = $1 AND course_id = $2 AND kind = 'quiz' AND status = 'pending'`, [userId, course]);
    return { items: rows.map(out), canGenerate: docs.length > 0, want, finished: unfinished ? null : done, earlier: unfinished ? done : null, chapters, queued: Number(held.n), focus, goal, outside, asked: !goal && (task.asked ?? 0) > MAX_TASK_QUESTIONS ? task.asked : null };
  }

  /** True for a task about a subject that neither the course's sections nor the search in its documents know. */
  private async isOutside(userId: string, taskId: number, t: TaskRow): Promise<boolean> {
    if (t.chapters.length || t.reads.length) return false;
    const sections = await courseSections(this.db, userId, t.course);
    const known = new Set(sections.map((s) => s.documentId));
    if (!t.docs.every((d) => known.has(d.id)) || !outsideCourse(t.title, sections)) return false; // a document nobody has split into topics may teach it
    return !(await this.db.query('SELECT 1 FROM task_topic WHERE task_id = $1 LIMIT 1', [taskId])).length;
  }

  /**
   * Results of the last finished end-of-session quiz of a task (`all`: of every part of it), or null.
   * The keys are safe to send: every question was answered.
   */
  private async finishedResults(userId: string, taskId: number, all: boolean): Promise<FinishedResult[] | null> {
    const rows = await this.db.query<ItemRow & { choice: number; correct: boolean; hint_used: boolean }>(
      `${ITEM_SELECT}, a.choice, a.correct, a.hint_used FROM quiz_attempt a
         JOIN quiz_item q ON q.id = a.item_id LEFT JOIN topic t ON t.id = q.topic_id
        WHERE a.session_id IN (SELECT id FROM quiz_session WHERE user_id = $1 AND task_id = $2 AND kind = 'end_of_session' ORDER BY id DESC ${all ? '' : 'LIMIT 1'})
        ORDER BY a.id`,
      [userId, taskId],
    );
    if (!rows.length) return null;
    return rows.map((r) => {
      const item = out(r);
      return {
        id: item.id,
        topic: item.topic,
        correct: r.correct,
        flagged: false,
        choice: r.choice,
        hintUsed: r.hint_used,
        review: { stem: item.stem, options: item.options, feedback: { choice: r.choice, correct: r.correct, key: r.key, ...explain(r, r.choice), source: r.source } },
      };
    });
  }

  /**
   * Lock in the answer to one question and return its feedback. The first choice of the day is kept: asking again
   * returns that same choice, so the key cannot be fished out before answering for real.
   */
  async check(userId: string, body: { itemId?: unknown; choice?: unknown }): Promise<QuizCheckOut> {
    const itemId = Number(body.itemId);
    const choice = Number(body.choice);
    if (!Number.isInteger(itemId) || !Number.isInteger(choice) || choice < 0 || choice > 4) throw new BadRequestException('Câu trả lời không hợp lệ.');
    const [item] = await this.db.query<{ n: number; key: number; why_correct: string | null; why_wrong: string[] | null; source: QuizSource | null }>(
      `SELECT key, why_correct, why_wrong, source, jsonb_array_length(options) AS n FROM quiz_item WHERE id = $1 AND status = 'active' AND (user_id IS NULL OR user_id = $2)`,
      [itemId, userId],
    );
    if (!item) throw new NotFoundException('Không tìm thấy câu hỏi.');
    if (choice >= item.n) throw new BadRequestException('Câu trả lời không hợp lệ.'); // a 4-option question has no E
    const day = today();
    await this.db.query(
      `INSERT INTO quiz_check (user_id, item_id, day, choice) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, item_id, day) DO UPDATE SET choice = EXCLUDED.choice WHERE quiz_check.choice IS NULL`, // emptied by an edit of the question
      [userId, itemId, day, choice],
    );
    const [locked] = await this.db.query<{ choice: number }>(`SELECT choice FROM quiz_check WHERE user_id = $1 AND item_id = $2 AND day = $3`, [userId, itemId, day]);
    const c = locked.choice;
    return {
      itemId: String(itemId),
      choice: c,
      correct: c === item.key,
      key: item.key,
      ...explain(item, c),
      locked: c !== choice,
      source: item.source,
    };
  }

  /**
   * Save a finished quiz. Correctness is recomputed here from the stored key, never taken from the browser.
   * kind 'end_of_session': wrong answers join the redo queue. kind 'retest': right → cleared, wrong → +1 (3rd wrong → escalated).
   */
  async finish(userId: string, body: { taskId?: unknown; kind?: unknown; answers?: unknown }) {
    const sentFor = Number(body.taskId);
    const kind = body.kind === 'retest' ? 'retest' : body.kind === 'end_of_session' ? 'end_of_session' : null;
    if (!Number.isInteger(sentFor) || !kind) throw new BadRequestException('Thiếu nhiệm vụ hoặc loại bài.');
    let answers = this.parseAnswers(body.answers);

    // Results kept in the browser while a new version of the plan was confirmed count for the task's copy in that version.
    const taskId = await this.currentTask(userId, sentFor);
    const { course } = await this.courseOfTask(userId, taskId);
    // "Save again" after a lost reply: the same answers are already stored, so they are returned instead of counted twice.
    const stored = (await this.alreadyStored(userId, taskId, kind, answers)) ?? (sentFor === taskId ? null : await this.alreadyStored(userId, sentFor, kind, answers));
    if (stored) return this.finished(userId, course, stored);
    // A new quiz is part of a new session, so it waits for the redo of earlier wrong answers.
    if (kind === 'end_of_session') await this.assertNoBlocking(userId, course);

    if (kind === 'retest') {
      const allowed = new Set((await this.blocking(userId, course)).map((b) => b.itemId));
      const gone = answers.filter((a) => !allowed.has(a.itemId)).map((a) => a.itemId);
      if (gone.length) {
        // A redo saved late: some questions were redone elsewhere meanwhile. That redo stands; only the rest is stored.
        const known = await this.db.query<{ quiz_item_id: number }>(
          `SELECT DISTINCT quiz_item_id FROM retest_item WHERE user_id = $1 AND course_id = $2 AND kind = 'quiz' AND quiz_item_id = ANY($3::int[])`,
          [userId, course, gone],
        );
        if (known.length !== gone.length) throw new BadRequestException('Có câu không nằm trong hàng đợi làm lại.');
        answers = answers.filter((a) => allowed.has(a.itemId));
        if (!answers.length) return this.finished(userId, course, []);
      }
    }
    const keyOf = await this.gradeKeys(userId, answers, course);

    const results = await this.db.tx(async (q) => {
      // One finish at a time per student, so two saves sent together do not both find nothing stored.
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`session:${userId}`]);
      const twice = await this.alreadyStored(userId, taskId, kind, answers, q); // on this connection: a second one per save empties the pool
      if (twice) return twice;
      const before = kind === 'end_of_session' ? await this.answeredBefore(q, userId, taskId, answers) : new Map<number, boolean>();
      const fresh = answers.filter((a) => !before.has(a.itemId));
      const res = [...before].map(([id, correct]) => ({ itemId: String(id), correct }));
      if (!fresh.length) return res;
      const [session] = await q<{ id: number }>(
        `INSERT INTO quiz_session (user_id, task_id, kind, planned_items, started_at, finished_at) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
        [userId, taskId, kind, fresh.length, appNow()],
      );
      for (const a of fresh) {
        const correct = keyOf.get(a.itemId) === a.choice;
        const [att] = await q<{ id: number }>(
          `INSERT INTO quiz_attempt (session_id, item_id, choice, correct, hint_used, seconds, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [session.id, a.itemId, a.choice, correct, a.hintUsed, a.seconds, appNow()],
        );
        res.push({ itemId: String(a.itemId), correct });
        await this.review(q, userId, course, a.itemId, correct);
        if (kind === 'end_of_session' && !correct) {
          const [open] = await q(`SELECT 1 FROM retest_item WHERE user_id = $1 AND quiz_item_id = $2 AND status = 'pending'`, [userId, a.itemId]);
          if (!open) {
            await q(
              `INSERT INTO retest_item (user_id, course_id, kind, quiz_item_id, first_quiz_attempt_id, wrong_count, status, created_at) VALUES ($1, $2, 'quiz', $3, $4, 1, 'pending', $5)`,
              [userId, course, a.itemId, att.id, appNow()],
            );
          }
        } else if (kind === 'retest') {
          if (correct) {
            await q(`UPDATE retest_item SET status = 'cleared' WHERE user_id = $1 AND quiz_item_id = $2 AND status = 'pending'`, [userId, a.itemId]);
          } else {
            await q(
              `UPDATE retest_item SET wrong_count = LEAST(wrong_count + 1, 3), status = CASE WHEN wrong_count + 1 >= 3 THEN 'escalated' ELSE status END
                WHERE user_id = $1 AND quiz_item_id = $2 AND status = 'pending'`,
              [userId, a.itemId],
            );
          }
        }
      }
      return res;
    });
    return this.finished(userId, course, results);
  }

  /** Questions of these answers already stored for this task's quiz: their first result stands. One edited since then is a new question. */
  private async answeredBefore(q: Tx, userId: string, taskId: number, answers: Answer[]): Promise<Map<number, boolean>> {
    const rows = await q<{ item_id: number; correct: boolean }>(
      `SELECT DISTINCT ON (a.item_id) a.item_id, a.correct FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id JOIN quiz_item i ON i.id = a.item_id
        WHERE s.user_id = $1 AND s.task_id = $2 AND s.kind = 'end_of_session' AND a.item_id = ANY($3::int[]) AND (i.edited_at IS NULL OR i.edited_at <= a.created_at)
        ORDER BY a.item_id, a.id DESC`,
      [userId, taskId, answers.map((a) => a.itemId)],
    );
    return new Map(rows.map((r) => [r.item_id, r.correct]));
  }

  /** The copy of a task in the version of the plan in use now; the task itself when there is none. */
  async currentTask(userId: string, taskId: number): Promise<number> {
    const [t] = await this.db.query<{ id: number }>(
      `WITH RECURSIVE copies AS (
         SELECT t.id, p.status FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2
         UNION SELECT n.id, p.status FROM copies c JOIN task n ON n.copied_from = c.id JOIN plan p ON p.id = n.plan_id)
       SELECT id FROM copies WHERE status = 'active' ORDER BY id DESC LIMIT 1`,
      [taskId, userId],
    );
    return t?.id ?? taskId;
  }

  /** Results already stored for this task with exactly these questions (a redo or a practice round: today); null when there are none. */
  private async alreadyStored(userId: string, taskId: number | null, kind: string, answers: Answer[], q: Tx = (sql, params) => this.db.query(sql, params)): Promise<{ itemId: string; correct: boolean }[] | null> {
    const ids = answers.map((a) => a.itemId).sort((a, b) => a - b);
    const rows = await q<{ item_id: number; correct: boolean }>(
      `SELECT a.item_id, a.correct FROM quiz_attempt a WHERE a.session_id = (
         SELECT s.id FROM quiz_session s JOIN quiz_attempt x ON x.session_id = s.id
          WHERE s.user_id = $1 AND s.task_id IS NOT DISTINCT FROM $2::int AND s.kind = $3 AND (s.kind = 'end_of_session' OR ((s.finished_at ${VN})::date = $4::date
            AND NOT EXISTS (SELECT 1 FROM quiz_attempt y JOIN quiz_item i ON i.id = y.item_id WHERE y.session_id = s.id AND i.edited_at > s.finished_at)))
          GROUP BY s.id HAVING array_agg(x.item_id ORDER BY x.item_id) = $5::int[] ORDER BY s.id DESC LIMIT 1)
       ORDER BY a.id`,
      [userId, taskId, kind, today(), ids],
    );
    return rows.length ? rows.map((r) => ({ itemId: String(r.item_id), correct: r.correct })) : null;
  }

  private async finished(userId: string, course: string, results: { itemId: string; correct: boolean }[]) {
    const [left] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM retest_item WHERE user_id = $1 AND course_id = $2 AND kind = 'quiz' AND status = 'pending'`, [userId, course]);
    return { results, correct: results.filter((r) => r.correct).length, wrong: results.filter((r) => !r.correct).length, pendingRedo: Number(left.n) };
  }

  private parseAnswers(raw: unknown): Answer[] {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 200) throw new BadRequestException('Cần từ 1 đến 200 câu trả lời.');
    const answers = (raw as { itemId?: unknown; choice?: unknown; hintUsed?: unknown; seconds?: unknown }[]).map((a) => ({
      itemId: Number(a?.itemId),
      choice: Number(a?.choice),
      hintUsed: a?.hintUsed === true,
      seconds: Number.isFinite(Number(a?.seconds)) ? Math.max(0, Math.min(3600, Math.round(Number(a.seconds)))) : null,
    }));
    if (answers.some((a) => !Number.isInteger(a.itemId) || !Number.isInteger(a.choice) || a.choice < 0 || a.choice > 4)) throw new BadRequestException('Câu trả lời không hợp lệ.');
    if (new Set(answers.map((a) => a.itemId)).size !== answers.length) throw new BadRequestException('Một câu không được trả lời hai lần.');
    return answers;
  }

  /** Answer keys of the questions (400 if one is missing). An answer locked in through check() today replaces what the browser sends now. */
  private async gradeKeys(userId: string, answers: Answer[], course?: string): Promise<Map<number, number>> {
    const keys = await this.db.query<{ id: number; key: number; n: number }>(
      `SELECT id, key, jsonb_array_length(options) AS n FROM quiz_item WHERE id = ANY($1) AND status = 'active' AND (user_id IS NULL OR user_id = $2) AND ($3::text IS NULL OR course_id = $3)`,
      [answers.map((a) => a.itemId), userId, course ?? null],
    );
    if (keys.length !== answers.length) throw new BadRequestException('Có câu hỏi không tồn tại.');
    const optionsOf = new Map(keys.map((k) => [k.id, k.n]));
    if (answers.some((a) => a.choice >= (optionsOf.get(a.itemId) ?? 4))) throw new BadRequestException('Câu trả lời không hợp lệ.');
    const lockedRows = await this.db.query<{ item_id: number; choice: number }>(
      `SELECT item_id, choice FROM quiz_check WHERE user_id = $1 AND day = $2 AND item_id = ANY($3) AND choice IS NOT NULL`,
      [userId, today(), answers.map((a) => a.itemId)],
    );
    const lockedOf = new Map(lockedRows.map((r) => [r.item_id, r.choice]));
    for (const a of answers) if (lockedOf.has(a.itemId)) a.choice = lockedOf.get(a.itemId)!;
    return new Map(keys.map((k) => [k.id, k.key]));
  }

  /**
   * Save a quiz taken on the Practice page (new questions or redo, possibly mixed). A wrong answer joins the redo list without
   * blocking the next study session. A question already on the list counts as redone only on a later day than the mistake:
   * right → cleared, wrong → +1 (3rd wrong → escalated).
   */
  async finishPractice(userId: string, courseId: string | null, raw: unknown) {
    const answers = this.parseAnswers(raw);
    const keyOf = await this.gradeKeys(userId, answers, courseId ?? undefined);
    const courses = await this.db.query<{ id: number; course_id: string }>('SELECT id, course_id FROM quiz_item WHERE id = ANY($1)', [answers.map((a) => a.itemId)]);
    const courseOf = new Map(courses.map((c) => [c.id, c.course_id]));
    const day = today();
    const results = await this.db.tx(async (q) => {
      // One finish at a time per student: a double click must not record the same answers twice.
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`practice:${userId}`]);
      const stored = await this.alreadyStored(userId, null, 'practice', answers, q); // sent again because the reply was lost
      if (stored) return stored;
      // Questions already saved today keep that result; the others are saved now. An edited question is a new one.
      const earlier = await q<{ item_id: number; correct: boolean }>(
        `SELECT DISTINCT ON (a.item_id) a.item_id, a.correct FROM quiz_attempt a JOIN quiz_session s ON s.id = a.session_id JOIN quiz_item i ON i.id = a.item_id
          WHERE s.user_id = $1 AND s.kind = 'practice' AND a.item_id = ANY($2) AND (a.created_at ${VN})::date = $3::date
            AND (i.edited_at IS NULL OR i.edited_at <= a.created_at) ORDER BY a.item_id, a.id DESC`,
        [userId, answers.map((a) => a.itemId), day],
      );
      const savedOf = new Map(earlier.map((e) => [e.item_id, e.correct]));
      const fresh = answers.filter((a) => !savedOf.has(a.itemId));
      const res = [...savedOf].map(([id, correct]) => ({ itemId: String(id), correct }));
      if (!fresh.length) return res; // all saved already, in other rounds
      const [session] = await q<{ id: number }>(
        `INSERT INTO quiz_session (user_id, task_id, kind, planned_items, started_at, finished_at) VALUES ($1, NULL, 'practice', $2, $3, $3) RETURNING id`,
        [userId, fresh.length, appNow()],
      );
      for (const a of fresh) {
        const correct = keyOf.get(a.itemId) === a.choice;
        const [att] = await q<{ id: number }>(
          `INSERT INTO quiz_attempt (session_id, item_id, choice, correct, hint_used, seconds, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [session.id, a.itemId, a.choice, correct, a.hintUsed, a.seconds, appNow()],
        );
        res.push({ itemId: String(a.itemId), correct });
        const course = courseOf.get(a.itemId)!;
        await this.review(q, userId, course, a.itemId, correct);
        const [open] = await q<{ id: number; earlier: boolean }>(
          `SELECT id, (created_at ${VN})::date < $3::date AS earlier FROM retest_item
            WHERE user_id = $1 AND quiz_item_id = $2 AND status IN ('pending', 'escalated') ORDER BY id DESC LIMIT 1`,
          [userId, a.itemId, day],
        );
        if (!open && !correct) {
          await q(
            `INSERT INTO retest_item (user_id, course_id, kind, quiz_item_id, first_quiz_attempt_id, wrong_count, status, created_at, blocks) VALUES ($1, $2, 'quiz', $3, $4, 1, 'pending', $5, FALSE)`,
            [userId, course, a.itemId, att.id, appNow()],
          );
        } else if (open?.earlier && correct) {
          await q(`UPDATE retest_item SET status = 'cleared' WHERE id = $1`, [open.id]);
        } else if (open?.earlier) {
          await q(`UPDATE retest_item SET wrong_count = LEAST(wrong_count + 1, 3), status = CASE WHEN wrong_count + 1 >= 3 THEN 'escalated' ELSE status END WHERE id = $1`, [open.id]);
        }
      }
      return res;
    });
    return { results, correct: results.filter((r) => r.correct).length, wrong: results.filter((r) => !r.correct).length };
  }

  /**
   * A question the student says is wrong. One the AI wrote for this student is switched off; one of the course or of their own
   * file stays for others (and in their list), is recorded in question_report and is not asked this student again.
   */
  async flag(userId: string, rawId: unknown): Promise<{ flagged: true }> {
    const id = Number(rawId);
    if (!Number.isInteger(id)) throw new BadRequestException('Thiếu câu hỏi.');
    const off = await this.db.query(`UPDATE quiz_item SET status = 'flagged' WHERE id = $1 AND user_id = $2 AND origin = 'generated' RETURNING id`, [id, userId]);
    if (!off.length) {
      const noted = await this.db.query(
        `INSERT INTO question_report (user_id, item_id, created_at)
         SELECT $2, q.id, $3 FROM quiz_item q JOIN course c ON c.id = q.course_id
          WHERE q.id = $1 AND (q.user_id = $2 OR (q.user_id IS NULL AND (c.owner_id IS NULL OR c.owner_id = $2)))
         ON CONFLICT (user_id, item_id) DO UPDATE SET created_at = EXCLUDED.created_at RETURNING item_id`,
        [id, userId, appNow()],
      );
      if (!noted.length) throw new NotFoundException('Không tìm thấy câu hỏi.');
    }
    await this.db.query(`DELETE FROM retest_item WHERE user_id = $1 AND quiz_item_id = $2 AND status <> 'cleared'`, [userId, id]);
    await this.db.query(`DELETE FROM review_card WHERE user_id = $1 AND item_id = $2`, [userId, id]);
    return { flagged: true };
  }
}
