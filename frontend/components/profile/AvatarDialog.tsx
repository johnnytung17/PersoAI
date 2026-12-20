"use client";

import { Check, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Avatar, avatarColors, avatarIcons, formatAvatar, parseAvatar, type AvatarChoice, type AvatarColor, type AvatarIcon } from "@/components/ui/Avatar";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useDemo } from "@/lib/demo";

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
  const toast = useToast();
  const { user, changeAvatar } = useDemo();
  const [choice, setChoice] = useState<AvatarChoice>(() => parseAvatar(user.avatar));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mounted, setMounted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Increases on every pick, so a slow photo never replaces a choice made after it.
  const pickId = useRef(0);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    pickId.current++;
    if (!open) return;
    setChoice(parseAvatar(user.avatar));
    setError(null);
  }, [open, user.avatar]);

  function pick(next: Partial<AvatarChoice>) {
    pickId.current++;
    setError(null);
    setChoice((c) => ({ ...c, photo: null, ...next }));
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    const id = ++pickId.current;
    setError(null);
    if (!PHOTO_TYPES.includes(file.type)) return setError("Chỉ nhận ảnh JPG, PNG hoặc WebP.");
    if (file.size > MAX_FILE_MB * 1024 * 1024) return setError(`Ảnh vượt quá ${MAX_FILE_MB} MB.`);
    try {
      const photo = await toSquarePhoto(file);
      if (id === pickId.current) setChoice((c) => ({ ...c, photo, icon: null }));
    } catch {
      if (id === pickId.current) setError("Không đọc được ảnh này. Bạn thử ảnh khác nhé.");
    }
  }

  async function save() {
    setSaving(true);
    const err = await changeAvatar(formatAvatar(choice));
    setSaving(false);
    if (err) return setError(err);
    toast.show("Đã đổi ảnh đại diện");
    onClose();
  }

  // Rendered in <body>: the sticky header has its own stacking layer and would put the dialog under the chat button.
  if (!mounted) return null;
  const value = formatAvatar(choice);
  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      title="Đổi ảnh đại diện"
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Huỷ
          </button>
          <button type="button" className="btn-primary" disabled={saving || value === user.avatar} onClick={save}>
            {saving ? "Đang lưu…" : "Lưu"}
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
              Tải ảnh lên
            </button>
            <p className="mt-1.5 text-xs text-ink-500">JPG, PNG hoặc WebP, tối đa {MAX_FILE_MB} MB. Ảnh được cắt vuông ở giữa.</p>
            <input
              ref={fileRef}
              type="file"
              accept={PHOTO_TYPES.join(",")}
              className="hidden"
              aria-label="Chọn ảnh đại diện từ máy"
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
          <legend className="text-sm font-semibold text-ink-900">Chữ cái hoặc biểu tượng</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" aria-label="Chữ cái đầu của tên" aria-pressed={!choice.photo && !choice.icon} onClick={() => pick({ icon: null })} className={`focus-ring rounded-full ${ring(!choice.photo && !choice.icon)}`}>
              <Avatar value={formatAvatar({ photo: null, icon: null, color: choice.color })} initials={user.initials} className="h-10 w-10" />
            </button>
            {(Object.keys(avatarIcons) as AvatarIcon[]).map((icon) => (
              <button key={icon} type="button" aria-label={avatarIcons[icon].label} title={avatarIcons[icon].label} aria-pressed={choice.icon === icon} onClick={() => pick({ icon })} className={`focus-ring rounded-full ${ring(choice.icon === icon)}`}>
                <Avatar value={`icon:${icon}:${choice.color}`} initials="" className="h-10 w-10" />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold text-ink-900">Màu nền</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {(Object.keys(avatarColors) as AvatarColor[]).map((color) => {
              const on = !choice.photo && choice.color === color;
              return (
                <button key={color} type="button" aria-label={avatarColors[color].label} title={avatarColors[color].label} aria-pressed={on} onClick={() => pick({ color })} className={`focus-ring grid h-8 w-8 place-items-center rounded-full text-white ${ring(on)}`} style={{ backgroundColor: avatarColors[color].hex }}>
                  {on && <Check className="h-4 w-4" aria-hidden />}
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
