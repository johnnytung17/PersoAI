import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn } from 'child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'fs';
import { join } from 'path';
import { pipeline } from 'stream/promises';
import { databaseUrl } from './db-url';

const KEEP_DAYS = 14; // the privacy page states this number
const CHECK_MS = 30 * 60_000;
const FILE = /^persoai-auto-(\d{4}-\d{2}-\d{2})\.dump$/;

/** Real date in Vietnam; DEMO_TODAY does not apply to backups. */
const day = (now = Date.now()) => new Date(now + 7 * 3600_000).toISOString().slice(0, 10);

/**
 * One copy of the database per day in BACKUP_DIR (start-prod.ps1 -Beta sets it), copies older than 14 days are removed; off without it.
 * Only files with this service's own names are ever removed. Uploaded documents in data/ are not part of it.
 * Restore: docker exec -i persoai-postgres pg_restore -U persoai -d <new database> < file
 */
@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('BackupService');
  private readonly dir = process.env.BACKUP_DIR ?? '';
  private timer?: NodeJS.Timeout;
  private busy = false;

  onModuleInit(): void {
    if (!this.dir) return;
    void this.run();
    this.timer = setInterval(() => void this.run(), CHECK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async run(): Promise<void> {
    const file = join(this.dir, `persoai-auto-${day()}.dump`);
    if (this.busy || existsSync(file)) return;
    this.busy = true;
    try {
      mkdirSync(this.dir, { recursive: true });
      await this.dump(`${file}.part`);
      renameSync(`${file}.part`, file); // a name without .part is always a complete copy
      const oldest = day(Date.now() - KEEP_DAYS * 86_400_000);
      for (const f of readdirSync(this.dir)) if ((FILE.exec(f)?.[1] ?? oldest) < oldest) rmSync(join(this.dir, f));
      this.logger.log(`Đã sao lưu CSDL: ${file}`);
    } catch (e) {
      rmSync(`${file}.part`, { force: true });
      this.logger.error(`Chưa sao lưu được CSDL, sẽ thử lại sau 30 phút: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  private async dump(file: string): Promise<void> {
    const db = new URL(databaseUrl());
    const args = ['exec', process.env.DB_CONTAINER || 'persoai-postgres', 'pg_dump', '-Fc', '-U', db.username, '-d', db.pathname.slice(1)];
    const child = spawn('docker', args, { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-500)));
    const ended = new Promise<number | null>((ok, no) => child.on('error', no).on('close', ok));
    const [code] = await Promise.all([ended, pipeline(child.stdout, createWriteStream(file))]);
    if (code !== 0) throw new Error(err.trim() || `pg_dump: ${code}`);
  }
}
