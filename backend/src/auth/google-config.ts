import { readFileSync } from 'fs';
import { join } from 'path';

export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string; tokenUrl: string; appUrl: string };

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const LOCAL_URL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i;

/** From the environment, then from backend/.env. Only GOOGLE_* and APP_URL are read from that file (see mailVars). */
export function googleVars(env: NodeJS.ProcessEnv = process.env, file = join(__dirname, '..', '..', '.env')): Record<string, string> {
  const out: Record<string, string> = {};
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    /* no .env: environment variables only */
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(GOOGLE_[A-Z_]+|APP_URL)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  for (const [k, v] of Object.entries(env)) if (v !== undefined && (k.startsWith('GOOGLE_') || k === 'APP_URL')) out[k] = v;
  return out;
}

/** null = no client ID or secret: "Continue with Google" is off. */
export function googleConfig(v: Record<string, string> = googleVars()): GoogleConfig | null {
  const clientId = (v.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (v.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) return null;
  // The client secret is sent to this address, so anything but Google is accepted only on this computer (tests).
  const token = (v.GOOGLE_TOKEN_URL ?? '').trim();
  return {
    clientId,
    clientSecret,
    redirectUri: (v.GOOGLE_REDIRECT_URI ?? '').trim() || `http://localhost:${Number(process.env.PORT) || 4000}/api/auth/google/callback`,
    tokenUrl: LOCAL_URL.test(token) ? token : GOOGLE_TOKEN_URL,
    appUrl: ((v.APP_URL ?? '').trim() || 'http://localhost:3000').replace(/\/+$/, ''),
  };
}
