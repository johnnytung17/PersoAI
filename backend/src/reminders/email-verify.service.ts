import { plainName } from '../i18n/text';
import { BadRequestException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { DbService } from '../db/db.service';
import { MailerService } from './mailer.service';

const TTL_MIN = 10;
const GAP_SEC = 60;
const MAX_SENDS = 5; // per account and day; emails are unique per account, so also per address
const MAX_TRIES = 5;

const hashCode = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');

/** Registration does not prove who owns the address, so reminders are only emailed after a code sent there was typed back. */
@Injectable()
export class EmailVerifyService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: MailerService,
  ) {}

  async sendCode(userId: string) {
    const [u] = await this.db.query<{ email: string; display_name: string; verified: boolean }>(
      `SELECT email, display_name, email_verified_at IS NOT NULL AS verified FROM app_user WHERE id = $1`,
      [userId],
    );
    if (!u) throw new BadRequestException('Tài khoản không còn tồn tại.');
    if (u.verified) throw new BadRequestException('Email này đã được xác minh.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const [row] = await this.db.query(
      `INSERT INTO email_code (user_id, code_hash, expires_at, sent_at) VALUES ($1, $2, now() + make_interval(mins => $3), now())
       ON CONFLICT (user_id) DO UPDATE
          SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, sent_at = now(), tries = 0, day = current_date,
              sends = CASE WHEN email_code.day = current_date THEN email_code.sends + 1 ELSE 1 END
        WHERE (email_code.sent_at IS NULL OR email_code.sent_at < now() - make_interval(secs => $4))
          AND (email_code.day < current_date OR email_code.sends < $5)
       RETURNING user_id`,
      [userId, hashCode(userId, code), TTL_MIN, GAP_SEC, MAX_SENDS],
    );
    if (!row) throw new HttpException(`Mỗi lần gửi mã cách nhau ${GAP_SEC} giây và tối đa ${MAX_SENDS} lần mỗi ngày.`, 429);
    const [{ lang }] = await this.db.query<{ lang: string }>(`SELECT lang FROM app_user WHERE id = $1`, [userId]);
    const en = lang === 'en';
    const status = await this.mailer.send({
      userId,
      to: u.email,
      subject: en ? '[PersoAI] Email verification code' : '[PersoAI] Mã xác minh email',
      body: en
        ? `Hi ${plainName(u.display_name)},\n\nYour verification code is: ${code}\nIt is valid for ${TTL_MIN} minutes.\n\nIf you did not ask for this code, ignore this email.`
        : `Chào ${u.display_name},\n\nMã xác minh của bạn là: ${code}\nMã có hiệu lực ${TTL_MIN} phút.\n\nNếu bạn không yêu cầu mã này, hãy bỏ qua email.`,
      secret: code,
    });
    if (status === 'failed') {
      await this.db.query(`UPDATE email_code SET sent_at = NULL WHERE user_id = $1`, [userId]);
      throw new ServiceUnavailableException('Chưa gửi được email. Hãy thử lại sau ít phút.');
    }
    return { email: u.email, simulated: status === 'simulated' };
  }

  /** A correct code verifies the address and turns the email reminders on (the reason the student asked for it). */
  async verify(userId: string, input: unknown) {
    const code = typeof input === 'string' ? input.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('Mã gồm 6 chữ số.');
    // Counting the try in the same statement keeps parallel guesses under the limit.
    const [row] = await this.db.query<{ code_hash: string }>(
      `UPDATE email_code SET tries = tries + 1 WHERE user_id = $1 AND expires_at > now() AND tries < $2 RETURNING code_hash`,
      [userId, MAX_TRIES],
    );
    if (!row) throw new BadRequestException('Mã đã hết hạn hoặc nhập sai quá nhiều lần. Hãy gửi mã mới.');
    if (row.code_hash !== hashCode(userId, code)) throw new BadRequestException('Mã không đúng.');
    await this.db.query(`UPDATE app_user SET email_verified_at = now(), email_reminders = TRUE WHERE id = $1`, [userId]);
    await this.db.query(`UPDATE email_code SET expires_at = now() WHERE user_id = $1`, [userId]);
    return { emailVerified: true, emailReminders: true };
  }
}
