import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { keyFile } from '../common/key-file';
import { DbService } from '../db/db.service';
import { StreakService } from '../streak/streak.service';
import { badgeNeeded, parseAvatar } from './avatar';
import { invitedEmail, inviteOnly, useInvite } from './beta';
import { isCommonPassword } from './common-passwords';
import { LoginThrottle, RateLimit } from './login-throttle';
import { checkHash, hashPassword } from './password-hash';

export const SESSION_COOKIE = 'persoai_session';
/** Session expires after 8 hours of inactivity (NFR-08); each valid request extends it by 8 more hours. */
export const SESSION_MS = 8 * 60 * 60 * 1000;
const BCRYPT_COST = 12;
// Dummy hash to compare against when the email does not exist, avoiding leaking which emails are registered via response time.
const DUMMY_HASH = '$2b$12$jXKtLlrw7RF//jSC1KcTY.eNoANM/d7zOBGqZcZXNcTefHYscgs1K';

export type Role = 'student' | 'mentor';
export type Lang = 'vi' | 'en';
export type Session = { userId: string; sid: string; iat: number };
export type AuthUser = { id: string; email: string; displayName: string; className: string | null; hasProfile: boolean; role: Role; avatar: string | null; lang: Lang; hasPassword: boolean };
/** password_hash is null for an account made with Google that never set a password. */
type UserRow = { id: string; email: string; password_hash: string | null; display_name: string; class_name: string | null; role: Role; avatar: string | null; lang: Lang };

