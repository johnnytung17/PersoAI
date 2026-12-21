import type { NextFunction, Request, Response } from 'express';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A request that came through a tunnel or reverse proxy (it carries forwarded headers, or its Host is not this computer).
 * The tunnel makes the backend reachable from the Internet, so such requests may only reach the email-button pages.
 */
export function isPublicRequest(req: Pick<Request, 'headers'>): boolean {
  const h = req.headers;
  if (h['x-forwarded-for'] || h['x-forwarded-host'] || h['cf-connecting-ip'] || h['forwarded']) return true;
  const host = String(h.host ?? '').replace(/:\d+$/, '').toLowerCase();
  return host !== '' && !LOCAL_HOSTS.has(host);
}

/** Set PUBLIC_GATE=off only when the whole app is deployed behind a proxy on purpose. */
export function publicGate(req: Request, res: Response, next: NextFunction): void {
  if (process.env.PUBLIC_GATE === 'off' || !isPublicRequest(req) || req.path.startsWith('/api/q/')) return next();
  res.status(404).type('text/plain').send('Not found');
}
