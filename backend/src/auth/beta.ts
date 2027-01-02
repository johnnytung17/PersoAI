import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Request } from 'express';
import type { DbService } from '../db/db.service';

/**
 * Invite-only beta. BETA_INVITE and PUBLIC_URL come from the environment only (start-prod.ps1 -Beta sets them), so a test or a
 * development run is never switched into beta by a file. Only BETA_SURVEY_URL may also be written in backend/.env.
 */
export function inviteOnly(): boolean {
  return process.env.BETA_INVITE === 'on';
}

/** The https address people outside this computer use, without a trailing slash; '' = not published. */
export function publicUrl(): string {
  const url = (process.env.PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+$/i.test(url) ? url : '';
}

export function surveyUrl(file = join(__dirname, '..', '..', '.env')): string {
  let url = process.env.BETA_SURVEY_URL;
  if (url === undefined) {
    try {
      url = /^\s*BETA_SURVEY_URL\s*=\s*(.*?)\s*$/m.exec(readFileSync(file, 'utf8'))?.[1];
    } catch {
      /* no .env */
    }
  }
  url = (url ?? '').trim();
  return /^https:\/\/\S+$/i.test(url) ? url : '';
}

/**
 * The address a limit is counted for. Published: every request arrives from this computer's proxy, so the last entry of
 * X-Forwarded-For (written by the nearest proxy, unlike the earlier ones a caller can invent) is used. Otherwise the socket.
 */
export function clientIp(req: Pick<Request, 'headers' | 'socket'>): string {
  const forwarded = publicUrl() ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
  return forwarded || req.socket.remoteAddress || '?';
}

export const inviteHash = (token: string) => createHash('sha256').update(`invite:${token}`).digest('hex');

const OPEN = 'used_at IS NULL AND expires_at > now()';

/** The email an unused, unexpired invite link was made for. */
export async function invitedEmail(db: DbService, token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || !/^[\w-]{20,100}$/.test(token)) return null;
  const [row] = await db.query<{ email: string }>(`SELECT email FROM beta_invite WHERE token_hash = $1 AND ${OPEN}`, [inviteHash(token)]);
  return row?.email ?? null;
}

/** For "Continue with Google", where Google has proved the email and no link is needed. */
export async function isInvited(db: DbService, email: string): Promise<boolean> {
  return (await db.query(`SELECT 1 FROM beta_invite WHERE email = $1 AND ${OPEN}`, [email])).length > 0;
}

export async function useInvite(db: DbService, email: string): Promise<void> {
  await db.query('UPDATE beta_invite SET used_at = now() WHERE email = $1', [email]);
}