/** A name is put into emails sent to other people, so it must not carry a link. */
const LINK_RE = /:\/\/|\bwww\.|[\p{L}\d-]\.(?:com|net|org|vn|io|info|xyz|site|top|link|me|app|dev|ly|gl|co|ru|cn)(?![\p{L}\d])/iu;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');
  private readonly secret: Buffer;
  private readonly throttle = new LoginThrottle();
  /** "Already registered" answers per address: they say which emails have an account, so they cannot be asked for endlessly. */
  private readonly taken = new RateLimit(10, 60 * 60_000);

  constructor(
    private readonly db: DbService,
    private readonly streak: StreakService,
  ) {
    // The session signing key never goes into git (NFR-07): AUTH_SECRET, otherwise data/auth.key, so sessions survive a restart.
    let key = process.env.AUTH_SECRET ?? '';
    if (key.length < 16) {
      try {
        key = keyFile('auth.key');
      } catch {
        key = '';
      }
    }
    if (key.length < 16) {
      key = randomBytes(32).toString('hex');
      this.logger.warn('Không đọc hoặc ghi được data/auth.key: dùng khoá ngẫu nhiên, phiên sẽ mất khi khởi động lại backend.');
    }
    this.secret = Buffer.from(key, 'utf8');
  }

  /* ---------- Session: HMAC-SHA256 signed cookie, in the form base64url(payload).signature ---------- */

  private sign(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }

  /** `session` is passed when an existing session is extended; a new login gets its own id. */
  issueToken(userId: string, now = Date.now(), session: { sid: string; iat: number } = { sid: randomUUID(), iat: now }): string {
    const payload = Buffer.from(JSON.stringify({ u: userId, exp: now + SESSION_MS, sid: session.sid, iat: session.iat }), 'utf8').toString('base64url');
    return `${payload}.${this.sign(payload)}`;
  }

  /** Returns owner_id if the token has a valid signature and has not expired, otherwise null. */
  verifyToken(token: string | undefined, now = Date.now()): string | null {
    return this.readToken(token, now)?.userId ?? null;
  }

  /** Signature and expiry only; whether the session was revoked is `sessionRole`. */
  readToken(token: string | undefined, now = Date.now()): Session | null {
    if (!token) return null;
    const [payload, sig, extra] = token.split('.');
    if (!payload || !sig || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; exp?: unknown; sid?: unknown; iat?: unknown };
      if (typeof data.u !== 'string' || typeof data.exp !== 'number' || data.exp <= now) return null;
      if (typeof data.sid !== 'string' || typeof data.iat !== 'number') return null;
      return { userId: data.u, sid: data.sid, iat: data.iat };
    } catch {
      return null;
    }
  }

  /** A signed value that expires, for a short-lived cookie. The kind is part of the signature, so one kind (or a session) cannot be passed off as another. */
  seal(kind: string, data: object, ttlMs: number): string {
    const payload = Buffer.from(JSON.stringify({ d: data, exp: Date.now() + ttlMs }), 'utf8').toString('base64url');
    return `${payload}.${this.sign(`${kind}:${payload}`)}`;
  }

  open<T>(kind: string, token: string | undefined): T | null {
    const [payload, sig, extra] = (token ?? '').split('.');
    if (!payload || !sig || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(`${kind}:${payload}`));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { d: T; exp: number };
    return data.exp > Date.now() ? data.d : null;
  }

  /** The role of the account; null after logout, after a password reset (every earlier session) and for a deleted account. */
  async sessionRole(session: Session): Promise<Role | null> {
    if (!this.db.available) return 'student'; // without the database there is no account data to protect either
    const [row] = await this.db.query<{ valid_from: Date | null; revoked: boolean; role: Role }>(
      `SELECT role, sessions_valid_from AS valid_from, EXISTS (SELECT 1 FROM revoked_session WHERE sid = $2) AS revoked FROM app_user WHERE id = $1`,
      [session.userId, session.sid],
    );
    return !row || row.revoked || (row.valid_from !== null && session.iat < row.valid_from.getTime()) ? null : row.role;
  }

  async revoke(token: string | undefined): Promise<void> {
    const session = this.readToken(token);
    if (!session || !this.db.available) return;
    // Older rows can go: every copy of a session revoked that long ago has expired by itself.
    await this.db.query('DELETE FROM revoked_session WHERE revoked_at < $1', [new Date(Date.now() - SESSION_MS)]);
    await this.db.query('INSERT INTO revoked_session (sid, revoked_at) VALUES ($1, $2) ON CONFLICT (sid) DO NOTHING', [session.sid, new Date()]);
  }

  /* ---------- Accounts ---------- */

  private toUser(row: UserRow, hasProfile: boolean): AuthUser {
    return { id: row.id, email: row.email, displayName: row.display_name, className: row.class_name, hasProfile, role: row.role ?? 'student', avatar: row.avatar ?? null, lang: row.lang === 'en' ? 'en' : 'vi', hasPassword: !!row.password_hash };
  }

  private async hasProfile(userId: string): Promise<boolean> {
    const rows = await this.db.query('SELECT 1 FROM profile_version WHERE user_id = $1 LIMIT 1', [userId]);
    return rows.length > 0;
  }

  /** Same rule for registration and for a reset. bcrypt only uses the first 72 bytes, so longer passwords are rejected instead of silently truncated. */
  static checkPassword(password: string): void {
    if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) throw new BadRequestException('Mật khẩu cần từ 8 đến 72 ký tự.');
    if (isCommonPassword(password)) throw new BadRequestException('Mật khẩu này quá phổ biến, dễ bị đoán. Hãy chọn mật khẩu khác.');
  }

  static checkName(name: string): void {
    if (!name) throw new BadRequestException('Hãy nhập tên hiển thị.');
    if (LINK_RE.test(name)) throw new BadRequestException('Tên hiển thị không được chứa liên kết.');
  }

  async setPassword(userId: string, password: string): Promise<void> {
    // The app's clock, the same one that stamps sessions (the database container may drift).
    await this.db.query('UPDATE app_user SET password_hash = $2, sessions_valid_from = $3 WHERE id = $1', [userId, await hashPassword(password, BCRYPT_COST, userId), new Date()]);
  }

  async register(body: { email?: unknown; password?: unknown; displayName?: unknown; consent?: unknown; role?: unknown; lang?: unknown; invite?: unknown }, ip = '?'): Promise<AuthUser> {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName = (typeof body.displayName === 'string' ? body.displayName.replace(/\s+/g, ' ').trim() : email.split('@')[0]).slice(0, 60);
    if (!EMAIL_RE.test(email) || email.length > 120) throw new BadRequestException('Email không hợp lệ.');
    AuthService.checkName(displayName);
    AuthService.checkPassword(password);
    if (this.taken.full(ip)) throw new HttpException('Bạn đã thử quá nhiều email đã có tài khoản. Hãy thử lại sau một giờ.', 429);
    if (body.consent !== true) throw new BadRequestException('Bạn cần đồng ý với điều khoản dữ liệu để tạo tài khoản.');
    // Before the insert, so that someone without an invite learns nothing about which emails have an account.
    if (inviteOnly() && (await invitedEmail(this.db, body.invite)) !== email) {
      throw new ForbiddenException('PersoAI đang dùng thử theo lời mời. Hãy mở đúng link mời dành cho email này.');
    }
    // A mentor account can only read students who accept its request (MentorService), so self-registration as mentor is safe.
    const role: Role = body.role === 'mentor' ? 'mentor' : 'student';
    const passwordHash = await hashPassword(password, BCRYPT_COST, ip);
    const id = `u-${randomUUID().slice(0, 8)}`;
    const rows = await this.db.query<UserRow>(
      `INSERT INTO app_user (id, email, password_hash, display_name, consent_at, role, lang) VALUES ($1, $2, $3, $4, now(), $5, $6)
       ON CONFLICT (email) DO NOTHING RETURNING *`,
      [id, email, passwordHash, displayName, role, body.lang === 'en' ? 'en' : 'vi'],
    );
    if (!rows.length) {
      this.taken.add(ip);
      throw new ConflictException('Email này đã được đăng ký.');
    }
    if (inviteOnly()) await useInvite(this.db, email);
    return this.toUser(rows[0], false);
  }

  private guard(email: string, ip: string): void {
    const wait = this.throttle.begin(email, ip);
    if (wait) throw new HttpException(`Bạn nhập sai mật khẩu quá nhiều lần. Hãy thử lại sau ${wait} phút.`, 429);
  }

  /** After a password reset by email code, earlier wrong passwords no longer count. */
  clearLoginFailures(email: string): void {
    this.throttle.clear(email);
  }

  /** Asks for the password again before something that cannot be undone (deleting the account). */
  async requirePassword(userId: string, password: unknown, ip: string): Promise<void> {
    const [row] = await this.db.query<{ email: string; password_hash: string | null }>('SELECT email, password_hash FROM app_user WHERE id = $1', [userId]);
    if (!row) throw new UnauthorizedException('Tài khoản không còn tồn tại.');
    this.guard(row.email, ip);
    const ok = !!row.password_hash && (await checkHash(typeof password === 'string' ? password : '', row.password_hash, ip));
    // 400, not 401: the session is still valid, and the browser treats a 401 as "logged out".
    if (!ok) throw new BadRequestException('Mật khẩu không đúng.');
    this.throttle.success(row.email, ip);
  }

  async login(body: { email?: unknown; password?: unknown }, ip: string): Promise<AuthUser> {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) throw new BadRequestException('Hãy nhập email và mật khẩu.'); // not a guess: does not count as one
    this.guard(email, ip);
    const [row] = await this.db.query<UserRow>('SELECT * FROM app_user WHERE email = $1', [email]);
    const ok = await checkHash(password, row?.password_hash ?? DUMMY_HASH, ip);
    if (!row?.password_hash || !ok) throw new UnauthorizedException('Email hoặc mật khẩu không đúng.');
    this.throttle.success(email, ip);
    return this.toUser(row, await this.hasProfile(row.id));
  }

  async me(userId: string): Promise<AuthUser | null> {
    const [row] = await this.db.query<UserRow>('SELECT * FROM app_user WHERE id = $1', [userId]);
    return row ? this.toUser(row, await this.hasProfile(userId)) : null;
  }

  async setLang(userId: string, lang: unknown): Promise<AuthUser | null> {
    if (lang !== 'vi' && lang !== 'en') throw new BadRequestException('Ngôn ngữ không hợp lệ.');
    const [row] = await this.db.query<UserRow>('UPDATE app_user SET lang = $2 WHERE id = $1 RETURNING *', [userId, lang]);
    return row ? this.toUser(row, await this.hasProfile(userId)) : null;
  }

  async setAvatar(userId: string, value: unknown): Promise<AuthUser | null> {
    const avatar = parseAvatar(value);
    const badge = badgeNeeded(avatar);
    if (badge && !(await this.streak.of(userId)).badges[badge - 1].earnedOn) throw new BadRequestException('Bạn chưa đạt huy hiệu này.');
    const [row] = await this.db.query<UserRow>('UPDATE app_user SET avatar = $2 WHERE id = $1 RETURNING *', [userId, avatar]);
    return row ? this.toUser(row, await this.hasProfile(userId)) : null;
  }
}
