import { CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE, SESSION_MS } from './auth.service';

const PUBLIC_KEY = 'isPublic';
/** Marks a route that needs no session (register, login, health). By default every route needs a session. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

const ANY_ROLE_KEY = 'anyRole';
/** Marks the routes a mentor account may use. By default a route belongs to a student's own study, so mentors get 403. */
export const AnyRole = () => SetMetadata(ANY_ROLE_KEY, true);

export type AuthedRequest = Request & { userId?: string };

/** owner_id of the current session; only usable on routes that passed AccessGuard. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest<AuthedRequest>().userId as string);

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined; // malformed escape such as "%": same as no session (401), not a server error
      }
    }
  }
  return undefined;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: SESSION_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
}

/** Global guard (AUTH-02, AUTH-03): without a valid session → 401; with one, attaches userId and extends the session by 8 more hours. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const http = ctx.switchToHttp();
    const req = http.getRequest<AuthedRequest>();
    const session = this.auth.readToken(readCookie(req.headers.cookie, SESSION_COOKIE));
    const role = session && (await this.auth.sessionRole(session));
    if (!session || !role) throw new UnauthorizedException('Bạn cần đăng nhập.');
    if (role === 'mentor' && !this.reflector.getAllAndOverride<boolean>(ANY_ROLE_KEY, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException('Chức năng này chỉ dành cho tài khoản học viên.');
    }
    req.userId = session.userId;
    setSessionCookie(http.getResponse<Response>(), this.auth.issueToken(session.userId, Date.now(), session));
    return true;
  }
}
