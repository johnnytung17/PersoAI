import { readFileSync } from 'fs';
import { join } from 'path';

export type MailConfig = { host: string; port: number; user: string; pass: string; fromName: string; appUrl: string; actionUrl: string; hours: [number, number] };

/**
 * Mail settings come from the environment, then from backend/.env. Only MAIL_* and APP_URL are read from that file:
 * loading all of it would also apply DEMO_TODAY and silently pin the date of a normal run.
 */
export function mailVars(env: NodeJS.ProcessEnv = process.env, file = join(__dirname, '..', '..', '.env')): Record<string, string> {
  const out: Record<string, string> = {};
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    /* no .env: environment variables only */
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(MAIL_[A-Z_]+|APP_URL)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  for (const [k, v] of Object.entries(env)) if (v !== undefined && (k.startsWith('MAIL_') || k === 'APP_URL')) out[k] = v;
  return out;
}

/** "7-21" → [7, 21]; anything invalid falls back to 7–21. */
export function parseHours(s: string | undefined): [number, number] {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec((s ?? '').trim());
  const from = Number(m?.[1]);
  const to = Number(m?.[2]);
  return m && from < to && to <= 24 ? [from, to] : [7, 21];
}

/** Real hour in Vietnam (UTC+7); DEMO_TODAY pins the date only. */
export function inHours([from, to]: [number, number], now = Date.now()): boolean {
  const h = new Date(now + 7 * 3600_000).getUTCHours();
  return h >= from && h < to;
}

/** Public base address of this backend as a phone sees it (a tunnel). Only https; http only for this computer (tests). Anything else = off. */
export function parseActionUrl(s: string | undefined): string {
  const url = (s ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url) ? url : '';
}

export function mailConfig(v: Record<string, string>): MailConfig {
  return {
    host: v.MAIL_HOST || 'smtp.gmail.com',
    port: Number(v.MAIL_PORT) || 465,
    user: (v.MAIL_USER ?? '').trim(),
    pass: (v.MAIL_PASS ?? '').replace(/\s/g, ''), // Google shows the App Password in groups of 4
    fromName: v.MAIL_FROM_NAME || 'PersoAI',
    appUrl: (v.APP_URL ?? '').trim(),
    actionUrl: parseActionUrl(v.MAIL_ACTION_URL),
    hours: parseHours(v.MAIL_HOURS),
  };
}

/** Sample and test accounts use domains that cannot receive mail; sending there only produces bounces that hurt the sender. */
export function isUndeliverable(email: string): boolean {
  const domain = email.toLowerCase().split('@').pop() ?? '';
  return /(^|\.)(test|demo|example|invalid|localhost)$/.test(domain) || /(^|\.)example\.(com|org|net)$/.test(domain);
}
