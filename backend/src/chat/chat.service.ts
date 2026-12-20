import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { MailerService } from '../reminders/mailer.service';
import { RemindersService } from '../reminders/reminders.service';
import { parseChatImage } from './chat-image';

/**
 * Chat between a mentor and a student (docs/design-mentor-chat.md). One thread per mentor_link, plain text only.
 * Every route goes through `access`: a user who is not in the link, or a mentor whose link is no longer accepted, gets the same 404
 * as a link that does not exist, so ids cannot be probed. After the student revokes the link only the student can read the history.
 * Message text is never written to a log, never put in a notification or an email, and never sent to the RAG or an LLM.
 */

const MAX_BODY = 1000;
const MAX_PER_MINUTE = 30;
const MAX_IMAGES_PER_MINUTE = 10;
const PAGE = 30;
const MAX_INT4 = 2147483647;
const EMAIL_GAP_MIN = 60;

type Access = { linkId: number; mentorId: string; studentId: string; status: string; side: 'mentor' | 'student'; otherId: string; canSend: boolean };

@Injectable()
export class ChatService {
  constructor(
    private readonly db: DbService,
    private readonly reminders: RemindersService,
    private readonly mailer: MailerService,
  ) {}

  /** The caller's side of the link, or 404. Re-checked on every request, never cached. */
  private async access(userId: string, linkId: number): Promise<Access> {
    const notFound = new NotFoundException('Không tìm thấy cuộc trò chuyện.');
    if (!Number.isInteger(linkId) || linkId < 1 || linkId > MAX_INT4) throw notFound;
    const [l] = await this.db.query<{ mentor_id: string; student_id: string; status: string }>(
      `SELECT mentor_id, student_id, status FROM mentor_link WHERE id = $1`,
      [linkId],
    );
    if (!l) throw notFound;
    const side = l.mentor_id === userId ? 'mentor' : l.student_id === userId ? 'student' : null;
    if (!side) throw notFound;
    // The mentor needs an accepted link; the student also keeps reading a revoked one.
    const readable = side === 'mentor' ? l.status === 'accepted' : l.status === 'accepted' || l.status === 'revoked';
    if (!readable) throw notFound;
    return {
      linkId,
      mentorId: l.mentor_id,
      studentId: l.student_id,
      status: l.status,
      side,
      otherId: side === 'mentor' ? l.student_id : l.mentor_id,
      canSend: l.status === 'accepted',
    };
  }

  /** My threads: accepted links on either side, plus revoked links the student still has messages in. */
  async threads(userId: string) {
    const rows = await this.db.query<{
      link_id: number;
      status: string;
      other_id: string;
      other_name: string;
      last_body: string | null;
      last_at: Date | null;
      last_sender: string | null;
      last_image: boolean | null;
      unread: string;
    }>(
      `SELECT l.id AS link_id, l.status, o.id AS other_id, o.display_name AS other_name,
              m.body AS last_body, m.created_at AS last_at, m.sender_id AS last_sender, m.has_image AS last_image,
              (SELECT COUNT(*) FROM mentor_message x WHERE x.link_id = l.id AND x.sender_id <> $1 AND x.read_at IS NULL) AS unread
         FROM mentor_link l
         JOIN app_user o ON o.id = CASE WHEN l.mentor_id = $1 THEN l.student_id ELSE l.mentor_id END
         LEFT JOIN LATERAL (SELECT body, created_at, sender_id, (image IS NOT NULL) AS has_image FROM mentor_message WHERE link_id = l.id ORDER BY id DESC LIMIT 1) m ON TRUE
        WHERE (l.mentor_id = $1 AND l.status = 'accepted')
           OR (l.student_id = $1 AND (l.status = 'accepted' OR (l.status = 'revoked' AND m.created_at IS NOT NULL)))
        ORDER BY m.created_at DESC NULLS LAST, l.id DESC`,
      [userId],
    );
    return rows.map((r) => ({
      linkId: String(r.link_id),
      status: r.status,
      canSend: r.status === 'accepted',
      other: { id: r.other_id, name: r.other_name },
      last: r.last_at ? { body: r.last_body, image: r.last_image === true, at: r.last_at, mine: r.last_sender === userId } : null,
      unread: Number(r.unread),
    }));
  }

