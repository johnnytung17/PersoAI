import { BadRequestException } from '@nestjs/common';

// Avatar of an account, stored in app_user.avatar:
//   null               → first letter of the name on the default blue
//   "color:<color>"    → first letter on another color
//   "icon:<icon>:<color>" → built-in icon
//   "badge:<1..6>"     → a peach badge the user has earned
//   "badge:latest"     → always the highest badge earned so far
// The colors "b1".."b6" also belong to a badge and are open only once it is earned (badgeNeeded).
//   "data:image/...;base64,..." → uploaded photo, already cropped to a small square by the browser
// Keep the two lists in sync with frontend/components/ui/Avatar.tsx.
const COLORS = ['blue', 'teal', 'green', 'amber', 'red', 'pink', 'purple', 'slate', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
const ICONS = ['cat', 'dog', 'bird', 'fish', 'rabbit', 'leaf', 'rocket', 'book', 'code', 'music', 'coffee', 'star', 'flower'];

/** Limit on the decoded photo; the browser sends 256×256, usually 10–40 KB. */
export const AVATAR_MAX_BYTES = 200 * 1024;

/** The content must match the declared type: the prefix alone is not trusted. SVG is not accepted (it can carry scripts). */
export function matchesType(type: string, b: Buffer): boolean {
  if (type === 'jpeg') return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (type === 'png') return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
}

/** The badge (1..6) a stored value needs before it may be chosen, or null. "badge:latest" needs none. */
export function badgeNeeded(value: string | null): number | null {
  const m = /^(?:badge:|color:b|icon:[a-z]+:b)([1-6])$/.exec(value ?? '');
  return m ? Number(m[1]) : null;
}

/** Returns the value to store, or throws 400. */
export function parseAvatar(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('Ảnh đại diện không hợp lệ.');
  const [kind, a, b, extra] = value.length < 40 ? value.split(':') : [];
  if (kind === 'color' && COLORS.includes(a) && b === undefined) return value;
  if (kind === 'icon' && ICONS.includes(a) && COLORS.includes(b) && extra === undefined) return value;
  if (kind === 'badge' && /^([1-6]|latest)$/.test(a) && b === undefined) return value;

  const head = /^data:image\/(jpeg|png|webp);base64,/.exec(value);
  if (!head) throw new BadRequestException('Ảnh đại diện chỉ nhận JPG, PNG hoặc WebP.');
  const base64 = value.slice(head[0].length);
  if (base64.length > Math.ceil(AVATAR_MAX_BYTES / 3) * 4) throw new BadRequestException('Ảnh đại diện vượt quá 200 KB.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new BadRequestException('Ảnh đại diện không hợp lệ.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > AVATAR_MAX_BYTES) throw new BadRequestException('Ảnh đại diện vượt quá 200 KB.');
  if (!matchesType(head[1], bytes)) throw new BadRequestException('Nội dung file không phải ảnh JPG, PNG hoặc WebP.');
  return value;
}
