import { clientIp, publicUrl } from '../auth/beta';
import { Body, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.guard';
import { QuickActionsService } from './quick-actions.service';
import { QuickLinksService } from './quick-links.service';
import { DataService } from '../data/data.service';
import { TranslateService } from '../i18n/translate.service';
import { confirmPage, donePage, makeupPage, menuPage, messagePage, okPage } from './quick-pages';

const LIMIT_PER_MIN = 60;

/**
 * Pages behind the email buttons. GET only shows a page and never changes anything (mail scanners open links on their own);
 * a change needs a POST from the confirm button. No login: the secret in the link is the credential.
 */
@Public()
@Controller('q')
export class QuickActionsController {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly links: QuickLinksService,
private readonly actions: QuickActionsService,
    private readonly data: DataService,
    private readonly translator: TranslateService,
  ) {}

  /** The task titles in the account language; times and ids are untouched. */
  private async titles<T extends { title: string }>(userId: string, lang: 'vi' | 'en', rows: T[]): Promise<T[]> {
    const shown = await this.translator.translate(userId, lang, rows.map((r) => r.title)).catch(() => rows.map((r) => r.title));
    return rows.map((r, i) => ({ ...r, title: shown[i] }));
  }

  private allow(req: Request): boolean {
    const fwd = String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    const ip = publicUrl() ? clientIp(req) : fwd || req.socket.remoteAddress || '?';
    const now = Date.now();
    const recent = (this.hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= LIMIT_PER_MIN) return false;
    this.hits.set(ip, [...recent, now]);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < 60_000)) this.hits.delete(k);
    return true;
  }

  private send(res: Response, status: number, html: string): void {
    res
      .status(status)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      })
      .send(html);
  }

  private fail(res: Response, error: 'unknown' | 'expired'): void {
    if (error === 'unknown') this.send(res, 404, messagePage('Liên kết không hợp lệ · Invalid link', 'Liên kết này không đúng. Hãy mở lại từ email mới nhất. · This link is not valid. Open it again from the latest email.'));
    else this.send(res, 410, messagePage('Liên kết đã hết hạn · Link expired', 'Mỗi liên kết chỉ dùng được trong ngày gửi. Hãy mở PersoAI để chỉnh lịch. · A link works only on the day it was sent. Open PersoAI to change your plan.'));
  }

  @Get(':token')
  async show(@Param('token') token: string, @Query('a') a: unknown, @Query('s') s: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.allow(req)) return this.send(res, 429, messagePage('Quá nhiều lượt · Too many requests', 'Hãy thử lại sau một phút. · Try again in a minute.'));
    const r = await this.links.resolve(token);
    if ('error' in r) return this.fail(res, r.error);
    const acc = r.access;
    const uid = acc.userId;
    const lang = await this.data.userLang(uid);
    if (s === 'makeup') return this.send(res, 200, makeupPage(token, await this.titles(uid, lang, await this.actions.makeupOptions(acc)), lang));
    if (s === 'done') return this.send(res, 200, donePage(await this.titles(uid, lang, await this.actions.summary(acc)), lang));
    if (a === 'busy' || a === 'sick') return this.send(res, 200, confirmPage(token, a, await this.titles(uid, lang, await this.actions.openTasks(acc)), lang));
    if (a === 'ok') return this.send(res, 200, okPage(lang));
    return this.send(res, 200, menuPage(token, lang));
  }

  @Post(':token')
  async change(@Param('token') token: string, @Body() body: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.allow(req)) return this.send(res, 429, messagePage('Quá nhiều lượt · Too many requests', 'Hãy thử lại sau một phút. · Try again in a minute.'));
    const r = await this.links.resolve(token);
    if ('error' in r) return this.fail(res, r.error);
    const b = body ?? {};
    if (b.step === 'confirm' && (b.a === 'busy' || b.a === 'sick')) {
      await this.actions.dropToday(r.access, b.a);
      return void res.redirect(303, `/api/q/${token}?s=makeup`);
    }
    if (b.step === 'makeup') {
      const choices = new Map<number, string>();
      for (const [k, v] of Object.entries(b)) {
        const m = /^d_(\d+)$/.exec(k);
        if (m && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) choices.set(Number(m[1]), v);
      }
      await this.actions.saveMakeup(r.access, choices);
      return void res.redirect(303, `/api/q/${token}?s=done`);
    }
    return this.send(res, 400, messagePage('Yêu cầu không hợp lệ · Invalid request', 'Hãy mở lại liên kết từ email. · Open the link from the email again.'));
  }
}
