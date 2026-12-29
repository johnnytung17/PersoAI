import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { DataService } from '../data/data.service';
import { DbService } from '../db/db.service';
import { StudyService } from './study.service';

/** Explanations a student may have checked in 24 hours: each is one call of the feedback model (the cost cap is shared). */
export const TEACH_PER_DAY = 5;
export const TEACH_MIN_CHARS = 20; // the same limits as ai-service study/teach.py
export const TEACH_MAX_CHARS = 2000;

type Source = { doc: string; pages: string; page: number | null; quote: string };
type Point = { source: Source };
type Checked = {
  covered: boolean;
  correct: (Point & { said: string; remark: string })[];
  wrong: (Point & { said: string; remark: string })[];
  missing: (Point & { point: string })[];
  unchecked: string[];
};

/** One model call at a time per student, so the daily limit cannot be passed by sending several at once. */
const running = new Set<string>();

// The explanation and the feedback are not stored; only the model usage is logged (llm_call_log), which also counts the daily limit.
// Response keys (said, remark, point) are chosen so the VI | EN display translation leaves the student's words alone.
@Injectable()
export class TeachService {
  constructor(
    private readonly db: DbService,
    private readonly data: DataService,
    private readonly study: StudyService,
  ) {}

  async options(uid: string, courseId?: string) {
    const course = await this.data.resolveCourse(uid, courseId);
    const docs = await this.study.docs(uid, course);
    const rows = await this.db.query<{ topic_id: number; name: string; document_id: number }>(
      `SELECT ts.topic_id, t.name, ts.document_id FROM topic_source ts JOIN topic t ON t.id = ts.topic_id
        WHERE ts.user_id = $1 AND ts.document_id = ANY($2) AND t.course_id = $3 ORDER BY ts.document_id, ts.topic_id`,
      [uid, docs.map((d) => d.id), course],
    );
    const topics = new Map<number, { id: number; name: string; documents: string[] }>();
    for (const r of rows) {
      const t = topics.get(r.topic_id) ?? { id: r.topic_id, name: r.name, documents: [] };
      t.documents.push(docs.find((d) => d.id === r.document_id)!.name);
      topics.set(r.topic_id, t);
    }
    return {
      course,
      documents: docs.map((d) => ({ id: d.id, name: d.name, split: rows.some((r) => r.document_id === d.id) })),
      topics: [...topics.values()],
      quota: { used: await this.used(uid), max: TEACH_PER_DAY },
      limits: { min: TEACH_MIN_CHARS, max: TEACH_MAX_CHARS },
    };
  }

  async split(uid: string, body: { course?: unknown; documentId?: unknown }) {
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const doc = (await this.study.docs(uid, course)).find((d) => d.id === body.documentId);
    if (!doc) throw new NotFoundException('Không tìm thấy tài liệu.');
    await this.alone(uid, async () => this.study.ensureTopics(uid, course, await this.study.courseName(course), doc));
    return this.options(uid, course);
  }

  async check(uid: string, body: { course?: unknown; topicId?: unknown; essay?: unknown }) {
    const essay = typeof body.essay === 'string' ? body.essay.trim() : '';
    if (essay.length < TEACH_MIN_CHARS) throw new BadRequestException(`Hãy viết ít nhất ${TEACH_MIN_CHARS} ký tự.`);
    if (essay.length > TEACH_MAX_CHARS) throw new BadRequestException(`Bài giảng tối đa ${TEACH_MAX_CHARS} ký tự.`);
    const topicId = Number(body.topicId);
    if (!Number.isInteger(topicId) || topicId < 1) throw new BadRequestException('Hãy chọn một chủ đề.');
    const course = await this.data.resolveCourse(uid, typeof body.course === 'string' ? body.course : undefined);
    const docs = await this.study.docs(uid, course);
    const rows = await this.db.query<{ name: string; chunk_ids: string[] }>(
      `SELECT t.name, ts.chunk_ids FROM topic_source ts JOIN topic t ON t.id = ts.topic_id
        WHERE ts.user_id = $1 AND ts.topic_id = $2 AND t.course_id = $3 AND ts.document_id = ANY($4) ORDER BY ts.document_id`,
      [uid, topicId, course, docs.map((d) => d.id)],
    );
    if (!rows.length) throw new NotFoundException('Không tìm thấy chủ đề trong tài liệu của môn này.');

    return this.alone(uid, async () => {
      if ((await this.used(uid)) >= TEACH_PER_DAY) throw new HttpException(`Bạn đã nhờ AI nhận xét ${TEACH_PER_DAY} bài trong 24 giờ qua. Hãy quay lại sau.`, 429);
      const out = await this.study.ai<Checked & { llm?: unknown }>(
        uid,
        'teach_back',
        '/study/teach',
        { owner: uid, course, course_name: await this.study.courseName(course), topic: rows[0].name, chunks: [...new Set(rows.flatMap((r) => r.chunk_ids))].slice(0, 2000), essay },
        'nhận xét được bài giảng',
      );
      const withDoc = <T extends Point>(items: T[]) => items.map((i) => ({ ...i, source: { ...i.source, documentId: docs.find((d) => d.name === i.source.doc)?.id ?? null } }));
      return {
        covered: out.covered,
        correct: withDoc(out.correct),
        wrong: withDoc(out.wrong),
        missing: withDoc(out.missing),
        unchecked: out.unchecked,
        quota: { used: await this.used(uid), max: TEACH_PER_DAY },
      };
    });
  }

  private async alone<T>(uid: string, work: () => Promise<T>): Promise<T> {
    if (running.has(uid)) throw new ConflictException('AI đang xử lý yêu cầu trước của bạn. Bạn đợi một lát nhé.');
    running.add(uid);
    try {
      return await work();
    } finally {
      running.delete(uid);
    }
  }

  private async used(uid: string): Promise<number> {
    const [r] = await this.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM llm_call_log WHERE user_id = $1 AND purpose = 'teach_back' AND created_at > now() - interval '24 hours'`, [uid]);
    return Number(r.n);
  }
}
