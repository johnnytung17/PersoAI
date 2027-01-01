import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { readFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { Socket } from 'net';
import { join } from 'path';
import { Pool, PoolClient } from 'pg';
import { databaseUrl, sandboxPassword } from '../db/db-url';

export const SANDBOX_DB = 'persoai_sandbox';
export const SANDBOX_ROLE = 'sv_sandbox';
export const STATEMENT_TIMEOUT_MS = 2000;
export const DISPLAY_ROWS = 200;
export const GRADING_ROWS = 1000;
/** Most bytes one run may send back. The row limit alone lets a single cell be hundreds of MB, more than Node can hold. */
export const MAX_RESULT_BYTES = 2 * 1024 * 1024;

/** How long a run waits for its turn when everybody is running slow statements: four run at a time, each for 2 s at most. */
const QUEUE_MS = 15_000;
/** Runs of one student that may wait behind the one that is running. */
const MAX_WAITING = 3;

/** The database repeats the offending value in its message, however long that is. */
const MAX_ERROR = 500;

export type SandboxResult = {
  columns: string[];
  rows: unknown[][]; // at most `limit` rows
  truncated: boolean; // more rows existed than `limit`
  rowCount: number | null; // affected rows for INSERT/UPDATE/DELETE
  ms: number;
};

export class SandboxSqlError extends Error {
  constructor(
    message: string,
    readonly timeout = false,
  ) {
    super(message.length > MAX_ERROR ? `${message.slice(0, MAX_ERROR)}…` : message);
  }
}

/** Closes itself once the database has sent more than MAX_RESULT_BYTES; every run has a connection of its own. */
class CappedSocket extends Socket {
  tooBig = false;
  constructor() {
    super();
    let received = 0;
    this.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received <= MAX_RESULT_BYTES || this.tooBig) return;
      this.tooBig = true;
      this.destroy(new Error('Kết quả quá lớn'));
    });
  }
}

function stmtName(): string {
  return `q${randomBytes(8).toString('hex')}`;
}

function dbUrl(base: string, patch: { database?: string; user?: string; password?: string }): string {
  const u = new URL(base);
  if (patch.database) u.pathname = `/${patch.database}`;
  if (patch.user) u.username = patch.user;
  if (patch.password !== undefined) u.password = patch.password;
  return u.toString();
}

/**
 * Practice sandbox: its own database `persoai_sandbox` with sample tables, and a low-privilege role `sv_sandbox`.
 * Every statement runs in a transaction that is ALWAYS rolled back, so the data never changes (HND-02).
 */
@Injectable()
export class SandboxService {
  private readonly logger = new Logger('SandboxService');
  private pool: Pool | null = null;
  private ensuring: Promise<void> | null = null;
  private readonly turns = new Map<string, { last: Promise<unknown>; n: number }>();

  /** Create the database, role and sample data when missing (idempotent), then open the student pool. */
  ensure(): Promise<void> {
    if (!this.ensuring) {
      this.ensuring = this.setup().catch((err) => {
        this.ensuring = null; // try again on the next request
        this.logger.warn(`Chưa dựng được sandbox: ${(err as Error).message}`);
        throw new ServiceUnavailableException('Chưa kết nối được CSDL thực hành (sandbox).');
      });
    }
    return this.ensuring;
  }

