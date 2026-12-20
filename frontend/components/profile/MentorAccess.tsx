"use client";

import { BellRing, Check, MessagesSquare, ShieldCheck, UserCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { MentorChat } from "@/components/chat/MentorChat";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";

type Link = { id: string; status: "pending" | "accepted"; statusLabel: string; name: string; email: string; createdAt: string };
type Thread = { linkId: string; status: string; canSend: boolean; other: { name: string }; unread: number };

/**
 * Student side of the mentor link and the email reminder switch (advisor requests #1 and #4).
 * A mentor sees nothing until the student accepts here; the student can stop sharing at any time.
 */
export function MentorAccess() {
  const { ready, role } = useDemo();
  const toast = useToast();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [email, setEmail] = useState<boolean | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [chatOpen, setChatOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [l, n, t] = await Promise.all([api<Link[]>("/mentor-links"), api<{ emailReminders: boolean }>("/notifications"), api<Thread[]>("/chat/threads")]);
    if (l) setLinks(l);
    if (n) setEmail(n.emailReminders);
    if (t) setThreads(t);
  }, []);

  useEffect(() => {
    if (ready && role === "student") void load();
  }, [ready, role, load]);

  if (!ready || role !== "student" || (links === null && email === null)) return null;

  async function decide(l: Link, decision: "accepted" | "declined" | "revoked") {
    const { error } = await apiOrError(`/mentor-links/${l.id}/decision`, { method: "POST", body: { decision } });
    if (error) return toast.show(error);
    toast.show(decision === "accepted" ? `${l.name} đã có thể xem tiến độ của bạn.` : decision === "declined" ? "Đã từ chối lời mời." : `Đã ngừng chia sẻ với ${l.name}.`);
    if (decision === "revoked") setChatOpen(null);
    void load();
  }

  function toggleChat(id: string) {
    setChatOpen((cur) => (cur === id ? null : id));
    void load(); // refresh the unread counts after reading or closing
  }
  const unreadOf = (id: string) => threads.find((t) => t.linkId === id)?.unread ?? 0;
  const history = threads.filter((t) => t.status === "revoked");

  async function toggleEmail() {
    const next = !email;
    const { error } = await apiOrError("/notifications/settings", { method: "PUT", body: { emailReminders: next } });
    if (error) return toast.show(error);
    setEmail(next);
    toast.show(next ? "Đã bật email nhắc nhở." : "Đã tắt email nhắc nhở.");
  }

  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-2">
      <section id="mentor" aria-labelledby="mentor-heading" className="card scroll-mt-24 p-5">
        <h2 id="mentor-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <UserCheck className="h-5 w-5 text-indigo-600" aria-hidden />
          Mentor theo dõi tiến độ
        </h2>
        <p className="mt-1 text-xs text-ink-500">
          Mentor được xem kế hoạch, nhật ký, kết quả luyện tập và điểm mạnh/yếu của bạn; không sửa được gì, không xem câu hỏi bạn hỏi Trợ lý.
        </p>
        {!links || links.length === 0 ? (
          <p className="mt-3 text-sm text-ink-500">Chưa có mentor nào mời bạn.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {links.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-ink-900">{l.name}</span> <span className="text-ink-500">· {l.email}</span>
                  <span className={`pill ml-2 ${l.status === "accepted" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{l.statusLabel}</span>
                </span>
                {l.status === "pending" ? (
                  <span className="flex gap-2">
                    <button type="button" className="btn-primary text-xs" onClick={() => decide(l, "accepted")}>
                      <Check className="h-4 w-4" aria-hidden />
                      Đồng ý
                    </button>
                    <button type="button" className="btn-secondary text-xs" onClick={() => decide(l, "declined")}>
                      <X className="h-4 w-4" aria-hidden />
                      Từ chối
                    </button>
                  </span>
                ) : (
                  <span className="flex gap-2">
                    <button type="button" className="btn-secondary text-xs" aria-expanded={chatOpen === l.id} onClick={() => toggleChat(l.id)}>
                      <MessagesSquare className="h-4 w-4" aria-hidden />
                      Nhắn tin
                      {unreadOf(l.id) > 0 && chatOpen !== l.id && <span className="pill bg-rose-600 text-white">{unreadOf(l.id)}</span>}
                    </button>
                    <button type="button" className="btn-ghost text-xs" onClick={() => decide(l, "revoked")}>
                      Ngừng chia sẻ
                    </button>
                  </span>
                )}
                {l.status === "accepted" && chatOpen === l.id && (
                  <div className="w-full basis-full">
                    <MentorChat linkId={l.id} otherName={l.name} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {history.length > 0 && (
          <div className="mt-4 border-t border-line pt-3">
            <h3 className="text-sm font-semibold text-ink-900">Lịch sử trò chuyện cũ</h3>
            <p className="text-xs text-ink-500">Bạn đã ngừng chia sẻ với các mentor này. Chỉ bạn xem lại được, không gửi thêm.</p>
            <ul className="mt-2 divide-y divide-line">
              {history.map((t) => (
                <li key={t.linkId} className="py-2 text-sm">
                  <button type="button" className="focus-ring rounded font-semibold text-indigo-600 hover:underline" aria-expanded={chatOpen === t.linkId} onClick={() => toggleChat(t.linkId)}>
                    {t.other.name}
                  </button>
                  {chatOpen === t.linkId && (
                    <div className="mt-2">
                      <MentorChat linkId={t.linkId} otherName={t.other.name} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section id="nhac-nho" aria-labelledby="remind-heading" className="card scroll-mt-24 p-5">
        <h2 id="remind-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <BellRing className="h-5 w-5 text-indigo-600" aria-hidden />
          Nhắc nhở
        </h2>
        <p className="mt-1 text-xs text-ink-500">
          PersoAI nhắc khi hôm nay còn việc, khi có việc quá hạn, hoặc khi 2 ngày liền chưa ghi nhật ký. Nhắc trong ứng dụng luôn bật; email là tuỳ chọn.
        </p>
        <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm">
          <span>
            <span className="block font-semibold text-ink-900">Gửi email nhắc nhở</span>
            <span className="block text-xs text-ink-500">Tối đa một email cho mỗi loại nhắc nhở mỗi ngày, cộng lời nhắc của mentor.</span>
          </span>
          <input type="checkbox" role="switch" checked={!!email} onChange={toggleEmail} className="h-5 w-5 shrink-0 accent-indigo-600" />
        </label>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-400">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
          Bản demo chưa nối máy chủ mail: email được ghi vào hộp thư đi (email_outbox) thay vì gửi thật.
        </p>
      </section>
    </div>
  );
}
