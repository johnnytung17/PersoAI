import { Body, Controller, Get, HttpCode, Post, Put, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnyRole, clearSessionCookie, CurrentUser, Public, readCookie, setSessionCookie } from './auth.guard';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { PasswordResetService } from './password-reset.service';

@AnyRole()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly reset: PasswordResetService,
  ) {}

  @Public()
  @Post('register')
  async register(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.register(body, req.socket.remoteAddress ?? '?');
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // The socket address, not a forwarded header: anyone could write a new one for every guess.
    const user = await this.auth.login(body ?? {}, req.socket.remoteAddress ?? '?');
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }

  /** Sends a 6-digit code to the account's email. The answer never says whether the email is registered. */
  @Public()
  @Post('forgot')
  @HttpCode(200)
  forgot(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const fwd = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    this.reset.request(body?.email, fwd || req.socket.remoteAddress || '?');
    return { ok: true };
  }

  /** Sets the new password when the code is right; the user then logs in with it (no session is created here). */
  @Public()
  @Post('reset')
  @HttpCode(200)
  resetPassword(@Body() body: Record<string, unknown>) {
    return this.reset.reset(body ?? {});
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.revoke(readCookie(req.headers.cookie, SESSION_COOKIE));
    clearSessionCookie(res);
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentUser() userId: string) {
    const user = await this.auth.me(userId);
    if (!user) throw new UnauthorizedException('Tài khoản không còn tồn tại.');
    return { user };
  }

  /** Display language of the current account: { lang: 'vi' | 'en' }. */
  @Put('lang')
  async lang(@CurrentUser() userId: string, @Body() body: Record<string, unknown>) {
    const user = await this.auth.setLang(userId, body?.lang);
    if (!user) throw new UnauthorizedException('Tài khoản không còn tồn tại.');
    return { user };
  }

  /** Changes the avatar of the current account only; { avatar: null } goes back to the first letter of the name. */
  @Put('avatar')
  async avatar(@CurrentUser() userId: string, @Body() body: Record<string, unknown>) {
    const user = await this.auth.setAvatar(userId, body?.avatar);
    if (!user) throw new UnauthorizedException('Tài khoản không còn tồn tại.');
    return { user };
  }
}
