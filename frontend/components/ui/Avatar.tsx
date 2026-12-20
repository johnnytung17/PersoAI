import { Bird, BookOpen, Cat, Code2, Coffee, Dog, Fish, Leaf, Music, Rabbit, Rocket, Star, type LucideIcon } from "lucide-react";

// Built-in choices; keep the keys in sync with backend/src/auth/avatar.ts. White on every color has a contrast of at least 4.5:1.
export const avatarColors = {
  blue: { label: "Xanh dương", hex: "#0056D2" },
  teal: { label: "Xanh ngọc", hex: "#0F766E" },
  green: { label: "Xanh lá", hex: "#15803D" },
  amber: { label: "Cam đất", hex: "#B45309" },
  red: { label: "Đỏ", hex: "#B91C1C" },
  pink: { label: "Hồng", hex: "#BE185D" },
  purple: { label: "Tím", hex: "#7E22CE" },
  slate: { label: "Xám", hex: "#475569" },
} as const;
export type AvatarColor = keyof typeof avatarColors;

export const avatarIcons = {
  cat: { label: "Mèo", Icon: Cat },
  dog: { label: "Chó", Icon: Dog },
  bird: { label: "Chim", Icon: Bird },
  fish: { label: "Cá", Icon: Fish },
  rabbit: { label: "Thỏ", Icon: Rabbit },
  leaf: { label: "Lá cây", Icon: Leaf },
  rocket: { label: "Tên lửa", Icon: Rocket },
  book: { label: "Sách", Icon: BookOpen },
  code: { label: "Lập trình", Icon: Code2 },
  music: { label: "Âm nhạc", Icon: Music },
  coffee: { label: "Cà phê", Icon: Coffee },
  star: { label: "Ngôi sao", Icon: Star },
} satisfies Record<string, { label: string; Icon: LucideIcon }>;
export type AvatarIcon = keyof typeof avatarIcons;

export type AvatarChoice = { photo: string | null; icon: AvatarIcon | null; color: AvatarColor };

/** Reads the stored value; anything unknown falls back to the first letter on blue. */
export function parseAvatar(value: string | null): AvatarChoice {
  if (value?.startsWith("data:image/")) return { photo: value, icon: null, color: "blue" };
  const parts = value?.split(":") ?? [];
  const color = parts[parts.length - 1];
  return {
    photo: null,
    icon: parts[0] === "icon" && Object.hasOwn(avatarIcons, parts[1]) ? (parts[1] as AvatarIcon) : null,
    color: color && Object.hasOwn(avatarColors, color) ? (color as AvatarColor) : "blue",
  };
}

export function formatAvatar({ photo, icon, color }: AvatarChoice): string | null {
  if (photo) return photo;
  if (icon) return `icon:${icon}:${color}`;
  return color === "blue" ? null : `color:${color}`;
}

/** Decorative: the name is always next to it. Size and text size come from className. */
export function Avatar({ value, initials, className = "" }: { value: string | null; initials: string; className?: string }) {
  const { photo, icon, color } = parseAvatar(value);
  // eslint-disable-next-line @next/next/no-img-element
  if (photo) return <img src={photo} alt="" className={`shrink-0 rounded-full object-cover ${className}`} />;
  const Icon = icon && avatarIcons[icon].Icon;
  return (
    <span className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${className}`} style={{ backgroundColor: avatarColors[color].hex }} aria-hidden>
      {Icon ? <Icon className="h-[58%] w-[58%]" /> : initials}
    </span>
  );
}
