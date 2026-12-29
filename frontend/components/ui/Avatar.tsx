"use client";

import { Bird, BookOpen, Cat, Code2, Coffee, Dog, Fish, Flower, Leaf, Music, Rabbit, Rocket, Star, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, CHANGED_EVENT } from "@/lib/api";

// Built-in choices; keep the keys in sync with backend/src/auth/avatar.ts. White on every color has a contrast of at least 4.5:1.
export const avatarColors = {
  blue: { label: ["Xanh dương", "Blue"], hex: "#0056D2" },
  teal: { label: ["Xanh ngọc", "Teal"], hex: "#0F766E" },
  green: { label: ["Xanh lá", "Green"], hex: "#15803D" },
  amber: { label: ["Cam đất", "Amber"], hex: "#B45309" },
  red: { label: ["Đỏ", "Red"], hex: "#B91C1C" },
  pink: { label: ["Hồng", "Pink"], hex: "#BE185D" },
  purple: { label: ["Tím", "Purple"], hex: "#7E22CE" },
  slate: { label: ["Xám", "Grey"], hex: "#475569" },
  // One per badge, in the badge's tone; open once that badge is earned (badgeOfColor).
  b1: { label: ["Nâu hạt đào", "Seed brown"], hex: "#8A4B2F" },
  b2: { label: ["Xanh mầm", "Sprout green"], hex: "#3F6F3A" },
  b3: { label: ["Xanh đào non", "Sapling sage"], hex: "#2F6B66" },
  b4: { label: ["Hồng nụ đào", "Bud rose"], hex: "#A8516A" },
  b5: { label: ["Vàng hoa đào", "Blossom gold"], hex: "#96681A" },
  b6: { label: ["Đỏ đào chín", "Ripe peach"], hex: "#B5462F" },
} satisfies Record<string, { label: [string, string]; hex: string }>;
export type AvatarColor = keyof typeof avatarColors;
/** The badge (1..6) a color belongs to, or null for the basic colors. */
export const badgeOfColor = (color: AvatarColor) => (/^b[1-6]$/.test(color) ? Number(color[1]) : null);

export const avatarIcons = {
  cat: { label: ["Mèo", "Cat"], Icon: Cat },
  dog: { label: ["Chó", "Dog"], Icon: Dog },
  bird: { label: ["Chim", "Bird"], Icon: Bird },
  fish: { label: ["Cá", "Fish"], Icon: Fish },
  rabbit: { label: ["Thỏ", "Rabbit"], Icon: Rabbit },
  leaf: { label: ["Lá cây", "Leaf"], Icon: Leaf },
  rocket: { label: ["Tên lửa", "Rocket"], Icon: Rocket },
  book: { label: ["Sách", "Book"], Icon: BookOpen },
  code: { label: ["Lập trình", "Coding"], Icon: Code2 },
  music: { label: ["Âm nhạc", "Music"], Icon: Music },
  coffee: { label: ["Cà phê", "Coffee"], Icon: Coffee },
  star: { label: ["Ngôi sao", "Star"], Icon: Star },
  flower: { label: ["Cánh hoa", "Blossom"], Icon: Flower },
} satisfies Record<string, { label: [string, string]; Icon: LucideIcon }>;
export type AvatarIcon = keyof typeof avatarIcons;

/** badge: a fixed badge number, or "latest" = the highest one earned at the time it is shown. */
export type AvatarChoice = { photo: string | null; icon: AvatarIcon | null; color: AvatarColor; badge: number | "latest" | null };

/** Reads the stored value; anything unknown falls back to the first letter on blue. */
export function parseAvatar(value: string | null): AvatarChoice {
  if (value?.startsWith("data:image/")) return { photo: value, icon: null, color: "blue", badge: null };
  const badge = /^badge:([1-6]|latest)$/.exec(value ?? "")?.[1];
  if (badge) return { photo: null, icon: null, color: "blue", badge: badge === "latest" ? "latest" : Number(badge) };
  const parts = value?.split(":") ?? [];
  const color = parts[parts.length - 1];
  return {
    photo: null,
    icon: parts[0] === "icon" && Object.hasOwn(avatarIcons, parts[1]) ? (parts[1] as AvatarIcon) : null,
    color: color && Object.hasOwn(avatarColors, color) ? (color as AvatarColor) : "blue",
    badge: null,
  };
}

export function formatAvatar({ photo, icon, color, badge }: AvatarChoice): string | null {
  if (photo) return photo;
  if (badge) return `badge:${badge}`;
  if (icon) return `icon:${icon}:${color}`;
  return color === "blue" ? null : `color:${color}`;
}

/** The highest badge of the signed-in account, read only when asked for and again after something is saved. */
function useLatestBadge(enabled: boolean): number | null {
  const [badge, setBadge] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => void api<{ badges: { earnedOn: string | null }[] }>("/streak").then((s) => alive && s && setBadge(s.badges.filter((b) => b.earnedOn).length || null));
    load();
    window.addEventListener(CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, [enabled]);
  return enabled ? badge : null;
}

/** Decorative: the name is always next to it. Size and text size come from className. */
export function Avatar({ value, initials, className = "" }: { value: string | null; initials: string; className?: string }) {
  const { photo, icon, color, badge } = parseAvatar(value);
  const latest = useLatestBadge(badge === "latest");
  const medal = badge === "latest" ? latest : badge;
  // eslint-disable-next-line @next/next/no-img-element
  if (photo) return <img src={photo} alt="" className={`shrink-0 rounded-full object-cover ${className}`} />;
  // Until the first badge is earned, "latest" shows the first letter.
  // eslint-disable-next-line @next/next/no-img-element
  if (medal) return <img src={`/streak/badge-${medal}.webp`} alt="" className={`shrink-0 rounded-full object-cover ${className}`} />;
  const Icon = icon && avatarIcons[icon].Icon;
  return (
    <span className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${className}`} style={{ backgroundColor: avatarColors[color].hex }} aria-hidden>
      {Icon ? <Icon className="h-[58%] w-[58%]" /> : initials}
    </span>
  );
}
