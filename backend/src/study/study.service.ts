import { DUE_EXERCISES, MAX_SQL_REVIEWS } from '../quiz/review';
import { appNow, today } from '../common/dates';
import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DataService } from '../data/data.service';
import { DbService } from '../db/db.service';
import { AiQuotaService, overLimit, perDay } from '../llm/ai-quota.service';
import { aiFetch } from '../llm/ai-service';
import { Once } from '../common/once';
import { InsightsService, SKILLS } from '../insights/insights.service';
import { QuizItemOut, QuizService, QuizSource } from '../quiz/quiz.service';
import type { QueryResultRow } from 'pg';
import { BankParse, BankQuestion, BankRowError, MAX_BANK_CHARS, MAX_BANK_ROWS, MAX_PROVIDED_PER_COURSE, checkReviewed, parseBank, parseBankLines, chapterFromLabel } from './question-bank';

/** Documents used in one quiz: each new one needs one LLM call to find its topics. */
const MAX_DOCS = 5;
const SCAN_MAX_FILES = 6;
const SCAN_MAX_B64 = 14_000_000; // per file, base64 characters (a 10 MB scanned PDF; photos are shrunk by the browser first)
const SCAN_MAX_TOTAL_B64 = 24_000_000;

/** Texts per call to /study/place (ai-service accepts 40). */
const PLACE_BATCH = 40;
/** Placements running right now ("user:course"), so a second upload does not start a second run. True = questions were added or changed meanwhile. */
const placing = new Map<string, boolean>();
type PlaceHit = { chunk: string; doc: string; pages: string; score: number };

type Llm = { model: string; tokensIn: number; tokensOut: number; costUsd: number };
const PRACTICE_MAX = 200; // one round: the most answers a session accepts
type ChapterPlan = { mode: 'number' | 'name' | 'none'; name: string | null };
type Doc = { id: number; name: string };
type Generated = {
  topic: string;
  skill: string;
  stem: string;
  options: string[];
  key: number;
  hint: string;
  whyCorrect: string;
  whyWrong: string[];
  source: { doc: string; pages: string; page: number | null; quote: string };
};

export type EvidenceOut = { verdict: 'supports' | 'contradicts' | 'none' | 'no_documents'; explanation: string; source: QuizSource | null };

const topicKey = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Practice from the student's documents: topics of each document, generated quizzes, and progress by topic. */
/** Documents split into topics before a roadmap or plan is written, and how long that may hold it up. */
const LEARN_DOCS = 4;
const LEARN_WAIT_MS = 45_000;

/** The lines ai-service read from a file; an answer without them is a failed read, not an empty file. */
function linesOf(got: { lines?: unknown } | null): string[] {
  if (!Array.isArray(got?.lines)) throw new BadGatewayException('AI chưa đọc được file này. Bạn thử lại nhé.');
  return got.lines.filter((l): l is string => typeof l === 'string');
}

@Injectable()
export class StudyService {
  private readonly logger = new Logger('StudyService');
  private readonly once = new Once();

  constructor(
    private readonly db: DbService,
    private readonly data: DataService,
    private readonly quiz: QuizService,
    private readonly insights: InsightsService,
    private readonly quota: AiQuotaService,
  ) {}

  /* ---------------- Overview ---------------- */

  async overview(uid: string, courseId?: string) {
    const course = await this.data.resolveCourse(uid, courseId);
    const [docs, insights, redo, used, [sql]] = await Promise.all([
      this.docs(uid, course),
      this.insights.analyze(uid, course),
      this.quiz.redoItems(uid, course),
      this.usedToday(uid),
      this.db.query<{ n: number }>(`SELECT COUNT(*)::int AS n ${DUE_EXERCISES}`, [uid, today()]),
    ]);
    const mapped = await this.db.query<{ document_id: number; topics: string }>(
      'SELECT document_id, COUNT(*) AS topics FROM topic_source WHERE user_id = $1 GROUP BY document_id',
      [uid],
    );
    const byDoc = new Map(mapped.map((m) => [m.document_id, Number(m.topics)]));
    return {
      course,
      documents: docs.map((d) => ({ id: d.id, name: d.name, topics: byDoc.get(d.id) ?? 0 })),
      insights,
      redo: redo.length,
      redoSql: Math.min(sql.n, MAX_SQL_REVIEWS),
      quota: { used, max: perDay('quiz_generate') },
      maxDocuments: MAX_DOCS,
      provided: await this.providedCount(uid, course),
      chapters: await this.bankChapters(uid, course),
      placement: await this.placementCounts(uid, course),
    };
  }

  /* ---------------- Question bank uploaded by the student ---------------- */