  /** One page of messages, oldest first inside the page. `before` is the id of the oldest message already on screen. Reading has no side effects. */
  async messages(userId: string, linkId: number, before?: string, limit?: string) {
    const a = await this.access(userId, linkId);
    const beforeId = before !== undefined && /^\d{1,18}$/.test(before) ? before : null;
    const n = Math.min(Math.max(Number.parseInt(limit ?? '', 10) || PAGE, 1), 100);
    const rows = await this.db.query<{ id: string; sender_id: string; body: string; created_at: Date; read_at: Date | null; task_id: number | null; task_title: string | null; has_image: boolean }>(
      // The image bytes are never selected here; the client loads them from the image route.
      `SELECT m.id, m.sender_id, m.body, m.created_at, m.read_at, m.task_id, t.title AS task_title, (m.image IS NOT NULL) AS has_image
         FROM mentor_message m LEFT JOIN task t ON t.id = m.task_id
        WHERE m.link_id = $1 AND ($2::bigint IS NULL OR m.id < $2::bigint)
        ORDER BY m.id DESC LIMIT $3`,
      [a.linkId, beforeId, n + 1],
    );
    const hasMore = rows.length > n;
    const page = rows.slice(0, n).reverse();
    const [other] = await this.db.query<{ display_name: string }>(`SELECT display_name FROM app_user WHERE id = $1`, [a.otherId]);
    return {
      thread: { linkId: String(a.linkId), side: a.side, canSend: a.canSend, status: a.status, other: { id: a.otherId, name: other?.display_name ?? '' } },
      hasMore,
      messages: page.map((m) => ({
        id: m.id,
        mine: m.sender_id === userId,
        body: m.body,
        image: m.has_image,
        createdAt: m.created_at,
        read: m.read_at !== null,
        task: m.task_id ? { id: String(m.task_id), title: m.task_title } : null,
      })),
    };
  }

  /** The image of one message. Same access rules as reading the thread, and the message must belong to this thread. */
  async image(userId: string, linkId: number, messageId: string) {
    const a = await this.access(userId, linkId);
    if (!/^\d{1,18}$/.test(messageId)) throw new NotFoundException('Không tìm thấy ảnh.');
    const [m] = await this.db.query<{ image: Buffer; image_type: string }>(
      `SELECT image, image_type FROM mentor_message WHERE id = $1 AND link_id = $2 AND image IS NOT NULL`,
      [messageId, a.linkId],
    );
    if (!m) throw new NotFoundException('Không tìm thấy ảnh.');
    return { bytes: m.image, type: m.image_type };
  }

  /** Marks the other party's messages as read, and the thread notification with them. */
  async markRead(userId: string, linkId: number) {
    const a = await this.access(userId, linkId);
    await this.db.query(`UPDATE mentor_message SET read_at = now() WHERE link_id = $1 AND sender_id <> $2 AND read_at IS NULL`, [a.linkId, userId]);
    await this.db.query(`UPDATE notification SET read_at = now() WHERE user_id = $1 AND dedupe_key = $2 AND read_at IS NULL`, [userId, `chat:${a.linkId}`]);
    return { ok: true };
  }

