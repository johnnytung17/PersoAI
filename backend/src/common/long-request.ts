import { CallHandler, Controller, ExecutionContext, Get, Injectable, NestInterceptor, NotFoundException, Param } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import { from, lastValueFrom, Observable } from 'rxjs';
import { AnyRole, AuthedRequest, CurrentUser } from '../auth/auth.guard';

/** Cloudflare gives up on an answer after about 120 s, while reading a scanned PDF or writing questions may take minutes. */
const ANSWER_WITHIN_MS = Number(process.env.LONG_REQUEST_MS) || 45_000;
/** How long one question "is it done?" waits for the result. */
const POLL_MS = Math.min(ANSWER_WITHIN_MS, 25_000);
const KEEP_MS = 10 * 60_000;

type Outcome = { value: unknown } | { error: unknown };
const jobs = new Map<string, { uid: string; outcome: Promise<Outcome> }>();

const PENDING = Symbol('pending');
const wait = (p: Promise<Outcome>, ms: number): Promise<Outcome | typeof PENDING> => {
  let timer: NodeJS.Timeout;
  return Promise.race([p, new Promise<typeof PENDING>((r) => (timer = setTimeout(() => r(PENDING), ms)))]).finally(() => clearTimeout(timer));
};
const unwrap = (o: Outcome): unknown => {
  if ('error' in o) throw o.error; // answered by the filters exactly as if the request had waited
  return o.value;
};

/**
 * A slow request from a page that said it can wait (`X-Long-Request: 1`) is answered with 202 and a job number after a while;
 * the work goes on and the page collects the result from /api/jobs/<id>. Results live in memory and go with a restart.
 */
@Injectable()
export class LongRequestInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const uid = req.userId;
    if (!uid || req.headers['x-long-request'] !== '1') return next.handle();
    const outcome: Promise<Outcome> = lastValueFrom(next.handle(), { defaultValue: undefined }).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    return from(
      wait(outcome, ANSWER_WITHIN_MS).then((first) => {
        if (first !== PENDING) return unwrap(first);
        const job = randomUUID();
        jobs.set(job, { uid, outcome });
        void outcome.then(() => setTimeout(() => jobs.delete(job), KEEP_MS).unref());
        ctx.switchToHttp().getResponse<Response>().status(202);
        return { job };
      }),
    );
  }
}

@AnyRole()
@Controller('jobs')
export class JobsController {
  /** The result once it is there; otherwise the job number again after a while, and the page asks once more. */
  @Get(':id')
  async result(@CurrentUser() uid: string, @Param('id') id: string) {
    const job = jobs.get(id);
    if (!job || job.uid !== uid) throw new NotFoundException('Không còn kết quả của việc này. Hãy tải lại trang để xem.');
    const o = await wait(job.outcome, POLL_MS);
    return o === PENDING ? { job: id } : unwrap(o);
  }
}