  private async setup(): Promise<void> {
    const base = databaseUrl();
    const password = sandboxPassword();
    if (!/^[A-Za-z0-9_.-]{6,64}$/.test(password)) throw new Error('SANDBOX_DB_PASSWORD chỉ gồm chữ, số, _ . - (6–64 ký tự).');

    const admin = new Pool({ connectionString: base, connectionTimeoutMillis: 3000 });
    try {
      const { rows: has } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [SANDBOX_DB]);
      if (!has.length) await admin.query(`CREATE DATABASE ${SANDBOX_DB}`);
      const { rows: role } = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [SANDBOX_ROLE]);
      const options = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`;
      await admin.query(`${role.length ? 'ALTER' : 'CREATE'} ROLE ${SANDBOX_ROLE} ${options}`);
      await admin.query(`ALTER ROLE ${SANDBOX_ROLE} SET statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`);
      await admin.query(`ALTER ROLE ${SANDBOX_ROLE} SET lock_timeout = '500ms'`);
      await admin.query(`ALTER ROLE ${SANDBOX_ROLE} SET idle_in_transaction_session_timeout = '10s'`);
      // The student role must not be able to connect to the application database at all.
      const { rows: main } = await admin.query<{ name: string }>('SELECT quote_ident(current_database()) AS name');
      await admin.query(`REVOKE CONNECT ON DATABASE ${main[0].name} FROM PUBLIC`);
    } finally {
      await admin.end();
    }

    const owner = new Pool({ connectionString: dbUrl(base, { database: SANDBOX_DB }), connectionTimeoutMillis: 3000 });
    try {
      await owner.query(readFileSync(join(__dirname, '..', '..', 'db', 'sandbox', 'schema.sql'), 'utf8'));
      // Functions that run SQL given as a string (or change settings) would get around the text checks in sql-guard.
      await owner.query(`
        DO $$
        DECLARE f regprocedure;
        BEGIN
          FOR f IN SELECT oid FROM pg_proc WHERE pronamespace = 'pg_catalog'::regnamespace
            AND (proname ~ '^(query|table|cursor|schema|database)_to_xml' OR proname IN ('ts_stat', 'ts_rewrite', 'set_config', 'array_fill'))
          LOOP
            EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
          END LOOP;
        END $$`);
    } finally {
      await owner.end();
    }

    this.pool = new Pool({
      connectionString: dbUrl(base, { database: SANDBOX_DB, user: SANDBOX_ROLE, password }),
      max: 4,
      connectionTimeoutMillis: QUEUE_MS,
      stream: () => new CappedSocket(),
    });
    this.pool.on('error', (e) => this.logger.warn(`Kết nối sandbox lỗi: ${e.message}`));
    this.logger.log('Sandbox sẵn sàng.');
  }

  /** Connection string of the student role (used by tests that check what the role can and cannot do). */
  async studentUrl(): Promise<string> {
    await this.ensure();
    const base = databaseUrl();
    return dbUrl(base, { database: SANDBOX_DB, user: SANDBOX_ROLE, password: sandboxPassword() });
  }

  /** One run at a time per student, so that nobody can hold all the connections; the next ones wait behind it. */
  async runFor(uid: string, ...args: Parameters<SandboxService['run']>): ReturnType<SandboxService['run']> {
    const t = this.turns.get(uid) ?? { last: Promise.resolve(), n: 0 };
    if (t.n > MAX_WAITING) throw new HttpException('Các câu lệnh trước của bạn vẫn đang chạy. Bạn đợi một lát nhé.', 429);
    t.n++;
    const mine = t.last.then(() => this.run(...args));
    t.last = mine.catch(() => undefined);
    this.turns.set(uid, t);
    try {
      return await mine;
    } finally {
      if (--t.n === 0) this.turns.delete(uid);
    }
  }

  /**
   * Run one checked statement in a transaction that is always rolled back.
   * `kind` 'select' wraps the text so at most `limit`+1 rows are fetched; 'dml' returns the affected row count.
   * `before` (trusted statements) changes the sample rows first, in the same transaction.
   * `then` (a trusted SELECT) runs in the same transaction after the statement, to show what the data looks like afterwards.
   */
  async run(sql: string, kind: 'select' | 'dml', opts: { limit?: number; then?: string; before?: string } = {}): Promise<SandboxResult & { after?: SandboxResult }> {
    await this.ensure();
    const limit = opts.limit ?? DISPLAY_ROWS;
    const client = await (this.pool as Pool).connect().catch((e: Error) => {
      this.logger.warn(`Không lấy được kết nối sandbox: ${e.message}`);
      throw new ServiceUnavailableException('Nhiều người đang chạy SQL cùng lúc nên chưa tới lượt bạn. Bạn thử lại sau ít giây.');
    });
    // Dropping mid-query is reported by the query itself; without a listener the event would end the whole process.
    client.on('error', (e) => this.logger.warn(`Kết nối sandbox lỗi: ${e.message}`));
    let broken = true; // always drop the connection: prepared statement names and session state must not live on
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      if (opts.before) await client.query(opts.before);
      const main = await this.exec(client, sql, kind, limit);
      const after = opts.then ? await this.exec(client, opts.then, 'select', limit) : undefined;
      return after ? { ...main, after } : main;
    } catch (err) {
      const e = err as { message?: string; code?: string };
      if (e instanceof SandboxSqlError) throw e;
      if ((client as unknown as { connection?: { stream?: CappedSocket } }).connection?.stream?.tooBig)
        throw new SandboxSqlError(`Kết quả lớn hơn ${MAX_RESULT_BYTES / 1024 / 1024} MB nên bị dừng. Hãy chọn ít cột hoặc ít dòng hơn.`);
      if (e.code === '57014') throw new SandboxSqlError(`Câu lệnh chạy quá ${STATEMENT_TIMEOUT_MS / 1000} giây nên bị dừng.`, true);
      if (e.code === '53200') throw new SandboxSqlError('Câu lệnh dùng quá nhiều bộ nhớ nên bị dừng.'); // the limit is set in docker-compose.yml
      if (e.code && /^(22|23|42|40|55|0A|54)/.test(e.code)) throw new SandboxSqlError(e.message ?? 'Lỗi SQL.');
      throw new ServiceUnavailableException('Sandbox gặp lỗi, bạn thử lại sau.');
    } finally {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* the connection is destroyed anyway */
      }
      client.release(broken);
    }
  }

  private async exec(client: PoolClient, sql: string, kind: 'select' | 'dml', limit: number): Promise<SandboxResult> {
    const t0 = performance.now();
    if (kind === 'select') {
      // "\n)" so a trailing "-- comment" in the student's text cannot swallow the closing bracket.
      // A named statement forces the extended protocol, which accepts exactly one statement (node-pg runs an unnamed query
      // without parameters through the simple protocol, which would execute "a; b"). The connection is destroyed after each run.
      const res = await client.query({ name: stmtName(), text: `SELECT * FROM (\n${sql}\n) AS _q LIMIT ${limit + 1}`, values: [], rowMode: 'array' });
      const truncated = res.rows.length > limit;
      return {
        columns: res.fields.map((f) => f.name),
        rows: truncated ? res.rows.slice(0, limit) : res.rows,
        truncated,
        rowCount: null,
        ms: Math.round(performance.now() - t0),
      };
    }
    const res = await client.query({ name: stmtName(), text: sql, values: [], rowMode: 'array' });
    return { columns: [], rows: [], truncated: false, rowCount: res.rowCount ?? 0, ms: Math.round(performance.now() - t0) };
  }
}
