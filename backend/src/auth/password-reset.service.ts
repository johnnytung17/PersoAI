import { plainName } from '../i18n/text';
import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { DbService } from '../db/db.service';
import { MailerService } from '../reminders/mailer.service';
import { AuthService } from './auth.service';

const TTL_MIN = 10;
const GAP_SEC = 60;
const MAX_SENDS = 5; // per account and day
const MAX_TRIES = 5; // per code
const IP_LIMIT = 10; // requests for a code per IP per hour
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BAD_CODE = 'Mã không đúng hoặc đã hết hạn. Hãy yêu cầu mã mới.';

const hashCode = (userId: string, code: string) => createHash('sha256').update(`reset:${userId}:${code}`).digest('hex');

/**
 * Forgotten password: a 6-digit code is emailed to the address of the account, then typed back together with the new password.
 * The answer to "send a code" is always the same, so the form cannot be used to find out which emails are registered.
 */
@Injectable()
export class PasswordResetService {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly db: DbService,
    private readonly mailer: MailerService,
    private readonly auth: AuthService,
  ) {}

  private limited(ip: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
    this.hits.set(ip, [...recent, now]);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < 3_600_000)) this.hits.delete(k);
    return recent.length >= IP_LIMIT;
  }

  /** Always resolves the same way for a well-formed email; the work happens after the answer, so timing does not reveal the account either. */
  request(emailInput: unknown, ip: string): { ok: true } {
    const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email) || email.length > 120) throw new BadRequestException('Email không hợp lệ.');
    if (this.limited(ip)) throw new HttpException('Bạn yêu cầu mã quá nhiều lần. Hãy thử lại sau.', 429);
    void this.issue(email).catch(() => undefined);
    return { ok: true };
  }

  private async issue(email: string): Promise<void> {
    const [u] = await this.db.query<{ id: string; display_name: string; lang: string }>(`SELECT id, display_name, lang FROM app_user WHERE email = $1`, [email]);
    if (!u) return;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const [row] = await this.db.query(
      `INSERT INTO password_reset (user_id, code_hash, expires_at, sent_at) VALUES ($1, $2, now() + make_interval(mins => $3), now())
       ON CONFLICT (user_id) DO UPDATE
          SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, sent_at = now(), tries = 0, day = current_date,
              sends = CASE WHEN password_reset.day = current_date THEN password_reset.sends + 1 ELSE 1 END
        WHERE (password_reset.sent_at IS NULL OR password_reset.sent_at < now() - make_interval(secs => $4))
          AND (password_reset.day < current_date OR password_reset.sends < $5)
       RETURNING user_id`,
      [u.id, hashCode(u.id, code), TTL_MIN, GAP_SEC, MAX_SENDS],
    );
    if (!row) return; // too soon or too many today: the earlier code still works
    const status = await this.mailer.send({
      userId: u.id,
      to: email,
      subject: u.lang === 'en' ? '[PersoAI] Password reset code' : '[PersoAI] Mã đặt lại mật khẩu',
      body: u.lang === 'en'
        ? `Hi ${plainName(u.display_name)},\n\nYour password reset code is: ${code}\nIt is valid for ${TTL_MIN} minutes and works once.\n\nIf you did not ask for it, ignore this email: your password stays the same.`
        : `Chào ${u.display_name},\n\nMã đặt lại mật khẩu của bạn là: ${code}\nMã có hiệu lực ${TTL_MIN} phút và chỉ dùng được một lần.\n\nNếu bạn không yêu cầu, hãy bỏ qua email này: mật khẩu hiện tại vẫn giữ nguyên.`,
      secret: code,
    });
    if (status === 'failed') await this.db.query(`UPDATE password_reset SET sent_at = NULL WHERE user_id = $1`, [u.id]);
  }

  async reset(body: { email?: unknown; code?: unknown; password?: unknown }): Promise<{ ok: true }> {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    AuthService.checkPassword(password);
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('Mã gồm 6 chữ số.');
    const [u] = await this.db.query<{ id: string }>(`SELECT id FROM app_user WHERE email = $1`, [email]);
    if (!u) throw new BadRequestException(BAD_CODE);
    // Counting the try in the same statement keeps parallel guesses under the limit.
    const [row] = await this.db.query<{ code_hash: string }>(
      `UPDATE password_reset SET tries = tries + 1 WHERE user_id = $1 AND expires_at > now() AND tries < $2 RETURNING code_hash`,
      [u.id, MAX_TRIES],
    );
    if (!row || row.code_hash !== hashCode(u.id, code)) throw new BadRequestException(BAD_CODE);
    // The code is spent before the password changes, so a parallel request with the same code cannot also succeed.
    // The expiry moves a whole day back: now() is the start of each statement, so a value set "to now" could still look live to a statement that started earlier.
    const [spent] = await this.db.query(
      `UPDATE password_reset SET expires_at = now() - interval '1 day' WHERE user_id = $1 AND code_hash = $2 AND expires_at > now() RETURNING user_id`,
      [u.id, hashCode(u.id, code)],
    );
    if (!spent) throw new BadRequestException(BAD_CODE);
    await this.auth.setPassword(u.id, password);
    this.auth.clearLoginFailures(email);
    // Receiving the code proves the mailbox is theirs.
    await this.db.query(`UPDATE app_user SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1`, [u.id]);
    return { ok: true };
  }
}
