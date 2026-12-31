import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { databaseUrl } from './db-url';

// Return DATE/TIME as strings ("2026-11-05", "19:00:00") instead of Date to avoid timezone shifts.
types.setTypeParser(1082, (v: string) => v);
types.setTypeParser(1083, (v: string) => v);

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('DbService');
  private readonly pool = new Pool({
    connectionString: databaseUrl(),
    connectionTimeoutMillis: 3000,
  });
  private ready = false;

  constructor() {
    // An idle connection that drops (PostgreSQL restarts) is only noted: without a listener the event ends the whole
    // process. The pool has already removed the connection and opens a new one for the next query.
    this.pool.on('error', (e) => this.logger.warn(`Mất một kết nối PostgreSQL: ${e.message}`));
  }

  get available(): boolean {
    return this.ready;
  }

  async onModuleInit(): Promise<void> {
    try {
      const dir = join(__dirname, '..', '..', 'db');
      await this.pool.query(readFileSync(join(dir, 'schema.sql'), 'utf8'));
      const { rows } = await this.pool.query<{ n: string }>('SELECT COUNT(*) AS n FROM app_user');
      if (Number(rows[0].n) === 0) {
        await this.pool.query(readFileSync(join(dir, 'seed.sql'), 'utf8'));
        this.logger.log('Đã tạo bảng và nạp dữ liệu mẫu.');
      }
      this.ready = true;
      this.logger.log('Đã kết nối PostgreSQL.');
    } catch (err) {
      // The API keeps running (Q&A, plan validation); data APIs return 503 until a database is available.
      this.logger.warn(`Chưa kết nối được PostgreSQL: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async query<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.ready) throw new ServiceUnavailableException('Chưa kết nối được PostgreSQL.');
    const { rows } = await this.pool.query<T>(sql, params);
    return rows;
  }

  async tx<T>(fn: (q: <R extends QueryResultRow>(sql: string, params?: unknown[]) => Promise<R[]>) => Promise<T>): Promise<T> {
    if (!this.ready) throw new ServiceUnavailableException('Chưa kết nối được PostgreSQL.');
    const client = await this.pool.connect();
    let lost: Error | undefined;
    const onLost = (e: Error) => (lost = e); // same for a connection that drops in the middle of a transaction
    client.on('error', onLost);
    try {
      await client.query('BEGIN');
      const result = await fn(async (sql, params = []) => (await client.query(sql, params)).rows);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      lost ??= await this.rollback(client);
      throw err;
    } finally {
      client.removeListener('error', onLost);
      client.release(lost); // a broken connection is not used again
    }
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