  /**
   * Saves the questions of an uploaded CSV/JSON file as the student's own (origin 'provided', never shown to others).
   * Valid rows are saved even when other rows are wrong; the wrong ones come back with their row number.
   */
  async uploadBank(uid: string, body: { course?: unknown; filename?: unknown; content?: unknown; contentB64?: unknown; chapterMode?: unknown; chapterName?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const filename = typeof body.filename === 'string' ? body.filename : '';
    let parsed: BankParse;
    let text = false; // read from a document template: errors name the question number, not a row
    if (/\.(pdf|docx)$/i.test(filename)) {
      // PDF/DOCX: ai-service only extracts the lines (no LLM); the questions are read here by the template.
      if (typeof body.contentB64 !== 'string' || !body.contentB64) throw new BadRequestException('Chưa có nội dung file.');
      const got = await this.ai<{ lines: string[]; warnings: string[] }>(uid, 'bank_text', '/study/text', { filename, content_b64: body.contentB64 });
      parsed = parseBankLines(linesOf(got));
      text = true;
    } else {
      if (typeof body.content !== 'string' || !body.content.trim()) throw new BadRequestException('Chưa có nội dung file.');
      if (/\.txt$/i.test(filename)) {
        if (body.content.length > MAX_BANK_CHARS) throw new BadRequestException('File lớn hơn 1 MB.');
        parsed = parseBankLines(body.content.split(/\r?\n/));
        text = true;
      } else parsed = parseBank(body.content, filename);
    }
    return this.saveQuestions(uid, course, parsed.questions, parsed.errors, text, this.chapterPlan(body));
  }

  /**
   * Reads photos or a scanned PDF of a question bank and returns what it found, saving nothing: the student checks the
   * questions on screen first (POST bank/save). The model only copies the text; answers it was not shown are never guessed.
   * body: { course, files: [{ filename, contentB64 }] }
   */
  async scanBank(uid: string, body: { course?: unknown; files?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const files = Array.isArray(body.files) ? body.files : [];
    if (!files.length) throw new BadRequestException('Chưa chọn ảnh hoặc file quét.');
    if (files.length > SCAN_MAX_FILES) throw new BadRequestException(`Mỗi lần quét tối đa ${SCAN_MAX_FILES} ảnh.`);
    const sent = files.map((f: { filename?: unknown; contentB64?: unknown }) => {
      if (typeof f?.filename !== 'string' || typeof f?.contentB64 !== 'string' || !f.contentB64) throw new BadRequestException('Có file không có nội dung.');
      if (f.contentB64.length > SCAN_MAX_B64) throw new BadRequestException(`${f.filename.slice(0, 80)} quá lớn.`);
      return { filename: f.filename.slice(0, 255), content_b64: f.contentB64 };
    });
    if (sent.reduce((n, f) => n + f.content_b64.length, 0) > SCAN_MAX_TOTAL_B64) throw new BadRequestException('Các file quá lớn so với một lần quét. Hãy quét ít ảnh hơn.');
    const [used] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM llm_call_log WHERE user_id = $1 AND purpose = 'bank_ocr' AND created_at > now() - interval '24 hours'`, [uid]);
    const got = await this.ai<{ lines: string[]; warnings: string[] }>(uid, 'bank_ocr', '/study/ocr', { files: sent });
    const parsed = parseBankLines(linesOf(got));
    if (parsed.questions.length > MAX_BANK_ROWS) throw new BadRequestException(`Đọc được hơn ${MAX_BANK_ROWS} câu; hãy quét từng phần nhỏ hơn.`);
    const have = await this.db.query<{ stem: string }>(`SELECT stem FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired'`, [uid, course]);
    const stems = new Set(have.map((h) => topicKey(h.stem)));
    return {
      questions: parsed.questions.map((q) => ({ ...q, duplicate: stems.has(topicKey(q.stem)) })),
      errors: parsed.errors.map((e) => ({ row: 0, message: e.row > 0 && !/^Câu \d+/.test(e.message) ? `Câu ${e.row}: ${e.message}` : e.message })).slice(0, 50),
      warnings: Array.isArray(got.warnings) ? got.warnings : [],
      scansLeft: Math.max(0, perDay('bank_ocr') - Number(used.n) - 1),
    };
  }

  /** Saves the questions the student confirmed after a scan. Every question is checked again: the browser is not trusted. */
  async saveScanned(uid: string, body: { course?: unknown; questions?: unknown; chapterMode?: unknown; chapterName?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const list = Array.isArray(body.questions) ? body.questions : [];
    if (!list.length) throw new BadRequestException('Chưa có câu nào để lưu.');
    if (list.length > MAX_BANK_ROWS) throw new BadRequestException(`Mỗi lần lưu tối đa ${MAX_BANK_ROWS} câu.`);
    const questions: (BankQuestion & { row: number; label?: string })[] = [];
    const errors: BankRowError[] = [];
    list.forEach((raw, i) => {
      const q = checkReviewed(raw);
      if (typeof q === 'string') errors.push({ row: 0, message: `Câu ${i + 1}: ${q}` });
      else questions.push({ ...q, row: i + 1, label: typeof (raw as { label?: unknown })?.label === 'string' ? (raw as { label: string }).label.slice(0, 12) : undefined });
    });
    return this.saveQuestions(uid, course, questions, errors, true, this.chapterPlan(body));
  }

  private async saveQuestions(uid: string, course: string, questions: (BankQuestion & { row: number; label?: string })[], errors: BankRowError[], text: boolean, plan: ChapterPlan = { mode: 'none', name: null }) {
    const parsed = { questions, errors };
    const err = (row: number | string, message: string) => (text ? { row: 0, message: `Câu ${row}: ${message}` } : { row: Number(row), message });
    const added = await this.db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`bank:${uid}`]);
      const have = await q<{ stem: string }>(`SELECT stem FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired'`, [uid, course]);
      const stems = new Set(have.map((h) => topicKey(h.stem)));
      let room = MAX_PROVIDED_PER_COURSE - have.length;
      let n = 0;
      for (const it of parsed.questions) {
        if (stems.has(topicKey(it.stem))) {
          parsed.errors.push(err(it.label ?? it.row, 'Câu này đã có trong bộ câu hỏi của bạn.'));
          continue;
        }
        if (room <= 0) {
          parsed.errors.push(err(it.label ?? it.row, `Mỗi môn lưu tối đa ${MAX_PROVIDED_PER_COURSE} câu của bạn.`));
          continue;
        }
        // A topic named in the file wins; otherwise the student's choice: the chapter from the number ("2.5" → Chương 2), one name for all, or none.
        const chapter = it.topic ?? (plan.mode === 'number' ? chapterFromLabel(it.label) : plan.mode === 'name' ? plan.name : null);
        await q(
          `INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key, hint, why_correct, why_wrong, status)
           VALUES ($1, $2, $3, 'provided', $4, $5, $6, $7, $8, $9, 'active')`,
          [uid, course, chapter ? await this.topicId(q, uid, course, chapter) : null, it.stem, JSON.stringify(it.options), it.key, it.hint, it.whyCorrect, it.whyWrong ? JSON.stringify(it.whyWrong) : null],
        );
        stems.add(topicKey(it.stem));
        room--;
        n++;
      }
      return n;
    });
    parsed.errors.sort((a, b) => a.row - b.row);
    if (added > 0) this.placeInBackground(uid, course);
    return { added, rejected: parsed.errors.length, errors: parsed.errors.slice(0, 50), total: await this.providedCount(uid, course) };
  }

  /** How the student wants new questions grouped: chapterMode 'number' | 'name' (+ chapterName) | 'none'. */
  private chapterPlan(body: { chapterMode?: unknown; chapterName?: unknown }): ChapterPlan {
    const mode = body.chapterMode === undefined || body.chapterMode === null ? 'none' : body.chapterMode;
    if (mode !== 'number' && mode !== 'name' && mode !== 'none') throw new BadRequestException('Cách phân chương không hợp lệ.');
    if (mode !== 'name') return { mode, name: null };
    const name = this.chapterName(body.chapterName);
    if (!name) throw new BadRequestException('Hãy nhập tên chương.');
    return { mode, name };
  }

  private chapterName(v: unknown): string | null {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw new BadRequestException('Tên chương không hợp lệ.');
    const name = v.replace(/\s+/g, ' ').trim();
    if (name.length > 60) throw new BadRequestException('Tên chương tối đa 60 ký tự.');
    return name || null;
  }

  /** The student's topic of that name for the course (a chapter is a topic of their own), created if missing. */
  private async topicId(q: <R extends QueryResultRow>(sql: string, params?: unknown[]) => Promise<R[]>, uid: string, course: string, name: string): Promise<number> {
    const rows = await q<{ id: number; name: string }>('SELECT id, name FROM topic WHERE course_id = $1 AND (owner_id IS NULL OR owner_id = $2) ORDER BY (owner_id IS NULL), id', [course, uid]);
    const found = rows.find((t) => topicKey(t.name) === topicKey(name));
    if (found) return found.id;
    const [row] = await q<{ id: number }>(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ($1, $2, $3, 'confirmed') RETURNING id`, [course, uid, name]);
    return row.id;
  }

  /** Chapters of the uploaded bank with their question counts (name null = no chapter). */
  private async bankChapters(uid: string, course: string): Promise<{ name: string | null; n: number }[]> {
    const rows = await this.db.query<{ name: string | null; n: string }>(
      `SELECT t.name, COUNT(*) AS n FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id
        WHERE q.user_id = $1 AND q.course_id = $2 AND q.origin = 'provided' AND q.status <> 'retired' GROUP BY t.name ORDER BY (t.name IS NULL), t.name`,
      [uid, course],
    );
    const num = (n: string | null) => Number(/\d+/.exec(n ?? '')?.[0] ?? Infinity);
    return rows.map((r) => ({ name: r.name, n: Number(r.n) })).sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : num(a.name) - num(b.name) || a.name.localeCompare(b.name, 'vi')));
  }

  /** Puts every question that has no chapter into one chapter (for questions uploaded before chapters existed). */
  async setChapterForUnassigned(uid: string, body: { course?: unknown; chapterName?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const name = this.chapterName(body.chapterName);
    if (!name) throw new BadRequestException('Hãy nhập tên chương.');
    const changed = await this.db.tx(async (q) => {
      const id = await this.topicId(q, uid, course, name);
      const r = await q(`UPDATE quiz_item SET topic_id = $3 WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired' AND topic_id IS NULL RETURNING id`, [uid, course, id]);
      return r.length;
    });
    return { changed, chapters: await this.bankChapters(uid, course) };
  }

  /** Removes every question the student uploaded for a course (their answers to them go with them). */
  async deleteBank(uid: string, courseId?: string) {
    const course = await this.data.resolveCourse(uid, courseId);
    const gone = await this.db.query(`DELETE FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' RETURNING id`, [uid, course]);
    return { deleted: gone.length, total: 0 };
  }

  /** The student's own questions of a course, with how they did on each. The key is included: these are the student's own uploads. */
  async listBank(uid: string, courseId?: string) {
    const course = await this.data.resolveCourse(uid, courseId);
    const rows = await this.db.query<{ id: number; stem: string; options: string[]; key: number; topic: string | null; doc_topic: string | null; place: { doc: string; pages: string } | null; placed_at: Date | null; attempts: string; correct: string; last_ok: boolean | null }>(
      `SELECT q.id, q.stem, q.options, q.key, t.name AS topic, dt.name AS doc_topic, q.place, q.placed_at, COUNT(a.id) AS attempts, COUNT(a.id) FILTER (WHERE a.correct) AS correct,
              (ARRAY_AGG(a.correct ORDER BY a.created_at DESC))[1] AS last_ok
         FROM quiz_item q LEFT JOIN topic t ON t.id = q.topic_id LEFT JOIN topic dt ON dt.id = q.doc_topic_id LEFT JOIN quiz_attempt a ON a.item_id = q.id
        WHERE q.user_id = $1 AND q.course_id = $2 AND q.origin = 'provided' AND q.status <> 'retired'
        GROUP BY q.id, t.name, dt.name ORDER BY q.id LIMIT ${MAX_PROVIDED_PER_COURSE}`,
      [uid, course],
    );
    return { chapters: await this.bankChapters(uid, course), items: rows.map((r) => ({ id: r.id, stem: r.stem, options: r.options, key: r.key, topic: r.topic, docTopic: r.doc_topic, place: r.place ? { doc: r.place.doc, pages: r.place.pages } : null, placed: r.placed_at !== null, attempts: Number(r.attempts), correct: Number(r.correct), lastCorrect: r.last_ok })) };
  }

  /** Practice round from the uploaded bank (any number of questions, or all of them). Like new AI questions, it waits until today's reviews are done. */
  async practiceBank(uid: string, body: { course?: unknown; count?: unknown; chapter?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    // A number of questions (1–200), or 'all' for every question of the selection.
    const count = body.count === undefined ? 5 : body.count === 'all' ? PRACTICE_MAX : Number(body.count);
    if (!Number.isInteger(count) || count < 1 || count > PRACTICE_MAX) throw new BadRequestException(`Số câu phải từ 1 đến ${PRACTICE_MAX}.`);
    if ((await this.providedCount(uid, course)) === 0) throw new BadRequestException('Bộ câu hỏi của bạn đang trống. Hãy tải file lên trước.');
    await this.quiz.assertReviewsDone(uid, course);
    // One chapter (its name), questions without a chapter ('' ), or all of them (absent).
    const chapter = body.chapter === undefined || body.chapter === null ? undefined : typeof body.chapter === 'string' ? body.chapter.trim() : (() => { throw new BadRequestException('Chương không hợp lệ.'); })();
    const items = await this.quiz.practiceBank(uid, course, count, chapter);
    if (!items.length) {
      const some = (await this.bankChapters(uid, course)).some((c) => c.n > 0 && (chapter === undefined || (c.name ?? '') === chapter));
      throw new BadRequestException(some ? 'Hôm nay bạn đã làm hết các câu này. Mai quay lại luyện tiếp, hoặc chọn chương khác.' : 'Chương này chưa có câu nào.');
    }
    return { items, requested: body.count === 'all' ? items.length : count };
  }

  /** Edit one uploaded question (text, options, correct option). Checked like an upload; it may not duplicate another of the student's questions. */
  async updateBankItem(uid: string, id: number, body: { stem?: unknown; options?: unknown; key?: unknown; chapter?: unknown }) {
    const [row] = await this.db.query<{ course_id: string; stem: string; options: string[]; key: number }>(`SELECT course_id, stem, options, key FROM quiz_item WHERE id = $1 AND user_id = $2 AND origin = 'provided' AND status <> 'retired'`, [id, uid]);
    if (!row) throw new NotFoundException('Không tìm thấy câu hỏi.');
    const q = checkReviewed({ stem: body.stem, options: body.options, key: body.key });
    if (typeof q === 'string') throw new BadRequestException(q);
    const others = await this.db.query<{ stem: string }>(`SELECT stem FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired' AND id <> $3`, [uid, row.course_id, id]);
    if (others.some((o) => topicKey(o.stem) === topicKey(q.stem))) throw new BadRequestException('Câu này đã có trong bộ câu hỏi của bạn.');
    // The old explanations belong to the old wording and options, so they are dropped.
    // chapter: absent = unchanged, '' or null = none, text = that chapter.
    const chapter = body.chapter === undefined ? undefined : this.chapterName(body.chapter);
    const changed = q.stem !== row.stem || q.key !== row.key || JSON.stringify(q.options) !== JSON.stringify(row.options);
    await this.db.tx(async (t) => {
      const topic = chapter === undefined ? undefined : chapter ? await this.topicId(t, uid, row.course_id, chapter) : null;
      await t(`UPDATE quiz_item SET stem = $3, options = $4, key = $5, why_correct = NULL, why_wrong = NULL, source = NULL, doc_topic_id = NULL, place = NULL, placed_at = NULL${topic === undefined ? '' : ', topic_id = $6'} WHERE id = $1 AND user_id = $2`, [id, uid, q.stem, JSON.stringify(q.options), q.key, ...(topic === undefined ? [] : [topic])]);
      if (!changed) return;
      // An answer given today was to the old question: it no longer counts as the locked one (see schema.sql).
      await t('UPDATE quiz_item SET edited_at = $2 WHERE id = $1', [id, appNow()]);
      await t('UPDATE quiz_check SET choice = NULL WHERE user_id = $1 AND item_id = $2 AND day = $3', [uid, id, today()]);
      await t('DELETE FROM question_report WHERE user_id = $1 AND item_id = $2', [uid, id]); // reported as wrong, now corrected
    });
    this.placeInBackground(uid, row.course_id); // the new wording may belong somewhere else
    return { id, stem: q.stem, options: q.options, key: q.key };
  }

  async deleteBankItem(uid: string, id: number) {
    const gone = await this.db.query<{ course_id: string }>(`DELETE FROM quiz_item WHERE id = $1 AND user_id = $2 AND origin = 'provided' RETURNING course_id`, [id, uid]);
    if (!gone.length) throw new NotFoundException('Không tìm thấy câu hỏi.');
    return { deleted: 1, total: await this.providedCount(uid, gone[0].course_id) };
  }

  private async providedCount(uid: string, course: string): Promise<number> {
    const [r] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired'`, [uid, course]);
    return Number(r.n);
  }

  docs(uid: string, course: string): Promise<Doc[]> {
    return this.db.query<Doc>(
      `SELECT id, name FROM document WHERE course_id = $2 AND status = 'indexed' AND kind <> 'own_work' AND (owner_id = $1 OR owner_id IS NULL)
        ORDER BY (owner_id IS NULL), id`,
      [uid, course],
    );
  }

  private async usedToday(uid: string): Promise<number> {
    const [r] = await this.db.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM llm_call_log WHERE user_id = $1 AND purpose = 'quiz_generate' AND created_at > now() - interval '24 hours'`,
      [uid],
    );
    return Number(r.n);
  }

  /* ---------------- Placing questions in the documents ---------------- */

  /** Asks ai-service where each text is taught (retrieval over the student's documents, no LLM); one list of passages per text, best first. */
  private async placeTexts(uid: string, course: string, items: { text: string; doc?: string | null }[], top: number): Promise<PlaceHit[][]> {
    const out: PlaceHit[][] = [];
    for (let i = 0; i < items.length; i += PLACE_BATCH) {
      const r = await this.ai<{ places: PlaceHit[][] }>(
        uid,
        'bank_place',
        '/study/place',
        { owner: uid, course, items: items.slice(i, i + PLACE_BATCH).map((it) => ({ text: it.text, ...(it.doc ? { doc: it.doc } : {}) })), top },
        'xếp được câu hỏi vào tài liệu',
      );
      out.push(...r.places);
    }
    return out;
  }

  /** The document whose passage is closest to each text; null when nothing in the course is close (retrieval, no LLM). */
  async closestDocuments(uid: string, course: string, texts: string[]): Promise<({ doc: string; score: number } | null)[]> {
    const hits = await this.placeTexts(uid, course, texts.map((t) => ({ text: t.replace(/\s+/g, ' ').trim().slice(0, 500) })), 1);
    return hits.map((h) => h[0] ?? null);
  }

  /** The topics of a document that contain a passage, the narrowest first. */
  private topicsOfChunk(uid: string, documentId: number, chunk: string): Promise<{ id: number; name: string }[]> {
    return this.db.query<{ id: number; name: string }>(
      `SELECT t.id, t.name FROM topic_source ts JOIN topic t ON t.id = ts.topic_id
        WHERE ts.user_id = $1 AND ts.document_id = $2 AND $3 = ANY(ts.chunk_ids) ORDER BY cardinality(ts.chunk_ids), t.id`,
      [uid, documentId, chunk],
    );
  }

  /** Several topics contain the passage: the one whose name is closest to the question (vectors, no LLM); the narrowest if ai-service cannot say. */
  private async closestTopics(uid: string, texts: string[], candidates: { id: number; name: string }[][]): Promise<number[]> {
    const out = candidates.map((c) => c[0].id);
    const idx = candidates.map((c, i) => (c.length > 1 ? i : -1)).filter((i) => i >= 0);
    for (let s = 0; s < idx.length; s += PLACE_BATCH) {
      const part = idx.slice(s, s + PLACE_BATCH);
      try {
        const r = await this.ai<{ picks: number[] }>(uid, 'bank_topic', '/study/topic', { items: part.map((i) => ({ text: texts[i], topics: candidates[i].slice(0, 20).map((c) => c.name) })) }, 'chọn được chủ đề');
        part.forEach((i, k) => {
          const c = candidates[i][r.picks[k]];
          if (c) out[i] = c.id;
        });
      } catch (e) {
        this.logger.warn(`topic pick: ${(e as Error).message}`); // the narrowest topic stays
      }
    }
    return out;
  }

  /**
   * Finds, for every uploaded question not looked at yet, the passage of the student's documents it belongs to and that passage's topic.
   * Nothing is guessed: a question whose best passage is not clearly about it stays "not placed". The student's own chapter label is not touched.
   */
  private async placePending(uid: string, course: string, docs: Doc[]): Promise<void> {
    const rows = await this.db.query<{ id: number; stem: string; options: string[]; key: number }>(
      `SELECT id, stem, options, key FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired' AND placed_at IS NULL ORDER BY id LIMIT ${MAX_PROVIDED_PER_COURSE}`,
      [uid, course],
    );
    if (!rows.length) return;
    // The right answer is part of the query: many stems ("Đặc điểm của …:") say little on their own (same as /study/evidence).
    const texts = rows.map((r) => `${r.stem} ${r.options[r.key] ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, 500));
    const hits = await this.placeTexts(uid, course, texts.map((text) => ({ text })), 1);
    const courseName = await this.courseName(course);
    const ready = new Set<number>();
    // Each found passage and the topics that contain it; the topics of a document are found once per student.
    const found: ({ doc: Doc; hit: PlaceHit; topics: { id: number; name: string }[] } | null)[] = [];
    for (const [i] of rows.entries()) {
      const hit = hits[i]?.[0];
      const doc = hit ? docs.find((d) => d.name === hit.doc) : undefined;
      if (!hit || !doc) {
        found.push(null);
        continue;
      }
      if (!ready.has(doc.id)) {
        await this.ensureTopics(uid, course, courseName, doc);
        ready.add(doc.id);
      }
      found.push({ doc, hit, topics: await this.topicsOfChunk(uid, doc.id, hit.chunk) });
    }
    const withTopic = found.map((f, i) => (f && f.topics.length ? i : -1)).filter((i) => i >= 0);
    const chosen = new Map<number, number>();
    (await this.closestTopics(uid, withTopic.map((i) => texts[i]), withTopic.map((i) => found[i]!.topics))).forEach((id, k) => chosen.set(withTopic[k], id));
    for (const [i, r] of rows.entries()) {
      const f = found[i];
      const topic = chosen.get(i) ?? null;
      const place = f ? { documentId: f.doc.id, doc: f.doc.name, pages: f.hit.pages, chunk: f.hit.chunk, score: f.hit.score, topic: f.topics.find((c) => c.id === topic)?.name ?? null } : null;
      // Not saved when the question was edited while it was being placed.
      await this.db.query(`UPDATE quiz_item SET doc_topic_id = $3, place = $4, placed_at = now() WHERE id = $1 AND user_id = $2 AND stem = $5 AND key = $6 AND options = $7::jsonb`, [r.id, uid, topic, place ? JSON.stringify(place) : null, r.stem, r.key, JSON.stringify(r.options)]);
    }
  }

  /** Places the waiting questions, and goes round again as long as questions were added or changed during the last round. */
  private async placeAll(uid: string, course: string): Promise<void> {
    const key = `${uid}:${course}`;
    try {
      for (;;) {
        placing.set(key, false);
        let failed: Error | null = null;
        try {
          const docs = await this.docs(uid, course);
          if (docs.length) await this.placePending(uid, course, docs);
        } catch (e) {
          failed = e as Error;
        }
        if (placing.get(key)) continue;
        if (failed) throw failed;
        return;
      }
    } finally {
      placing.delete(key);
    }
  }

  /** After an upload or an edit: places the new questions without making the student wait. A failure is only logged; the button does it again. */
  private placeInBackground(uid: string, course: string): void {
    const key = `${uid}:${course}`;
    if (placing.has(key)) {
      placing.set(key, true); // the run has already read its questions: it looks again when it is done
      return;
    }
    this.placeAll(uid, course).catch((e: Error) => this.logger.warn(`place ${course}: ${e.message}`));
  }

  private async placementCounts(uid: string, course: string) {
    const [r] = await this.db.query<{ total: string; placed: string; pending: string }>(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE place IS NOT NULL) AS placed, COUNT(*) FILTER (WHERE placed_at IS NULL) AS pending
         FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND origin = 'provided' AND status <> 'retired'`,
      [uid, course],
    );
    return { total: Number(r.total), placed: Number(r.placed), pending: Number(r.pending), running: placing.has(`${uid}:${course}`) };
  }

  /** "Xếp theo tài liệu": places the questions not placed yet, or all of them again (`again`). Waits for the result. */
  async placeBank(uid: string, body: { course?: unknown; again?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const docs = await this.docs(uid, course);
    if (!docs.length) throw new BadRequestException('Môn này chưa có tài liệu đã lập chỉ mục. Hãy tải tài liệu lên trước.');
    const key = `${uid}:${course}`;
    if (placing.has(key)) throw new ConflictException('Đang xếp câu hỏi vào tài liệu. Bạn đợi một lát rồi tải lại.');
    placing.set(key, false);
    try {
      if (body.again === true) await this.db.query(`UPDATE quiz_item SET placed_at = NULL WHERE user_id = $1 AND course_id = $2 AND origin = 'provided'`, [uid, course]);
    } catch (e) {
      placing.delete(key);
      throw e;
    }
    await this.placeAll(uid, course);
    return this.placementCounts(uid, course);
  }

  /**
   * Finds the topics a task is about (every topic of its material that contains a passage retrieved for its title and output), and the same for
   * the finished tasks before it in the week, so the end-of-session quiz can follow the lesson. Best effort: if it fails the quiz keeps its old order.
   */
  taskFocus(uid: string, taskId: number): Promise<void> {
    return this.once.run(`focus:${uid}:${taskId}`, () => this.findFocus(uid, taskId));
  }

  private async findFocus(uid: string, taskId: number): Promise<void> {
    try {
      const [t] = await this.db.query<{ plan_id: number; date: string; course_id: string }>(
        `SELECT t.plan_id, t.date::text AS date, g.course_id FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
        [taskId, uid],
      );
      if (!t) return;
      const tasks = await this.db.query<{ id: number; title: string; output: string; material: string | null }>(
        `SELECT id, title, output, material FROM task k WHERE plan_id = $1 AND minutes > 0 AND (id = $2 OR (date < $3::date AND status = 'done'))
            AND NOT EXISTS (SELECT 1 FROM task_topic tt WHERE tt.task_id = k.id)
            AND (k.focus_at IS NULL OR k.focus_at < now() - interval '1 day' -- looked for already and nothing found
                 OR EXISTS (SELECT 1 FROM document d WHERE d.course_id = $4 AND (d.owner_id = $5 OR d.owner_id IS NULL) AND d.created_at > k.focus_at)) ORDER BY date DESC, id LIMIT 7`,
        [t.plan_id, taskId, t.date, t.course_id, uid],
      );
      if (!tasks.length) return;
      const docs = await this.docs(uid, t.course_id);
      if (!docs.length) return;
      const hits = await this.placeTexts(uid, t.course_id, tasks.map((k) => ({ text: `${k.title}. ${k.output}`.replace(/\s+/g, ' ').trim().slice(0, 500), doc: k.material })), 3);
      const courseName = await this.courseName(t.course_id);
      const ready = new Set<number>();
      for (const [i, k] of tasks.entries()) {
        for (const hit of hits[i] ?? []) {
          const doc = docs.find((d) => d.name === hit.doc);
          if (!doc) continue;
          if (!ready.has(doc.id)) {
            await this.ensureTopics(uid, t.course_id, courseName, doc);
            ready.add(doc.id);
          }
          await this.db.query(
            `INSERT INTO task_topic (task_id, topic_id) SELECT $1, topic_id FROM topic_source WHERE user_id = $2 AND document_id = $3 AND $4 = ANY(chunk_ids) ON CONFLICT DO NOTHING`,
            [k.id, uid, doc.id, hit.chunk],
          );
        }
        await this.db.query('UPDATE task SET focus_at = now() WHERE id = $1', [k.id]);
      }
    } catch (e) {
      this.logger.warn(`task topic ${taskId}: ${(e as Error).message}`);
    }
  }

  /* ---------------- Evidence for one answered question ---------------- */

  /**
   * The passage of the student's documents behind the answer of a question that has no source (uploaded or reviewed).
   * Only for a question already answered today, because the passage gives the key away. A supporting passage is kept on
   * the student's own question; "none" and "contradicts" are not kept, so a later upload can still change the result.
   */
  async evidence(uid: string, rawId: unknown): Promise<EvidenceOut> {
    const id = Number(rawId);
    if (!Number.isInteger(id)) throw new BadRequestException('Thiếu câu hỏi.');
    const [item] = await this.db.query<{ user_id: string | null; course_id: string; stem: string; options: string[]; key: number; why_correct: string | null; source: QuizSource | null; chunk: string | null }>(
      `SELECT q.user_id, q.course_id, q.stem, q.options, q.key, q.why_correct, q.source, q.place->>'chunk' AS chunk FROM quiz_item q
        WHERE q.id = $1 AND (q.user_id IS NULL OR q.user_id = $2)
          AND EXISTS (SELECT 1 FROM quiz_check c WHERE c.item_id = q.id AND c.user_id = $2 AND c.day = $3::date AND c.choice IS NOT NULL)`,
      [id, uid, today()],
    );
    if (!item) throw new NotFoundException('Không tìm thấy câu hỏi đã trả lời.');
    if (item.source) return { verdict: 'supports', explanation: item.why_correct ?? '', source: item.source };
    const docs = await this.docs(uid, item.course_id);
    if (!docs.length) return { verdict: 'no_documents', explanation: '', source: null };

    const out = await this.ai<{ verdict: 'supports' | 'contradicts' | 'none'; explanation?: string; source?: Generated['source'] }>(uid, 'quiz_evidence', '/study/evidence', {
      owner: uid,
      course: item.course_id,
      course_name: await this.courseName(item.course_id),
      stem: item.stem,
      options: item.options,
      key: item.key,
      chunk: item.chunk ?? '',
    });
    if (out.verdict === 'none' || !out.source) return { verdict: 'none', explanation: '', source: null };
    const { doc, pages, page, quote } = out.source;
    const source: QuizSource = { documentId: docs.find((d) => d.name === doc)?.id ?? null, doc, pages, page, quote };
    if (out.verdict === 'supports' && item.user_id === uid) {
      // Not saved when the question was edited while the passage was being looked for.
      await this.db.query(
        `UPDATE quiz_item SET source = $3, why_correct = COALESCE(why_correct, $4) WHERE id = $1 AND user_id = $2 AND stem = $5 AND key = $6`,
        [id, uid, JSON.stringify(source), out.explanation || null, item.stem, item.key],
      );
    }
    return { verdict: out.verdict, explanation: out.explanation ?? '', source };
  }

  /* ---------------- Generate ---------------- */

  /**
   * New questions written from the student's documents.
   * body: { course } or { taskId } (the task decides course, document and number of questions), documentIds?, topicIds?, count?
   */
  async generate(
    uid: string,
    body: { course?: unknown; taskId?: unknown; documentIds?: unknown; topicIds?: unknown; count?: unknown; skill?: unknown },
    chapter?: { documentId: number; count: number },
  ): Promise<{ items: QuizItemOut[]; requested: number; otherSkill?: boolean }> {
    const ids = (v: unknown, what: string): number[] => {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v) || v.some((x) => !Number.isInteger(x)) || v.length > 40) throw new BadRequestException(`Danh sách ${what} không hợp lệ.`);
      return [...new Set(v as number[])];
    };
    let docIds = ids(body.documentIds, 'tài liệu');
    let topicIds = ids(body.topicIds, 'chủ đề');
    // Only questions of one thinking skill.
    const skill = body.skill === undefined || body.skill === null ? null : String(body.skill);
    if (skill !== null && !Object.keys(SKILLS).includes(skill)) throw new BadRequestException('Kỹ năng không hợp lệ.');
    let count = body.count === undefined ? 5 : Number(body.count);
    let course: string;
    let docs: Doc[];
    if (body.taskId !== undefined) {
      const task = await this.quiz.taskInfo(uid, Number(body.taskId));
      // A test over several chapters: each chapter short of questions gets its own, written from its own document.
      if (task.chapters && !chapter) return this.generateChapters(uid, body, task.chapters);
      course = task.course;
      // Questions already in the bank (provided or reviewed) come first; only the missing ones are written.
      count = chapter ? chapter.count : Math.min(20, task.count - task.have);
      if (count < 1) throw new BadRequestException('Nhiệm vụ này đã đủ câu hỏi.');
      docs = await this.docs(uid, course);
      const material = docs.find((d) => d.name === task.material);
      // A task about several subjects gets questions from the document of each; its topics were found in its own document only.
      const several = task.docIds.filter((id) => docs.some((d) => d.id === id));
      docIds = chapter ? [chapter.documentId] : several.length ? several : (material ? [material] : docs.slice(0, 1)).map((d) => d.id);
      if (!chapter && !several.length && task.topicIds.length && !topicIds.length) topicIds = task.topicIds; // the missing questions follow today's lesson too
    } else {
      course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
      docs = await this.docs(uid, course);
    }
    if (!Number.isInteger(count) || count < 1 || count > 20) throw new BadRequestException('Số câu phải từ 1 đến 20.');
    if (body.taskId === undefined && count > 10) throw new BadRequestException('Số câu phải từ 1 đến 10.');
    if (!docs.length) throw new BadRequestException('Môn này chưa có tài liệu đã lập chỉ mục. Hãy tải tài liệu lên trước.');
    const chosen = docIds.map((id) => docs.find((d) => d.id === id));
    if (chosen.some((d) => !d)) throw new NotFoundException('Không tìm thấy tài liệu.');
    if (docIds.length > MAX_DOCS) throw new BadRequestException(`Chọn tối đa ${MAX_DOCS} tài liệu mỗi lần.`);
    if (body.taskId === undefined) await this.quiz.assertReviewsDone(uid, course);
    if (!docIds.length && !topicIds.length) throw new BadRequestException('Hãy chọn tài liệu hoặc chủ đề để tạo câu hỏi.');
    if ((await this.usedToday(uid)) >= perDay('quiz_generate')) throw overLimit('quiz_generate'); // before the topics are looked for, which also costs

    const courseName = await this.courseName(course);
    for (const d of chosen as Doc[]) await this.ensureTopics(uid, course, courseName, d);

    const sources = await this.db.query<{ topic_id: number; name: string; chunk_ids: string[] }>(
      `SELECT ts.topic_id, t.name, ts.chunk_ids FROM topic_source ts JOIN topic t ON t.id = ts.topic_id JOIN document d ON d.id = ts.document_id
        WHERE ts.user_id = $1 AND t.course_id = $2 AND d.status = 'indexed'
          AND (cardinality($3::int[]) = 0 OR ts.document_id = ANY($3)) AND (cardinality($4::int[]) = 0 OR ts.topic_id = ANY($4))
        ORDER BY ts.topic_id, ts.document_id`,
      [uid, course, docIds, topicIds],
    );
    const targets = new Map<number, { topic: string; chunks: string[] }>();
    for (const s of sources) {
      const t = targets.get(s.topic_id) ?? { topic: s.name, chunks: [] };
      t.chunks.push(...s.chunk_ids);
      targets.set(s.topic_id, t);
    }
    if (!targets.size) throw new NotFoundException('Không tìm thấy nội dung tài liệu cho chủ đề đã chọn.');
    // Topics with the fewest questions so far come first, so repeated quizzes cover the whole document.
    const seen = await this.db.query<{ topic_id: number; n: string }>(
      `SELECT topic_id, COUNT(*) AS n FROM quiz_item WHERE user_id = $1 AND course_id = $2 AND topic_id IS NOT NULL GROUP BY topic_id`,
      [uid, course],
    );
    const asked = new Map(seen.map((r) => [r.topic_id, Number(r.n)]));
    const ordered = [...targets.entries()].sort((a, b) => (asked.get(a[0]) ?? 0) - (asked.get(b[0]) ?? 0)).slice(0, 40);
    const avoid = await this.db.query<{ stem: string }>(
      `SELECT stem FROM quiz_item WHERE course_id = $2 AND (user_id = $1 OR user_id IS NULL) ORDER BY (topic_id = ANY($3)) DESC NULLS LAST, id DESC LIMIT 60`,
      [uid, course, ordered.map(([id]) => id)],
    );

    const lang = await this.data.userLang(uid);
    const out = await this.ai<{ items: Generated[]; dropped: unknown }>(uid, 'quiz_generate', '/study/quiz', {
      lang,
      owner: uid,
      course,
      course_name: courseName,
      targets: ordered.map(([, t]) => ({ topic: t.topic, chunks: [...new Set(t.chunks)].slice(0, 2000) })),
      n: count,
      skill,
      avoid: avoid.map((a) => a.stem),
    });
    this.logger.log(`quiz ${course}: ${out.items.length}/${count} câu, loại ${JSON.stringify(out.dropped)}`);

    const topicIdOf = new Map(ordered.map(([id, t]) => [t.topic, id]));
    const docIdOf = new Map(docs.map((d) => [d.name, d.id]));
    const newIds = await this.db.tx(async (q) => {
      const got: number[] = [];
      for (const it of out.items) {
        const source = { documentId: docIdOf.get(it.source.doc) ?? null, doc: it.source.doc, pages: it.source.pages, page: it.source.page, quote: it.source.quote };
        const [r] = await q<{ id: number }>(
          `INSERT INTO quiz_item (user_id, course_id, topic_id, origin, stem, options, key, hint, why_correct, why_wrong, source, skill, lang)
           VALUES ($1, $2, $3, 'generated', $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
          [uid, course, topicIdOf.get(it.topic) ?? null, it.stem, JSON.stringify(it.options), it.key, it.hint, it.whyCorrect, JSON.stringify(it.whyWrong), JSON.stringify(source), Object.keys(SKILLS).includes(it.skill) ? it.skill : null, lang],
        );
        got.push(r.id);
      }
      return got;
    });
    // The passages had nothing to ask with the skill chosen: the screen says so instead of passing the questions off as it.
    return { items: await this.quiz.itemsById(uid, newIds), requested: count, otherSkill: skill !== null && out.items.some((i) => i.skill !== skill) };
  }

  /** One call per chapter still short of questions; what was written is kept when a later chapter fails. */
  private async generateChapters(uid: string, body: { taskId?: unknown }, chapters: { id: number; quota: number; have: number }[]) {
    const short = chapters.filter((c) => c.have < c.quota);
    if (!short.length) throw new BadRequestException('Nhiệm vụ này đã đủ câu hỏi.');
    const items: QuizItemOut[] = [];
    let requested = 0;
    for (const c of short) {
      const count = Math.min(20, c.quota - c.have);
      requested += count;
      try {
        items.push(...(await this.generate(uid, { taskId: body.taskId }, { documentId: c.id, count })).items);
      } catch (e) {
        if (!items.length) throw e;
        this.logger.warn(`quiz chapter ${c.id}: ${(e as Error).message}`);
        break;
      }
    }
    return { items, requested };
  }

  async courseName(course: string): Promise<string> {
    const [c] = await this.db.query<{ name: string }>('SELECT name FROM course WHERE id = $1', [course]);
    return c?.name ?? '';
  }

  /** Split a document into topics once per student; the mapping disappears with the document (ON DELETE CASCADE). */
  ensureTopics(uid: string, course: string, courseName: string, doc: Doc): Promise<void> {
    return this.once.run(`topics:${uid}:${doc.id}`, () => this.splitTopics(uid, course, courseName, doc));
  }

  /**
   * Makes sure the student's newest documents of a course are split into topics, so that a roadmap or a plan is written from what
   * they contain and not from their file names. Best effort: what takes longer than `LEARN_WAIT_MS` finishes in the background.
   */
  async learnTopics(uid: string, course: string): Promise<void> {
    const docs = await this.db.query<Doc>(
      `SELECT d.id, d.name FROM document d WHERE d.owner_id = $1 AND d.course_id = $2 AND d.status = 'indexed' AND d.kind <> 'own_work'
          AND NOT EXISTS (SELECT 1 FROM topic_source ts WHERE ts.user_id = $1 AND ts.document_id = d.id) ORDER BY d.id DESC LIMIT ${LEARN_DOCS}`,
      [uid, course],
    );
    if (!docs.length) return;
    const name = await this.courseName(course);
    const work = (async () => {
      for (const d of docs) await this.ensureTopics(uid, course, name, d); // one after the other: each one sees the topics of the last
    })().catch((e: Error) => this.logger.warn(`topics of course ${course}: ${e.message}`));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([work, new Promise<void>((done) => (timer = setTimeout(done, LEARN_WAIT_MS)))]);
    clearTimeout(timer);
  }

  private async splitTopics(uid: string, course: string, courseName: string, doc: Doc): Promise<void> {
    const have = await this.db.query('SELECT 1 FROM topic_source WHERE user_id = $1 AND document_id = $2 LIMIT 1', [uid, doc.id]);
    if (have.length) return;
    const known = await this.topics(uid, course);
    const out = await this.ai<{ topics: { name: string; chunks: string[] }[] }>(uid, 'quiz_outline', '/study/outline', {
      owner: uid,
      course,
      course_name: courseName,
      doc: doc.name,
      known_topics: known.slice(0, 100).map((t) => t.name),
    });
    await this.db.tx(async (q) => {
      // Two requests for the same document at once: the second one waits here and reuses the topics just created.
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`topics:${uid}:${course}`]);
      const now = await q<{ id: number; name: string }>('SELECT id, name FROM topic WHERE course_id = $1 AND (owner_id IS NULL OR owner_id = $2) ORDER BY owner_id NULLS FIRST, id', [course, uid]);
      const idOf = new Map<string, number>();
      for (const t of now) if (!idOf.has(topicKey(t.name))) idOf.set(topicKey(t.name), t.id);
      for (const t of out.topics) {
        let id = idOf.get(topicKey(t.name));
        if (id === undefined) {
          [{ id }] = await q<{ id: number }>(`INSERT INTO topic (course_id, owner_id, name, source) VALUES ($1, $2, $3, 'generated') RETURNING id`, [course, uid, t.name]);
          idOf.set(topicKey(t.name), id);
        }
        await q(
          `INSERT INTO topic_source (user_id, topic_id, document_id, chunk_ids) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, topic_id, document_id) DO NOTHING`,
          [uid, id, doc.id, t.chunks],
        );
      }
    });
  }

  private topics(uid: string, course: string) {
    return this.db.query<{ id: number; name: string }>('SELECT id, name FROM topic WHERE course_id = $1 AND (owner_id IS NULL OR owner_id = $2) ORDER BY id', [course, uid]);
  }

  /** Call a /study endpoint of ai-service and log its LLM usage under `purpose`. */
  ai<T>(uid: string, purpose: string, path: string, body: unknown, doing = 'tạo được câu hỏi'): Promise<T> {
    return this.quota.use(uid, purpose, () => this.call<T>(uid, purpose, path, body, doing));
  }

  private async call<T>(uid: string, purpose: string, path: string, body: unknown, doing: string): Promise<T> {
    let res: Response;
    try {
      res = await aiFetch(path, { method: 'POST', body: { lang: await this.data.userLang(uid), ...(body as object) }, timeoutMs: 300_000 });
    } catch (e) {
      this.logger.warn(`${purpose}: ${(e as Error).message}`);
      throw new ServiceUnavailableException(`Dịch vụ AI không phản hồi nên chưa ${doing}. Bạn thử lại sau ít phút.`);
    }
    const json = (await res.json().catch(() => null)) as (T & { llm?: Llm; detail?: { code?: string; message?: string } }) | null;
    if (!res.ok || !json) {
      const { code, message } = json?.detail ?? {};
      this.logger.warn(`${purpose}: HTTP ${res.status} ${code ?? ''}`);
      if (code === 'llm_disabled') throw new ServiceUnavailableException(`Chưa cấu hình khoá API cho AI nên chưa ${doing}.`);
      if (code === 'budget_exceeded') throw new HttpException('Tạm hết hạn mức LLM. Bạn thử lại sau.', 429);
      if (code === 'no_result' || code === 'no_chunks' || code === 'model_refusal') throw new HttpException(message ?? 'Chưa tạo được câu hỏi từ tài liệu này.', 422);
      throw new BadGatewayException('AI chưa trả về kết quả hợp lệ. Bạn thử lại nhé.');
    }
    if (json.llm) {
      const l = json.llm;
      await this.data.saveLlmCall(uid, purpose, l.model || null, l.tokensIn, l.tokensOut, l.costUsd, false).catch((e: Error) => this.logger.warn(`llm_call_log: ${e.message}`));
    }
    return json;
  }
}
