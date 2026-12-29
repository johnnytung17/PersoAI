"use client";

import { Check, Lock, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar, avatarColors, avatarIcons, badgeOfColor, formatAvatar, parseAvatar, type AvatarChoice, type AvatarColor, type AvatarIcon } from "@/components/ui/Avatar";
import { STAGES, type Streak } from "@/components/today/StreakLine";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_FILE_MB = 10;
const SIZE = 256;

/** Crops the middle square and shrinks it to 256×256 JPEG. Redrawing also drops metadata such as the GPS position. */
async function toSquarePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx || !side) throw new Error("canvas");
    ctx.fillStyle = "#ffffff"; // JPEG has no transparency
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const ring = (on: boolean) => (on ? "ring-2 ring-indigo-600 ring-offset-2" : "");

export function AvatarDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tr } = useLang();
  const toast = useToast();
  const { user, changeAvatar } = useDemo();
  const [choice, setChoice] = useState<AvatarChoice>(() => parseAvatar(user.avatar));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [badges, setBadges] = useState<Streak["badges"]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  // Increases on every pick, so a slow photo never replaces a choice made after it.
  const pickId = useRef(0);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    pickId.current++;
    if (!open) return;
    setChoice(parseAvatar(user.avatar));
    setError(null);
    // Until the answer arrives every badge stays locked; the server checks again on save.
    void api<Streak>("/streak").then((s) => setBadges(s?.badges ?? []));
  }, [open, user.avatar]);

  function pick(next: Partial<AvatarChoice>) {
    pickId.current++;
    setError(null);
    setChoice((c) => ({ ...c, photo: null, badge: null, ...next }));
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    const id = ++pickId.current;
    setError(null);
    if (!PHOTO_TYPES.includes(file.type)) return setError(tr("Chỉ nhận ảnh JPG, PNG hoặc WebP.", "Only JPG, PNG or WebP images."));
    if (file.size > MAX_FILE_MB * 1024 * 1024) return setError(tr(`Ảnh vượt quá ${MAX_FILE_MB} MB.`, `The image is larger than ${MAX_FILE_MB} MB.`));
    try {
      const photo = await toSquarePhoto(file);
      if (id === pickId.current) setChoice((c) => ({ ...c, photo, icon: null, badge: null }));
    } catch {
      if (id === pickId.current) setError(tr("Không đọc được ảnh này. Bạn thử ảnh khác nhé.", "This image could not be read. Try another one."));
    }
  }

  async function save() {
    setSaving(true);
    const err = await changeAvatar(formatAvatar(choice));
    setSaving(false);
    if (err) return setError(err);
    toast.show(tr("Đã đổi ảnh đại diện", "Avatar changed"));
    onClose();
  }

  // Rendered in <body>: the sticky header has its own stacking layer and would put the dialog under the chat button.
  if (!mounted) return null;
  const value = formatAvatar(choice);
  const earned = (n: number) => Boolean(badges[n - 1]?.earnedOn);
  const need = (n: number) => tr(`cần chuỗi ${badges[n - 1]?.days ?? "…"} ngày`, `needs a ${badges[n - 1]?.days ?? "…"}-day streak`);
  const latest = badges.filter((b) => b.earnedOn).length;
  const letterOrIcon = !choice.photo && !choice.badge;
  const swatch = (color: AvatarColor) => {
    const n = badgeOfColor(color);
    const locked = n !== null && !earned(n);
    const on = letterOrIcon && choice.color === color;
    const name = tr(...avatarColors[color].label) + (locked ? `, ${need(n)}` : "");
    return (
      <button key={color} type="button" disabled={locked} aria-label={name} title={name} aria-pressed={on} onClick={() => pick({ color })} className={`focus-ring grid h-8 w-8 place-items-center rounded-full text-white disabled:cursor-not-allowed disabled:opacity-40 ${ring(on)}`} style={{ backgroundColor: avatarColors[color].hex }}>
        {locked ? <Lock className="h-3.5 w-3.5" aria-hidden /> : on && <Check className="h-4 w-4" aria-hidden />}
      </button>
    );
  };
  const colors = Object.keys(avatarColors) as AvatarColor[];
  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Đổi ảnh đại diện", "Change avatar")}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {tr("Huỷ", "Cancel")}
          </button>
          <button type="button" className="btn-primary" disabled={saving || value === user.avatar} onClick={save}>
            {saving ? tr("Đang lưu…", "Saving…") : tr("Lưu", "Save")}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <Avatar value={value} initials={user.initials} className="h-20 w-20 text-3xl" />
          <div className="min-w-0">
            <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()} data-autofocus>
              <Upload className="h-4 w-4" aria-hidden />
              {tr("Tải ảnh lên", "Upload a photo")}
            </button>
            <p className="mt-1.5 text-xs text-ink-500">{tr(`JPG, PNG hoặc WebP, tối đa ${MAX_FILE_MB} MB. Ảnh được cắt vuông ở giữa.`, `JPG, PNG or WebP, up to ${MAX_FILE_MB} MB. The middle square is kept.`)}</p>
            <input
              ref={fileRef}
              type="file"
              accept={PHOTO_TYPES.join(",")}
              className="hidden"
              aria-label={tr("Chọn ảnh đại diện từ máy", "Choose an avatar from your device")}
              onChange={(e) => {
                void pickFile(e.target.files?.[0]);
                e.target.value = ""; // the same file can be picked again
              }}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </p>
        )}
        <fieldset>
          <legend className="text-sm font-semibold text-ink-900">{tr("Chữ cái hoặc biểu tượng", "Initial or icon")}</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" aria-label={tr("Chữ cái đầu của tên", "First letter of your name")} aria-pressed={letterOrIcon && !choice.icon} onClick={() => pick({ icon: null })} className={`focus-ring rounded-full ${ring(letterOrIcon && !choice.icon)}`}>
              <Avatar value={formatAvatar({ photo: null, icon: null, color: choice.color, badge: null })} initials={user.initials} className="h-10 w-10" />
            </button>
            {(Object.keys(avatarIcons) as AvatarIcon[]).map((icon) => (
              <button key={icon} type="button" aria-label={tr(...avatarIcons[icon].label)} title={tr(...avatarIcons[icon].label)} aria-pressed={choice.icon === icon} onClick={() => pick({ icon })} className={`focus-ring rounded-full ${ring(choice.icon === icon)}`}>
                <Avatar value={`icon:${icon}:${choice.color}`} initials="" className="h-10 w-10" />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold text-ink-900">{tr("Màu nền", "Background colour")}</legend>
          <div className="mt-2 flex flex-wrap gap-3">{colors.filter((c) => !badgeOfColor(c)).map(swatch)}</div>
          <p className="mt-3 text-xs text-ink-500">{tr("Màu theo huy hiệu", "Badge colours")}</p>
          <div className="mt-1.5 flex flex-wrap gap-3">{colors.filter((c) => badgeOfColor(c)).map(swatch)}</div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold text-ink-900">{tr("Huy hiệu làm ảnh đại diện", "Badge as avatar")}</legend>
          <label className="mt-2 flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              className="h-4 w-4 accent-indigo-600"
              checked={!choice.photo && choice.badge === "latest"}
              // Unticking keeps the badge that is showing now.
              onChange={(e) => pick({ badge: e.target.checked ? "latest" : latest || null })}
            />
            {tr("Luôn dùng huy hiệu mới nhất", "Always use my newest badge")}
          </label>
          {choice.badge === "latest" && !latest && <p className="mt-1 text-xs text-ink-500">{tr("Chưa có huy hiệu nào, ảnh đang là chữ cái đầu tên.", "No badge yet, so your first letter shows.")}</p>}
          <div className="mt-2 flex flex-wrap gap-3">
            {STAGES.map((stage, i) => {
              const n = i + 1;
              const on = !choice.photo && choice.badge === n;
              const name = tr(...stage) + (earned(n) ? "" : `, ${need(n)}`);
              return (
                <button key={n} type="button" disabled={!earned(n)} aria-label={name} title={name} aria-pressed={on} onClick={() => pick({ badge: n })} className={`focus-ring relative rounded-full disabled:cursor-not-allowed ${ring(on)}`}>
                  <img src={`/streak/badge-${n}.webp`} alt="" className={`h-12 w-12 rounded-full object-cover ${earned(n) ? "" : "opacity-30"}`} />
                  {!earned(n) && <Lock className="absolute inset-0 m-auto h-4 w-4 text-ink-900" aria-hidden />}
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>
    </Modal>,
    document.body,
  );
}
