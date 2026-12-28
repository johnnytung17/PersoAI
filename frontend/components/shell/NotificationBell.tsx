"use client";

import { Bell, CalendarClock, CheckCheck, Mail, MessageSquareHeart, MessagesSquare, UserPlus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useDemo } from "@/lib/demo";

import type { Tr } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

export type NotificationItem = {
  id: string;
  kind: "today" | "review" | "overdue" | "inactive" | "mentor_nudge" | "mentor_request" | "makeup" | "mentor_message";
  title: string;
  body: string;
  taskId: string | null;
  sender: string | null;
  createdAt: string;
  read: boolean;
};
type Feed = { unread: number; emailReminders: boolean; items: NotificationItem[] };

const ICON = {
  review: CalendarClock,
  today: CalendarClock,
  overdue: CalendarClock,
  inactive: CalendarClock,
  makeup: CalendarClock,
  mentor_nudge: MessageSquareHeart,
  mentor_request: UserPlus,
  mentor_message: MessagesSquare,
};
// Where each kind of notification leads.
const HREF: Record<NotificationItem["kind"], string> = {
  today: "/",
  review: "/luyen-tap?on=1",
  overdue: "/",
  inactive: "/",
  makeup: "/",
  mentor_nudge: "/",
  mentor_request: "/ho-so#mentor",
  mentor_message: "/ho-so#mentor", // a mentor is sent to /mentor instead (see below)
};

function timeAgo(iso: string, tr: Tr) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return tr(`${min || 1} phút trước`, `${min || 1} min ago`);
  if (min < 60 * 24) return tr(`${Math.round(min / 60)} giờ trước`, `${Math.round(min / 60)} h ago`);
  return new Date(iso).toLocaleDateString(tr("vi-VN", "en-GB"));
}

/** Reminder bell (advisor request #4): the backend runs the reminder rules each time this list is fetched. */
export function NotificationBell() {
  const { tr } = useLang();
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState<Feed | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const { role } = useDemo();

  const load = useCallback(async () => {
    const f = await api<Feed>("/notifications");
    if (f) setFeed(f);
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(load, 5 * 60_000);
    return () => window.clearInterval(t);
  }, [load, pathname]);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function readAll() {
    await api("/notifications/read-all", { method: "POST" });
    setFeed((f) => (f ? { ...f, unread: 0, items: f.items.map((i) => ({ ...i, read: true })) } : f));
  }

  async function readOne(n: NotificationItem) {
    if (n.read) return;
    await api(`/notifications/${n.id}/read`, { method: "POST" });
    setFeed((f) => (f ? { ...f, unread: Math.max(0, f.unread - 1), items: f.items.map((i) => (i.id === n.id ? { ...i, read: true } : i)) } : f));
  }

  if (!feed) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="focus-ring relative grid h-9 w-9 place-items-center rounded-full text-ink-700 hover:bg-slate-50"
      >
        <Bell className="h-5 w-5" aria-hidden />
        <span className="sr-only">{tr("Thông báo", "Notifications")}{feed.unread ? tr(`, ${feed.unread} chưa đọc`, `, ${feed.unread} unread`) : ""}</span>
        {feed.unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white" aria-hidden>
            {feed.unread > 9 ? "9+" : feed.unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label={tr("Thông báo", "Notifications")} className="fixed inset-x-4 top-16 z-50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[360px] overflow-hidden rounded-lg border border-line bg-white shadow-lift">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold text-ink-900">{tr("Nhắc nhở", "Reminders")}</p>
            {feed.unread > 0 && (
              <button type="button" onClick={readAll} className="focus-ring inline-flex items-center gap-1 rounded text-xs font-semibold text-indigo-600 hover:underline">
                <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                {tr("Đánh dấu đã đọc", "Mark all read")}
              </button>
            )}
          </div>
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
            {feed.items.length === 0 && <li className="px-4 py-6 text-center text-sm text-ink-500">{tr("Chưa có nhắc nhở nào.", "No reminders yet.")}</li>}
            {feed.items.map((n) => {
              const Icon = ICON[n.kind];
              return (
                <li key={n.id}>
                  <Link href={n.kind === "mentor_message" && role === "mentor" ? "/mentor" : HREF[n.kind]} onClick={() => readOne(n)} className={`focus-ring flex gap-3 px-4 py-3 hover:bg-indigo-50 ${n.read ? "" : "bg-indigo-50/40"}`}>
                    <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${n.kind.startsWith("mentor") ? "bg-emerald-50 text-emerald-700" : "bg-indigo-50 text-indigo-600"}`} aria-hidden>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className={`block text-sm ${n.read ? "text-ink-700" : "font-semibold text-ink-900"}`}>{n.title}</span>
                      <span className="mt-0.5 block whitespace-pre-line text-xs text-ink-500">{n.body}</span>
                      <span className="mt-1 block text-[11px] text-ink-400">{timeAgo(n.createdAt, tr)}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link href="/ho-so#nhac-nho" className="focus-ring flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs text-ink-500 hover:bg-slate-50">
            <Mail className="h-3.5 w-3.5" aria-hidden />
            {tr("Email nhắc nhở:", "Email reminders:")} {feed.emailReminders ? tr("đang bật", "on") : tr("đang tắt", "off")} · {tr("Đổi trong Hồ sơ", "Change in Profile")}
          </Link>
        </div>
      )}
    </div>
  );
}
