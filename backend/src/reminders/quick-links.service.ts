import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { today } from '../common/dates';
import { DbService } from '../db/db.service';

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export type QuickAccess = { userId: string; day: string };
export type QuickResolve = { access: QuickAccess } | { error: 'unknown' | 'expired' };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Secret links for the buttons in the daily email: one per user and day, valid 24 hours and only on that day. */
@Injectable()
export class QuickLinksService {
  constructor(private readonly db: DbService) {}

  /** Makes (or replaces) the day's link. Only the hash is stored, so a copy of the database cannot be used to press the buttons. */
  async issue(userId: string, day: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.query(`DELETE FROM quick_link WHERE user_id = $1 AND expires_at < now() - interval '7 days'`, [userId]);
    await this.db.query(
      `INSERT INTO quick_link (user_id, day, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '24 hours')
       ON CONFLICT (user_id, day) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()`,
      [userId, day, hash(token)],
    );
    return token;
  }

  async resolve(token: string): Promise<QuickResolve> {
    if (!TOKEN_RE.test(token)) return { error: 'unknown' };
    const [row] = await this.db.query<{ user_id: string; day: string; live: boolean }>(
      `SELECT user_id, day, expires_at > now() AS live FROM quick_link WHERE token_hash = $1`,
      [hash(token)],
    );
    if (!row) return { error: 'unknown' };
    return row.live && row.day === today() ? { access: { userId: row.user_id, day: row.day } } : { error: 'expired' };
  }
}
