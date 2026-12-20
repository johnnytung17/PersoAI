import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../db/db.service';

/**
 * Outgoing email (advisor request #4). Every email is written to `email_outbox` so it can be shown in the demo and the report.
 * No SMTP library is installed yet, so delivery is simulated: status = 'simulated' and one log line.
 * To send real mail later: install an SMTP client, set SMTP_HOST/SMTP_USER/SMTP_PASS, and deliver here before marking 'sent'.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('MailerService');

  constructor(private readonly db: DbService) {}

  async send(mail: { userId: string; to: string; subject: string; body: string; notificationId?: number | null }): Promise<void> {
    await this.db.query(
      `INSERT INTO email_outbox (user_id, notification_id, to_email, subject, body, status) VALUES ($1, $2, $3, $4, $5, 'simulated')`,
      [mail.userId, mail.notificationId ?? null, mail.to, mail.subject, mail.body],
    );
    // Only the user id goes to the log, not the address or the content.
    this.logger.log(`Email giả lập cho ${mail.userId}: "${mail.subject}"`);
  }
}
