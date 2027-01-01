import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnyRole, clearSessionCookie, CurrentUser } from '../auth/auth.guard';
import { AccountService } from './account.service';

@AnyRole()
@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('export')
  async export(@CurrentUser() uid: string, @Res({ passthrough: true }) res: Response) {
    const data = await this.account.export(uid);
    res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="persoai-du-lieu.json"' });
    return data;
  }

  /** Deletes the logged-in account and all its data; needs the password again. */
  @Post('delete')
  @HttpCode(200)
  async remove(@CurrentUser() uid: string, @Body() body: { password?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.account.remove(uid, body?.password, req.socket.remoteAddress ?? '?');
    clearSessionCookie(res);
    return { ok: true };
  }
}
