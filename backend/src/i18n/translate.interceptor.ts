import { CallHandler, ExecutionContext, HttpException, Injectable, Logger, NestInterceptor, StreamableFile } from '@nestjs/common';
import { from, Observable, of, throwError } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { AuthedRequest } from '../auth/auth.guard';
import { DataService } from '../data/data.service';
import { ECHO_KEYS, Lang, SKIP_KEYS, TEXT_KEYS, textSlots } from './text';
import { TranslateService } from './translate.service';

// Left as they are: sign-in (no user yet, the pages translate those messages), the assistant chat (answers in the language
// already), the mentor chat and the study log (private, never sent to the model), data export and the public email pages.
// /jobs hands over an answer that was already translated.
const UNTOUCHED = /^\/api\/(auth|qa|chat|account|logs|q|health|jobs)(\/|$)|\/page\/\d+$/;
// The lesson content is shown as written (it has code and SQL in it); only its error messages are translated.
const VERBATIM = /^\/api\/lessons(\/|$)/;
// Under /mentor, "name" is a person.
const PEOPLE = /^\/api\/mentor(\/|$)/;

/** Shows every response in the language of the account, and puts originals back into what the screen sends. */
@Injectable()
export class TranslateInterceptor implements NestInterceptor {
  private readonly logger = new Logger('TranslateInterceptor');

  constructor(
    private readonly data: DataService,
    private readonly translator: TranslateService,
  ) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const uid = req.userId;
    const path = req.path;
    if (!uid || UNTOUCHED.test(path)) return next.handle();
    const lang = await this.data.userLang(uid);
    await this.restoreRequest(uid, lang, req).catch((e: Error) => this.logger.warn(`restore: ${e.message}`));
    return next.handle().pipe(
      mergeMap((body) => (VERBATIM.test(path) ? of(body) : from(this.translateBody(uid, lang, path, body)))),
      catchError((e: unknown) => from(this.translateError(uid, lang, e)).pipe(mergeMap((err) => throwError(() => err)))),
    );
  }

  private async restoreRequest(uid: string, lang: Lang, req: AuthedRequest): Promise<void> {
    const query = { ...(req.query as Record<string, unknown>) };
    const slots = [...textSlots(req.body, ECHO_KEYS, new Set()), ...textSlots(query, ECHO_KEYS, new Set())];
    if (!slots.length) return;
    const back = await this.translator.restore(uid, lang, slots.map((s) => s.get()));
    slots.forEach((s, i) => s.set(back[i]));
    Object.defineProperty(req, 'query', { value: query, configurable: true }); // Express parses req.query anew on every read
  }

  private async translateBody(uid: string, lang: Lang, path: string, body: unknown): Promise<unknown> {
    if (!body || typeof body !== 'object' || Buffer.isBuffer(body) || body instanceof StreamableFile) return body;
    try {
      const copy = JSON.parse(JSON.stringify(body)) as unknown;
      const skip = PEOPLE.test(path) ? new Set([...SKIP_KEYS, 'name']) : SKIP_KEYS;
      const slots = textSlots(copy, TEXT_KEYS, skip);
      const shown = await this.translator.translate(uid, lang, slots.map((s) => s.get()), slots.map((s) => s.free === true));
      slots.forEach((s, i) => s.set(shown[i]));
      return copy;
    } catch (e) {
      this.logger.warn(`translate ${path}: ${(e as Error).message}`);
      return body; // showing the stored language is better than failing the screen
    }
  }

  private async translateError(uid: string, lang: Lang, e: unknown): Promise<unknown> {
    if (!(e instanceof HttpException)) return e;
    const res = e.getResponse();
    const message = typeof res === 'string' ? res : (res as { message?: unknown }).message;
    if (typeof message !== 'string') return e;
    const [shown] = await this.translator.translate(uid, lang, [message]).catch(() => [message]);
    return new HttpException(typeof res === 'string' ? shown : { ...res, message: shown }, e.getStatus());
  }
}
