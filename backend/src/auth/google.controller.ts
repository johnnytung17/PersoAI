import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { AnyRole, Public, readCookie, setSessionCookie } from './auth.guard';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { clientIp } from './beta';
import { CONFIRM_MS, GoogleAuthService, OAUTH_MS, OAuthState, Pending } from './google.service';

export const OAUTH_COOKIE = 'persoai_oauth';
export const PENDING_COOKIE = 'persoai_pending';
export const CONFIRM_COOKIE = 'persoai_confirm';

const cookie = (path: string): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path });
const FLOW = cookie('/api/auth/google');
const CONFIRM = cookie('/api/account');

/** "Continue with Google": authorization code flow. The browser only ever gets PersoAI's own cookies. */
@AnyRole()
@Controller('auth')
export class GoogleAuthController {
  constructor(
    private readonly google: GoogleAuthService,
    private readonly auth: AuthService,
  ) {}

  /** Which sign-in buttons the page may show. */
  @Public()
  @Get('providers')
  providers() {
    return { google: this.google.config !== null };
  }

  @Public()
  @Get('google/start')
  async start(@Query('intent') intent: string, @Query('lang') lang: string, @Req() req: Request, @Res() res: Response) {
    let uid: string | undefined;
    if (intent === 'delete') {
      const session = this.auth.readToken(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!session || !(await this.auth.sessionRole(session))) throw new UnauthorizedException('Bạn cần đăng nhập.');
      uid = session.userId;
    }
    const { url, state } = this.google.start(uid ? 'delete' : 'login', lang === 'en' ? 'en' : 'vi', uid);
    res.cookie(OAUTH_COOKIE, this.auth.seal('oauth', state, OAUTH_MS), { ...FLOW, maxAge: OAUTH_MS });
    res.redirect(url);
  }

  @Public()
  @Get('google/callback')
  async callback(@Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const app = this.google.config?.appUrl;
    if (!app) return void res.status(404).type('text/plain').send('Not found');
    const saved = this.auth.open<OAuthState>('oauth', readCookie(req.headers.cookie, OAUTH_COOKIE));
    res.clearCookie(OAUTH_COOKIE, FLOW);
    const page = saved?.intent === 'delete' ? '/quyen-rieng-tu' : '/dang-nhap';
    const back = (code: string) => res.redirect(`${app}${page}?google=${code}`);
    // The state proves the answer belongs to a sign-in started in this browser.
    if (!saved || query.state !== saved.state) return back('failed');
    if (typeof query.code !== 'string') return back(query.error === 'access_denied' ? 'cancelled' : 'failed');
    const identity = await this.google.identify(query.code, saved);
    if (!identity) return back('failed');
    try {
      if (saved.intent === 'delete') {
        const session = this.auth.readToken(readCookie(req.headers.cookie, SESSION_COOKIE));
        if (!session || session.userId !== saved.uid || !(await this.auth.sessionRole(session))) return back('failed');
        if (!(await this.google.isLinkedTo(session.userId, identity.sub))) return back('wrong');
        res.cookie(CONFIRM_COOKIE, this.auth.seal('confirm', { uid: session.userId }, CONFIRM_MS), { ...CONFIRM, maxAge: CONFIRM_MS });
        return back('confirmed');
      }
      const outcome = await this.google.resolve(identity, saved.lang);
      if ('error' in outcome) return back(outcome.error);
      if ('pending' in outcome) {
        res.cookie(PENDING_COOKIE, this.auth.seal('pending', outcome.pending, OAUTH_MS), { ...FLOW, maxAge: OAUTH_MS });
        return res.redirect(`${app}${outcome.pending.kind === 'new' ? '/dang-ky/google' : '/dang-nhap/lien-ket'}`);
      }
      const user = await this.auth.me(outcome.user);
      if (!user) return back('failed');
      setSessionCookie(res, this.auth.issueToken(user.id));
      res.redirect(`${app}${user.role === 'mentor' ? '/mentor' : user.hasProfile ? '/' : '/khao-sat'}`);
    } catch {
      back('failed'); // e.g. the database is not reachable: the browser must land on a page, not on an error body
    }
  }

  private pending(req: Request, kind?: Pending['kind']): Pending {
    const p = this.auth.open<Pending>('pending', readCookie(req.headers.cookie, PENDING_COOKIE));
    if (!p || (kind && p.kind !== kind)) throw new BadRequestException('Phiên đăng nhập Google đã hết hạn. Hãy bấm "Tiếp tục với Google" lại.');
    return p;
  }

  @Public()
  @Get('google/pending')
  show(@Req() req: Request) {
    const p = this.pending(req);
    return { kind: p.kind, email: p.email, name: p.name };
  }

  @Public()
  @Post('google/complete')
  async complete(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.google.complete(this.pending(req, 'new'), body ?? {});
    res.clearCookie(PENDING_COOKIE, FLOW);
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }

  @Public()
  @Post('google/link')
  @HttpCode(200)
  async link(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.google.linkWithPassword(this.pending(req, 'link'), body?.password, clientIp(req));
    res.clearCookie(PENDING_COOKIE, FLOW);
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }
}
