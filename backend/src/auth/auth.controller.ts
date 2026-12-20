import { Body, Controller, Get, HttpCode, Post, Put, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { clearSessionCookie, CurrentUser, Public, setSessionCookie } from './auth.guard';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.register(body);
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.login(body);
    setSessionCookie(res, this.auth.issueToken(user.id));
    return { user };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    clearSessionCookie(res);
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentUser() userId: string) {
    const user = await this.auth.me(userId);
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
