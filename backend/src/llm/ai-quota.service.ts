import { HttpException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

/** Calls one student may make in 24 hours, and at the same time. Purposes not listed only count towards the cost. */
const LIMITS: Record<string, { perDay: number; atOnce?: number; message: string }> = {
  qa: { perDay: 100, atOnce: 3, message: 'Bạn đã hỏi 100 câu trong 24 giờ qua. Hãy quay lại sau.' },
  code_review: { perDay: 10, message: 'Mỗi ngày AI nhận xét tối đa 10 lần.' },
  lesson_feedback: { perDay: 10, message: 'Mỗi ngày AI nhận xét tối đa 10 bài viết.' },
  bank_ocr: { perDay: 10, message: 'Bạn đã quét 10 lần trong 24 giờ qua. Hãy lưu các câu đã quét hoặc quay lại sau.' },
  quiz_evidence: { perDay: 200, message: 'Bạn đã tìm dẫn chứng 200 lần trong 24 giờ qua. Hãy quay lại sau.' },
  quiz_generate: { perDay: 20, message: 'Bạn đã tạo 20 bài trong 24 giờ qua. Hãy làm lại câu sai hoặc quay lại sau.' },
  teach_back: { perDay: 5, message: 'Bạn đã nhờ AI nhận xét 5 bài trong 24 giờ qua. Hãy quay lại sau.' },
};
export const perDay = (purpose: string): number => LIMITS[purpose].perDay;
export const overLimit = (purpose: string) => new HttpException(LIMITS[purpose].message, 429);

/** Calls to ai-service that do not use the model. */
const FREE = new Set(['bank_text', 'bank_place', 'bank_topic']);

const usd = (name: string, fallback: number) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
/** What a call that has not finished is taken to cost; the real average is $0.0001–0.007. */
const PENDING_USD = 0.005;

/**
 * Keeps one student from using up the AI of everyone: the cost cap in ai-service is shared and covers the whole lifetime.
 * A call is counted before it is made, so requests sent together cannot all pass the same check. What has finished is in
 * llm_call_log; what is still running is kept here (the app runs as one process).
 */
@Injectable()
export class AiQuotaService {
  private readonly running: { uid: string; purpose: string }[] = [];

  constructor(private readonly db: DbService) {}

  /** Runs `call` if the student still has room for it; otherwise 429 with a message for the screen. */
  async use<T>(uid: string, purpose: string, call: () => Promise<T>): Promise<T> {
    if (FREE.has(purpose)) return call();
    const mine = { uid, purpose };
    const before = [...this.running]; // the calls that came first
    this.running.push(mine);
    try {
      await this.check(uid, purpose, before);
      return await call();
    } finally {
      this.running.splice(this.running.indexOf(mine), 1);
    }
  }

  private async check(uid: string, purpose: string, before: { uid: string; purpose: string }[]): Promise<void> {
    const own = before.filter((c) => c.uid === uid);
    const same = own.filter((c) => c.purpose === purpose).length;
    const limit = LIMITS[purpose];
    if (limit?.atOnce && same >= limit.atOnce) throw new HttpException('Các câu hỏi trước của bạn vẫn đang được trả lời. Bạn đợi một lát nhé.', 429);
    if (!this.db.available) return;
    const [u] = await this.db.query<{ n: string; mine: string; all: string }>(
      `SELECT COUNT(*) FILTER (WHERE user_id = $1 AND purpose = $2) AS n, COALESCE(SUM(cost_usd) FILTER (WHERE user_id = $1), 0) AS mine, COALESCE(SUM(cost_usd), 0) AS all
         FROM llm_call_log WHERE created_at > now() - interval '24 hours'`,
      [uid, purpose],
    );
    if (limit && Number(u.n) + same >= limit.perDay) throw overLimit(purpose);
    if (Number(u.mine) + own.length * PENDING_USD >= usd('AI_USER_DAILY_USD', 0.2)) throw new HttpException('Bạn đã dùng hết phần AI của mình trong 24 giờ qua. Hãy quay lại sau.', 429);
    if (Number(u.all) + before.length * PENDING_USD >= usd('AI_DAILY_USD', 1)) throw new HttpException('Trợ lý AI đã hết hạn mức chung trong 24 giờ qua. Hãy quay lại sau.', 429);
  }
}
