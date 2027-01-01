// The only way this backend talks to ai-service: one address, one shared key, and a watch on whether it is still alive.
import { randomBytes } from 'crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

const KEY_FILE = join(__dirname, '..', '..', '..', 'data', 'ai-service.key');

export function aiUrl(): string {
  return (process.env.PY_URL || 'http://localhost:5000').replace(/\/$/, '');
}

/**
 * ai-service answers about any student the caller names, so it only listens to callers that know this key: AI_SERVICE_KEY,
 * otherwise a file in data/ (not in git) written by whichever of the two services starts first. Read again for every call,
 * so the order in which they start does not matter.
 */
export function aiKey(): string {
  if (process.env.AI_SERVICE_KEY) return process.env.AI_SERVICE_KEY;
  const read = () => readFileSync(KEY_FILE, 'utf8').trim();
  try {
    return read();
  } catch {
    mkdirSync(dirname(KEY_FILE), { recursive: true });
    try {
      writeFileSync(KEY_FILE, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    } catch {
      /* ai-service wrote it in the meantime */
    }
    return read();
  }
}

const PULSE_MS = Number(process.env.AI_SILENT_MS) ? 1000 : 5000;
let onGpu = false;
/** How long ai-service may say nothing at all. On a processor alone one search keeps it busy for about 30 s. */
const silentMs = () => Number(process.env.AI_SILENT_MS) || (onGpu ? 20_000 : 45_000);

/**
 * fetch to ai-service. `timeoutMs` is for work that is slow but moving; a service that has stopped answering altogether
 * (not even /health) is given up on much earlier.
 */
export async function aiFetch(path: string, opts: { method?: string; body?: unknown; timeoutMs: number }): Promise<Response> {
  const ctrl = new AbortController();
  let heard = Date.now();
  const pulse = setInterval(() => {
    if (Date.now() - heard > silentMs()) return ctrl.abort(new Error('ai-service không còn phản hồi'));
    fetch(`${aiUrl()}/health`, { signal: AbortSignal.timeout(PULSE_MS) })
      .then(async (r) => {
        heard = Date.now();
        onGpu = String(((await r.json()) as { dense?: unknown }).dense ?? '').startsWith('cuda');
      })
      .catch(() => undefined);
  }, PULSE_MS);
  const limit = setTimeout(() => ctrl.abort(new Error(`quá ${opts.timeoutMs / 1000} giây`)), opts.timeoutMs);
  try {
    const res = await fetch(`${aiUrl()}${path}`, {
      method: opts.method ?? 'GET',
      headers: { 'X-AI-Key': aiKey(), ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
    // Read here, while the time limit still applies.
    return new Response(res.status === 204 ? null : await res.arrayBuffer(), { status: res.status, headers: res.headers });
  } finally {
    clearInterval(pulse);
    clearTimeout(limit);
  }
}
