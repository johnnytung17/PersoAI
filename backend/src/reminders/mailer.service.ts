import { Injectable, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { DbService } from '../db/db.service';
import { inHours, isUndeliverable, MailConfig, mailConfig, mailVars } from './mail-config';

export type MailStatus = 'simulated' | 'sent' | 'failed' | 'skipped';
type Mail = {
  userId: string;
  to: string;
  subject: string;
  body: string;
  notificationId?: number | null;
  /** At most one email per user and key; a failed one is retried (3 attempts, 30 minutes apart). */
  dedupeKey?: string;
  /** Replaced by •••••• in the outbox once the email really goes out. */
  secret?: string;
  /** Builds the final text/HTML only after this email has won its slot in the outbox (used for one-per-day secret links). */
  build?: () => Promise<{ text: string; html?: string }>;
};

/**
 * Outgoing email (advisor request #4). Every email is written to `email_outbox`.
 * With MAIL_USER and MAIL_PASS set it is sent over SMTP (Gmail by default); without them, or to a sample/test address, it stays 'simulated'.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('MailerService');
  readonly config: MailConfig = mailConfig(mailVars());
  private readonly transport: Transporter | null = null;

  constructor(private readonly db: DbService) {
    const { host, port, user, pass } = this.config;
    if (!user || !pass) {
      this.logger.log('Chưa đặt MAIL_USER/MAIL_PASS: email chỉ ghi vào email_outbox (giả lập).');
      return;
    }
    const local = host === '127.0.0.1' || host === 'localhost';
    this.transport = createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465 && !local, // never send the password in clear text to a remote host
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    this.logger.log(`Gửi email thật qua ${host}:${port}.`);
    if (process.env.DEMO_TODAY) this.logger.warn('DEMO_TODAY đang ghim ngày: email nhắc hằng ngày chỉ gửi một lần cho ngày đó.');
  }

  /** True when emails really go out. */
  get real(): boolean {
    return this.transport !== null;
  }

  /** Public address for the email buttons. Read again on every use so a new tunnel address needs no restart. */
  get actionUrl(): string {
    return mailConfig(mailVars()).actionUrl;
  }

  get inHours(): boolean {
    return inHours(this.config.hours);
  }

  /** Never throws because of SMTP: the result is in the returned status and in email_outbox. */
  async send(mail: Mail): Promise<MailStatus> {
    const transport = isUndeliverable(mail.to) ? null : this.transport;
    const stored = transport && mail.secret ? mail.body.split(mail.secret).join('••••••') : mail.body;
    const [row] = await this.db.query<{ id: number }>(
      `INSERT INTO email_outbox (user_id, notification_id, to_email, subject, body, status, dedupe_key) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, dedupe_key) DO UPDATE
          SET to_email = EXCLUDED.to_email, subject = EXCLUDED.subject, body = EXCLUDED.body, status = EXCLUDED.status,
              attempts = email_outbox.attempts + 1, error = NULL, created_at = now()
        WHERE (email_outbox.status = 'failed' AND email_outbox.attempts < 3 AND email_outbox.created_at < now() - interval '30 minutes')
           OR (email_outbox.status = 'simulated' AND EXCLUDED.status = 'queued')
       RETURNING id`,
      [mail.userId, mail.notificationId ?? null, mail.to, mail.subject, stored, transport ? 'queued' : 'simulated', mail.dedupeKey ?? null],
    );
    if (!row) return 'skipped';
    // Only the user id goes to the log, not the address or the content.
    if (!transport) {
      this.logger.log(`Email giả lập cho ${mail.userId}`);
      return 'simulated';
    }
    let content: { text: string; html?: string } = { text: mail.body };
    if (mail.build) {
      try {
        content = await mail.build();
      } catch (err) {
        this.logger.warn(`Không dựng được nút bấm cho ${mail.userId}: ${(err as Error).message}`);
      }
    }
    try {
      await transport.sendMail({ from: { name: this.config.fromName, address: this.config.user }, to: mail.to, subject: mail.subject, text: content.text, html: content.html });
    } catch (err) {
      const e = err as Error & { code?: string };
      this.logger.warn(`Gửi email cho ${mail.userId} thất bại: ${e.code ?? e.name}`);
      await this.db.query(`UPDATE email_outbox SET status = 'failed', error = $2 WHERE id = $1`, [row.id, `${e.code ?? ''} ${e.message}`.trim().slice(0, 500)]);
      return 'failed';
    }
    await this.db.query(`UPDATE email_outbox SET status = 'sent' WHERE id = $1`, [row.id]);
    return 'sent';
  }

  /** For callers that must not wait for SMTP (chat, mentor nudge, opening the app). */
  sendLater(mail: Mail): void {
    void this.send(mail).catch((err) => this.logger.warn(`Không ghi được email cho ${mail.userId}: ${(err as Error).message}`));
  }
}
