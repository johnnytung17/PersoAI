import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { BaseDoc, planSharedSync, SharedRow } from './shared-docs';

const RETRY_MS = 15_000;
const MAX_TRIES = 40; // ~10 minutes: ai-service needs a while to load its models

/**
 * At startup, sync the built-in documents (owner_id NULL) with the base corpus of ai-service (see shared-docs.ts).
 * Runs in the background so the API starts at once; retries while ai-service is not up yet.
 * If it never answers, the rows already in the database stay as they are.
 */
@Injectable()
export class SharedDocsService implements OnApplicationBootstrap {
  private readonly logger = new Logger('SharedDocs');
  private readonly pyUrl = (process.env.PY_URL || 'http://localhost:5000').replace(/\/$/, '');

  constructor(private readonly db: DbService) {}

  onApplicationBootstrap(): void {
    if (process.env.SHARED_DOCS_SYNC === 'off') return;
    void this.loop(1);
  }

  private async loop(attempt: number): Promise<void> {
    try {
      await this.sync();
    } catch (e) {
      if (attempt >= MAX_TRIES) {
        this.logger.warn(`Bỏ đồng bộ tài liệu có sẵn sau ${attempt} lần thử: ${(e as Error).message}`);
        return;
      }
      setTimeout(() => void this.loop(attempt + 1), RETRY_MS).unref();
    }
  }

  /** One sync pass; throws when ai-service or PostgreSQL is not reachable (the caller retries). */
  async sync(): Promise<{ inserted: number; updated: number }> {
    if (!this.db.available) throw new Error('PostgreSQL chưa sẵn sàng');
    const res = await fetch(`${this.pyUrl}/corpus/base`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`ai-service trả HTTP ${res.status}`);
    const body = (await res.json()) as { documents?: BaseDoc[]; raw_only?: string[] };
    if (!Array.isArray(body.documents)) throw new Error('ai-service trả dữ liệu không hợp lệ');

    const result = await this.db.tx(async (q) => {
      const courses = (await q<{ id: string }>('SELECT id FROM course WHERE owner_id IS NULL')).map((c) => c.id);
      const rows = await q<SharedRow>('SELECT id, course_id, name, pages, status, error FROM document WHERE owner_id IS NULL FOR UPDATE');
      const plan = planSharedSync(rows, body.documents!, courses);
      for (const d of plan.inserts) {
        await q(`INSERT INTO document (owner_id, course_id, name, kind, pages, status, error) VALUES (NULL, $1, $2, 'course', $3, $4, $5)`, [
          d.course,
          d.name,
          d.pages,
          d.status,
          d.error,
        ]);
      }
      for (const u of plan.updates) {
        await q('UPDATE document SET pages = $2, status = $3, error = $4 WHERE id = $1 AND owner_id IS NULL', [u.id, u.pages, u.status, u.error]);
      }
      return plan;
    });

    if (result.unknownCourses.length) this.logger.warn(`Kho gốc có môn chưa có trong bảng course, bỏ qua: ${result.unknownCourses.join(', ')}`);
    if (body.raw_only?.length) this.logger.warn(`PDF trong data/raw chưa được cắt đoạn vào kho gốc: ${body.raw_only.join(', ')}`);
    this.logger.log(`Đồng bộ tài liệu có sẵn: ${body.documents.length} trong kho gốc, thêm ${result.inserts.length}, cập nhật ${result.updates.length}.`);
    return { inserted: result.inserts.length, updated: result.updates.length };
  }
}
