import { HttpException } from '@nestjs/common';
import { json, type NextFunction, type Request, type Response } from 'express';

const SMALL = 256 * 1024;
const small = json({ limit: SMALL });
// Documents are sent as base64 in JSON: a 20 MB file ≈ 27 MB string (the 20 MB limit is re-checked in DataService).
const LARGE = 28 * 1024 * 1024;
const large = json({ limit: LARGE });

/** Reads JSON bodies. Large ones are only read from a caller with a session; strangers cannot fill the memory with them. */
export function jsonBody(hasSession: (req: Request) => boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const length = Number(req.headers['content-length']);
    // Without a length (chunked) the small parser counts and stops at its own limit.
    if (length > SMALL && !hasSession(req)) {
      const refuse = () => next(new HttpException('Bạn cần đăng nhập.', 401));
      if (length > LARGE) {
        res.setHeader('Connection', 'close'); // the rest is not read
        return refuse();
      }
      // Thrown away as it arrives: closing early would reach someone whose session has expired as a proxy error.
      req.once('end', refuse);
      req.resume();
      return;
    }
    (hasSession(req) ? large : small)(req, res, next);
  };
}