  async send(userId: string, linkId: number, body: { body?: unknown; taskId?: unknown; image?: unknown }) {
    const a = await this.access(userId, linkId);
    if (!a.canSend) throw new BadRequestException('Liên kết mentor đã dừng nên không gửi thêm tin nhắn được.');
    const text = typeof body.body === 'string' ? body.body.trim() : body.body === undefined || body.body === null ? '' : null;
    if (text === null) throw new BadRequestException('Nội dung tin nhắn không hợp lệ.');
    const image = parseChatImage(body.image);
    if (!text && !image) throw new BadRequestException('Hãy nhập nội dung tin nhắn hoặc chọn một ảnh.');
    if (text.length > MAX_BODY) throw new BadRequestException(`Tin nhắn tối đa ${MAX_BODY} ký tự.`);

    let taskId: number | null = null;
    if (body.taskId !== undefined && body.taskId !== null && body.taskId !== '') {
      taskId = Number(body.taskId);
      if (!Number.isInteger(taskId) || taskId < 1 || taskId > MAX_INT4) throw new BadRequestException('Nhiệm vụ không hợp lệ.');
      // The task must belong to the student of this link, whoever is sending.
      const [t] = await this.db.query(
        `SELECT 1 FROM task t JOIN plan p ON p.id = t.plan_id JOIN goal g ON g.id = p.goal_id WHERE t.id = $1 AND g.user_id = $2`,
        [taskId, a.studentId],
      );
      if (!t) throw new BadRequestException('Không tìm thấy nhiệm vụ này của học viên.');
    }

    const [{ n }] = await this.db.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM mentor_message WHERE sender_id = $1 AND created_at > now() - interval '1 minute'`,
      [userId],
    );
    if (Number(n) >= MAX_PER_MINUTE) throw new BadRequestException('Bạn gửi quá nhanh, hãy đợi một chút rồi gửi lại.');

    if (image) {
      const [{ n: imgs }] = await this.db.query<{ n: string }>(
        `SELECT COUNT(*) AS n FROM mentor_message WHERE sender_id = $1 AND image IS NOT NULL AND created_at > now() - interval '1 minute'`,
        [userId],
      );
      if (Number(imgs) >= MAX_IMAGES_PER_MINUTE) throw new BadRequestException('Bạn gửi ảnh quá nhanh, hãy đợi một chút rồi gửi lại.');
    }

    const [m] = await this.db.query<{ id: string; created_at: Date }>(
      `INSERT INTO mentor_message (link_id, sender_id, body, task_id, image, image_type) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
      [a.linkId, userId, text, taskId, image?.bytes ?? null, image?.type ?? null],
    );
    await this.notifyOther(userId, a);
    return { id: m.id, mine: true, body: text, image: !!image, createdAt: m.created_at, read: false, task: taskId ? { id: String(taskId), title: null } : null };
  }

  /**
   * One unread notification per thread (dedupe key `chat:<linkId>`). The text never contains the message.
   * While the old one is still unread nothing changes; once it was read it is reopened, and an email goes out at most once per hour.
   */
  private async notifyOther(senderId: string, a: Access): Promise<void> {
    const [s] = await this.db.query<{ display_name: string }>(`SELECT display_name FROM app_user WHERE id = $1`, [senderId]);
    const title = `Tin nhắn mới từ ${s?.display_name ?? 'mentor'}`;
    const text = 'Mở PersoAI để đọc và trả lời.';
    const key = `chat:${a.linkId}`;
    const reopened = await this.db.query<{ id: number }>(
      `UPDATE notification SET read_at = NULL, created_at = now(), title = $3, body = $4
        WHERE user_id = $1 AND dedupe_key = $2 AND read_at IS NOT NULL RETURNING id`,
      [a.otherId, key, title, text],
    );
    if (reopened.length) {
      const [u] = await this.db.query<{ email: string; email_reminders: boolean; display_name: string }>(
        `SELECT email, email_reminders, display_name FROM app_user WHERE id = $1`,
        [a.otherId],
      );
      if (!u?.email_reminders) return;
      const [recent] = await this.db.query(
        `SELECT 1 FROM email_outbox WHERE notification_id = $1 AND created_at > now() - make_interval(mins => $2)`,
        [reopened[0].id, EMAIL_GAP_MIN],
      );
      if (recent) return;
      await this.mailer.send({
        userId: a.otherId,
        to: u.email,
        subject: `[PersoAI] ${title}`,
        body: `Chào ${u.display_name},\n\n${text}\n\nBạn có thể tắt email nhắc nhở ở trang Hồ sơ.`,
        notificationId: reopened[0].id,
      });
      return;
    }
    // First message of the thread, or the old notification is still unread (then the insert hits the dedupe key and does nothing).
    await this.reminders.notify(a.otherId, { kind: 'mentor_message', title, body: text, senderId, dedupeKey: key });
  }
}
