import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { databaseUrl } from './db-url';

// Return DATE/TIME as strings ("2026-11-05", "19:00:00") instead of Date to avoid timezone shifts.
types.setTypeParser(1082, (v: string) => v);
types.setTypeParser(1083, (v: string) => v);

/** Time between two attempts to reach PostgreSQL while it is not up yet. */
const RETRY_MS = 3000;

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('DbService');
  private readonly pool = new Pool({
    connectionString: databaseUrl(),
    connectionTimeoutMillis: 3000,
  });
  private ready = false;
  private retry?: NodeJS.Timeout;
  private lastError = '';
  private closed = false;
  /** The transaction the running code is in. `query` and `tx` called inside it use its connection: taking a second one while
   * holding the first leaves everybody waiting as soon as all connections are held that way. */
  private readonly current = new AsyncLocalStorage<{ client: PoolClient; open: boolean }>();

  constructor() {
    // An idle connection that drops (PostgreSQL restarts) is only noted: without a listener the event ends the whole
    // process. The pool has already removed the connection and opens a new one for the next query.
    this.pool.on('error', (e) => this.logger.warn(`Mất một kết nối PostgreSQL: ${e.message}`));
  }

  get available(): boolean {
    return this.ready;
  }

  async onModuleInit(): Promise<void> {
    await this.connect();
  }

  /** Whether the database answers right now (health check). */
  async alive(): Promise<boolean> {
    return this.ready && this.pool.query('SELECT 1').then(() => true, () => false);
  }

  /** Creates or updates the tables. PostgreSQL may start after the backend, so it is tried again until it answers. */
  private async connect(): Promise<void> {
    try {
      const dir = join(__dirname, '..', '..', 'db');
      await this.pool.query(readFileSync(join(dir, 'schema.sql'), 'utf8'));
      // Only a new database gets the sample data. Once every account is deleted the courses are still there: loading it again
      // would fail on them and keep the API offline, and would bring the sample accounts back.
      const { rows } = await this.pool.query<{ used: boolean }>('SELECT EXISTS (SELECT 1 FROM app_user) OR EXISTS (SELECT 1 FROM course) AS used');
      if (!rows[0].used) {
        await this.pool.query(readFileSync(join(dir, 'seed.sql'), 'utf8'));
        this.logger.log('Đã tạo bảng và nạp dữ liệu mẫu.');
      }
      this.ready = true;
      this.logger.log('Đã kết nối PostgreSQL.');
    } catch (err) {
      // The API keeps running (Q&A, plan validation); data APIs return 503 until a database is available.
      const message = (err as Error).message || (err as { code?: string }).code || 'không rõ lý do';
      if (message !== this.lastError) this.logger.warn(`Chưa kết nối được PostgreSQL, sẽ thử lại mỗi ${RETRY_MS / 1000} giây: ${message}`);
      this.lastError = message;
      if (this.closed) return;
      this.retry = setTimeout(() => void this.connect(), RETRY_MS);
      this.retry.unref();
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    clearTimeout(this.retry);
    await this.pool.end();
  }

  async query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.ready) throw new ServiceUnavailableException('Chưa kết nối được PostgreSQL.');
    const t = this.current.getStore();
    const { rows } = await (t?.open ? t.client : this.pool).query<T>(sql, params);
    return rows;
  }

  async tx<T>(fn: (q: <R extends QueryResultRow>(sql: string, params?: unknown[]) => Promise<R[]>) => Promise<T>): Promise<T> {
    if (!this.ready) throw new ServiceUnavailableException('Chưa kết nối được PostgreSQL.');
    const outer = this.current.getStore();
    if (outer?.open) return fn(async (sql, params = []) => (await outer.client.query(sql, params)).rows); // part of the same transaction
    const client = await this.pool.connect();
    const t = { client, open: true };
    let lost: Error | undefined;
    const onLost = (e: Error) => (lost = e); // same for a connection that drops in the middle of a transaction
    client.on('error', onLost);
    try {
      await client.query('BEGIN');
      const result = await this.current.run(t, () => fn(async (sql, params = []) => (await client.query(sql, params)).rows));
      t.open = false;
      await client.query('COMMIT');
      return result;
    } catch (err) {
      t.open = false;
      lost ??= await this.rollback(client);
      throw err;
    } finally {
      client.removeListener('error', onLost);
      client.release(lost); // a broken connection is not used again
    }
  }

  /**
   * Runs `work` in one transaction, one at a time per `key` (e.g. "goal:<user>"): a check followed by a write then also holds
   * when the same request arrives several times at once. Everything inside uses that transaction, so keep slow calls out.
   */
  alone<T>(key: string, work: () => Promise<T>): Promise<T> {
    return this.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
      return work();
    });
  }

  /** The error when the rollback itself fails, so the first error is the one reported. */
  private async rollback(client: PoolClient): Promise<Error | undefined> {
    try {
      await client.query('ROLLBACK');
      return undefined;
    } catch (e) {
      return e as Error;
    }
  }
}
