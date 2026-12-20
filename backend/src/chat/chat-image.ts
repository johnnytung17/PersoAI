import { BadRequestException } from '@nestjs/common';
import { matchesType } from '../auth/avatar';

/** Biggest image a chat message can carry, after decoding. The browser shrinks photos to about 1600 px before sending. */
export const CHAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export type ChatImage = { type: 'jpeg' | 'png' | 'webp'; bytes: Buffer };

/**
 * Reads the `image` field of a chat message: a data URL of a JPEG, PNG or WebP. Returns null when there is no image, throws 400 otherwise.
 * The declared type is not trusted: the first bytes must match it. SVG and GIF are refused (SVG can carry scripts).
 */
export function parseChatImage(value: unknown): ChatImage | null {
  if (value === undefined || value === null || value === '') return null;
  const bad = () => new BadRequestException('Ảnh không hợp lệ. Chỉ nhận JPG, PNG hoặc WebP.');
  if (typeof value !== 'string') throw bad();
  const head = /^data:image\/(jpeg|png|webp);base64,/.exec(value);
  if (!head) throw bad();
  const base64 = value.slice(head[0].length);
  if (base64.length > Math.ceil(CHAT_IMAGE_MAX_BYTES / 3) * 4) throw new BadRequestException('Ảnh vượt quá 2 MB.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw bad();
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > CHAT_IMAGE_MAX_BYTES) throw new BadRequestException('Ảnh vượt quá 2 MB.');
  const type = head[1] as ChatImage['type'];
  if (!matchesType(type, bytes)) throw new BadRequestException('Nội dung file không phải ảnh JPG, PNG hoặc WebP.');
  return { type, bytes };
}
