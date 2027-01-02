import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnyRole, clearSessionCookie, CurrentUser, readCookie } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { clientIp } from '../auth/beta';
import { CONFIRM_COOKIE } from '../auth/google.controller';
import { AccountService } from './account.service';

@AnyRole()
@Controller('account')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly auth: AuthService,
  ) {}

  @Get('export')
  async export(@CurrentUser() uid: string, @Res({ passthrough: true }) res: Response) {
    const data = await this.account.export(uid);
    res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="persoai-du-lieu.json"' });
    return data;
  }

  /** Deletes the logged-in account and all its data; needs the password again, or for an account without one, a fresh Google confirmation. */
  @Post('delete')
  @HttpCode(200)
  async remove(@CurrentUser() uid: string, @Body() body: { password?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const confirmed = this.auth.open<{ uid: string }>('confirm', readCookie(req.headers.cookie, CONFIRM_COOKIE))?.uid === uid;
    await this.account.remove(uid, body?.password, clientIp(req), confirmed);
    res.clearCookie(CONFIRM_COOKIE, { path: '/api/account' });
    clearSessionCookie(res);
    return { ok: true };
  }
}
