import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { DbService } from '../db/db.service';
import { AuthService, AuthUser, Lang, Role } from './auth.service';
import { inviteOnly, isInvited, useInvite } from './beta';
import { GOOGLE_AUTH_URL, GoogleConfig, googleConfig } from './google-config';

export const OAUTH_MS = 10 * 60_000;
export const CONFIRM_MS = 5 * 60_000;

export type Intent = 'login' | 'delete';
/** Kept in a signed cookie between the redirect to Google and the way back. */
export type OAuthState = { state: string; nonce: string; verifier: string; intent: Intent; lang: Lang; uid?: string };
/** A Google sign-in that still needs an answer from the user: new account, or the password of an existing one. */
export type Pending = { kind: 'new' | 'link'; sub: string; email: string; name: string; authoritative: boolean; lang: Lang; userId?: string };
export type Identity = { sub: string; email: string; name: string; verified: boolean; authoritative: boolean };
/** `error` is a short code put in the address of the web page; it never carries the email. */
export type Outcome = { user: string } | { pending: Pending } | { error: 'unverified' | 'other_google' | 'not_invited' };

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger('GoogleAuthService');
  readonly config: GoogleConfig | null = googleConfig();

  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
  ) {}

  private required(): GoogleConfig {
    if (!this.config) throw new NotFoundException('Đăng nhập bằng Google chưa được cấu hình.');
    return this.config;
  }

  /** The address at Google, and what must be remembered to check the answer. */
  start(intent: Intent, lang: Lang, uid?: string): { url: string; state: OAuthState } {
    const cfg = this.required();
    const random = () => randomBytes(32).toString('base64url');
    const state: OAuthState = { state: random(), nonce: random(), verifier: random(), intent, lang, uid };
    const url = new URL(GOOGLE_AUTH_URL);
    url.search = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: state.state,
      nonce: state.nonce,
      code_challenge: createHash('sha256').update(state.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { url: url.toString(), state };
  }

  /**
   * Exchanges the code for an ID token and returns who it names; null when anything does not match. The token comes straight
   * from Google over HTTPS, authenticated with the client secret, so its claims are checked but not its signature.
   */
  async identify(code: string, saved: OAuthState): Promise<Identity | null> {
    const cfg = this.required();
    try {
      const res = await fetch(cfg.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: cfg.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: saved.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        this.logger.warn(`Google từ chối đổi mã: HTTP ${res.status}`);
        return null;
      }
      const { id_token } = (await res.json()) as { id_token?: unknown };
      if (typeof id_token !== 'string') return null;
      const c = JSON.parse(Buffer.from(id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
      const ok =
        (c.iss === 'https://accounts.google.com' || c.iss === 'accounts.google.com') &&
        c.aud === cfg.clientId &&
        typeof c.exp === 'number' && c.exp * 1000 > Date.now() &&
        c.nonce === saved.nonce &&
        typeof c.sub === 'string' && c.sub.length > 0 && c.sub.length <= 255 &&
        typeof c.email === 'string' && c.email.length <= 120;
      if (!ok) {
        this.logger.warn('ID token của Google không hợp lệ.');
        return null;
      }
      const email = (c.email as string).trim().toLowerCase();
      const verified = c.email_verified === true || c.email_verified === 'true';
      // Google answers for the address only for Gmail and Google Workspace (`hd`) accounts.
      const authoritative = verified && (email.endsWith('@gmail.com') || typeof c.hd === 'string');
      const name = typeof c.name === 'string' ? c.name : '';
      return { sub: c.sub as string, email, name, verified, authoritative };
    } catch (err) {
      this.logger.warn(`Không đổi được mã với Google: ${(err as Error).message}`);
      return null;
    }
  }

  /** Who this Google account is in PersoAI. Accounts are found by `sub`; the email only proposes an existing one. */
  async resolve(id: Identity, lang: Lang): Promise<Outcome> {
    if (!id.verified) return { error: 'unverified' };
    const [linked] = await this.db.query<{ id: string }>('SELECT id FROM app_user WHERE google_sub = $1', [id.sub]);
    if (linked) return { user: linked.id };
    const pending = { sub: id.sub, email: id.email, name: cleanName(id.name, id.email), authoritative: id.authoritative, lang };
    const [same] = await this.db.query<{ id: string; google_sub: string | null; verified: boolean }>(
      'SELECT id, google_sub, email_verified_at IS NOT NULL AS verified FROM app_user WHERE email = $1',
      [id.email],
    );
    if (!same && inviteOnly() && !(await isInvited(this.db, id.email))) return { error: 'not_invited' };
    if (!same) return { pending: { kind: 'new', ...pending } };
    if (same.google_sub) return { error: 'other_google' };
    // Registration does not check the email, so someone else may have made this account and still know its password. Without
    // proof from both sides, linking needs that password.
    if (same.verified && id.authoritative && (await this.link(same.id, id.sub, id.authoritative))) return { user: same.id };
    return { pending: { kind: 'link', userId: same.id, ...pending } };
  }

  private async link(userId: string, sub: string, authoritative: boolean): Promise<boolean> {
    const rows = await this.db.query(
      `UPDATE app_user SET google_sub = $2, email_verified_at = CASE WHEN $3 THEN COALESCE(email_verified_at, now()) ELSE email_verified_at END
        WHERE id = $1 AND google_sub IS NULL AND NOT EXISTS (SELECT 1 FROM app_user WHERE google_sub = $2) RETURNING id`,
      [userId, sub, authoritative],
    );
    return rows.length > 0;
  }

  /** Creates the account of a new Google user, once the role and the data terms are accepted. It has no password. */
  async complete(pending: Pending, body: { displayName?: unknown; role?: unknown; consent?: unknown; lang?: unknown }): Promise<AuthUser> {
    const displayName = (typeof body.displayName === 'string' ? body.displayName.replace(/\s+/g, ' ').trim() : pending.name).slice(0, 60);
    AuthService.checkName(displayName);
    if (body.consent !== true) throw new BadRequestException('Bạn cần đồng ý với điều khoản dữ liệu để tạo tài khoản.');
    const role: Role = body.role === 'mentor' ? 'mentor' : 'student';
    const lang: Lang = body.lang === 'en' || body.lang === 'vi' ? body.lang : pending.lang;
    if (inviteOnly() && !(await isInvited(this.db, pending.email))) throw new ForbiddenException('PersoAI đang dùng thử theo lời mời. Email này chưa được mời.');
    const id = `u-${randomUUID().slice(0, 8)}`;
    const rows = await this.db.query(
      `INSERT INTO app_user (id, email, password_hash, display_name, consent_at, role, lang, google_sub, email_verified_at)
       VALUES ($1, $2, NULL, $3, now(), $4, $5, $6, CASE WHEN $7 THEN now() END) ON CONFLICT DO NOTHING RETURNING id`,
      [id, pending.email, displayName, role, lang, pending.sub, pending.authoritative],
    );
    if (!rows.length) throw new ConflictException('Email này đã được đăng ký. Hãy bấm "Tiếp tục với Google" lại.');
    if (inviteOnly()) await useInvite(this.db, pending.email);
    return (await this.auth.me(id)) as AuthUser;
  }

  /** Links an existing account after its password was typed. Wrong passwords count like at the login form. */
  async linkWithPassword(pending: Pending, password: unknown, ip: string): Promise<AuthUser> {
    const userId = pending.userId as string;
    await this.auth.requirePassword(userId, password, ip);
    if (!(await this.link(userId, pending.sub, pending.authoritative))) throw new ConflictException('Không liên kết được. Hãy bấm "Tiếp tục với Google" lại.');
    return (await this.auth.me(userId)) as AuthUser;
  }

  /** Whether this Google account is the one linked to `userId` (confirming an account deletion). */
  async isLinkedTo(userId: string, sub: string): Promise<boolean> {
    return (await this.db.query('SELECT 1 FROM app_user WHERE id = $1 AND google_sub = $2', [userId, sub])).length > 0;
  }
}

/** The name from Google, made to pass the rules for display names; the part before "@" when nothing usable is left. */
function cleanName(name: string, email: string): string {
  for (const candidate of [name, email.split('@')[0]]) {
    const value = candidate.replace(/\s+/g, ' ').trim().slice(0, 60);
    try {
      AuthService.checkName(value);
      return value;
    } catch {
      /* next one */
    }
  }
  return '';
}
