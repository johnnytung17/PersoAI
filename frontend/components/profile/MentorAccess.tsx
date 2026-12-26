"use client";

import { BellRing, Check, MessagesSquare, ShieldCheck, UserCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { MentorChat } from "@/components/chat/MentorChat";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";

type Link = { id: string; status: "pending" | "accepted"; statusLabel: string; name: string; email: string; createdAt: string };
type MailState = { emailReminders: boolean; email: string | null; emailVerified: boolean; mailReal: boolean };
type Thread = { linkId: string; status: string; canSend: boolean; other: { name: string }; unread: number };

/**
 * Student side of the mentor link and the email reminder switch (advisor requests #1 and #4).
 * A mentor sees nothing until the student accepts here; the student can stop sharing at any time.
 */
export function MentorAccess() {
  const { tr } = useLang();
  const { ready, role } = useDemo();
  const toast = useToast();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [email, setEmail] = useState<MailState | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [chatOpen, setChatOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [l, n, t] = await Promise.all([api<Link[]>("/mentor-links"), api<MailState>("/notifications"), api<Thread[]>("/chat/threads")]);
    if (l) setLinks(l);
    if (n) setEmail(n);
    if (t) setThreads(t);
  }, []);

  useEffect(() => {
    if (ready && role === "student") void load();
  }, [ready, role, load]);

  if (!ready || role !== "student" || (links === null && email === null)) return null;

  async function decide(l: Link, decision: "accepted" | "declined" | "revoked") {
    const { error } = await apiOrError(`/mentor-links/${l.id}/decision`, { method: "POST", body: { decision } });
    if (error) return toast.show(error);
    toast.show(decision === "accepted" ? tr(`${l.name} đã có thể xem tiến độ của bạn.`, `${l.name} can now see your progress.`) : decision === "declined" ? tr("Đã từ chối lời mời.", "Invitation declined.") : tr(`Đã ngừng chia sẻ với ${l.name}.`, `Stopped sharing with ${l.name}.`));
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
    if (!email) return;
    // The address must be proved first: the switch then turns on by itself after the right code.
    if (!email.emailReminders && !email.emailVerified) return void sendCode();
    const next = !email.emailReminders;
    const { error } = await apiOrError("/notifications/settings", { method: "PUT", body: { emailReminders: next } });
    if (error) return toast.show(error);
    setEmail({ ...email, emailReminders: next });
    toast.show(next ? tr("Đã bật email nhắc nhở.", "Email reminders on.") : tr("Đã tắt email nhắc nhở.", "Email reminders off."));
  }

  async function sendCode() {
    if (busy) return;
    setBusy(true);
    const { data, error, status } = await apiOrError<{ email: string; simulated: boolean }>("/notifications/email/code", { method: "POST" });
    setBusy(false);
    // 429 = a code was sent a moment ago: keep the field open so it can still be typed.
    if (data || status === 429) setCodeSent(true);
    toast.show(error ?? (data?.simulated ? tr("Chế độ giả lập: mã nằm trong email_outbox, không gửi đi.", "Simulation mode: the code is in email_outbox and is not sent.") : tr(`Đã gửi mã tới ${data?.email}.`, `Code sent to ${data?.email}.`)));
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const { error } = await apiOrError("/notifications/email/verify", { method: "POST", body: { code } });
    setBusy(false);
    if (error) return toast.show(error);
    setCodeSent(false);
    setCode("");
    setEmail((cur) => cur && { ...cur, emailReminders: true, emailVerified: true });
    toast.show(tr("Đã xác minh email và bật nhắc nhở.", "Email verified and reminders turned on."));
  }

  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-2">
      <section id="mentor" aria-labelledby="mentor-heading" className="card min-w-0 scroll-mt-24 p-5">
        <h2 id="mentor-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <UserCheck className="h-5 w-5 text-indigo-600" aria-hidden />
          {tr("Mentor theo dõi tiến độ", "Mentor follow-up")}
        </h2>
        <p className="mt-1 text-xs text-ink-500">
          {tr("Mentor được xem kế hoạch, nhật ký, kết quả luyện tập và điểm mạnh/yếu của bạn; không sửa được gì, không xem câu hỏi bạn hỏi Trợ lý.", "A mentor can see your plan, logs, practice results and strengths/weaknesses; they cannot edit anything or see your questions to the Assistant.")}
        </p>
        {!links || links.length === 0 ? (
          <p className="mt-3 text-sm text-ink-500">{tr("Chưa có mentor nào mời bạn.", "No mentor has invited you.")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {links.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-ink-900">{l.name}</span> <span className="text-ink-500">· {l.email}</span>
                  <span className={`pill ml-2 ${l.status === "accepted" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{tr(l.statusLabel, l.status === "accepted" ? "Accepted" : "Pending")}</span>
                </span>
                {l.status === "pending" ? (
                  <span className="flex gap-2">
                    <button type="button" className="btn-primary text-xs" onClick={() => decide(l, "accepted")}>
                      <Check className="h-4 w-4" aria-hidden />
                      {tr("Đồng ý", "Accept")}
                    </button>
                    <button type="button" className="btn-secondary text-xs" onClick={() => decide(l, "declined")}>
                      <X className="h-4 w-4" aria-hidden />
                      {tr("Từ chối", "Decline")}
                    </button>
                  </span>
                ) : (
                  <span className="flex gap-2">
                    <button type="button" className="btn-secondary text-xs" aria-expanded={chatOpen === l.id} onClick={() => toggleChat(l.id)}>
                      <MessagesSquare className="h-4 w-4" aria-hidden />
                      {tr("Nhắn tin", "Message")}
                      {unreadOf(l.id) > 0 && chatOpen !== l.id && <span className="pill bg-rose-600 text-white">{unreadOf(l.id)}</span>}
                    </button>
                    <button type="button" className="btn-ghost text-xs" onClick={() => decide(l, "revoked")}>
                      {tr("Ngừng chia sẻ", "Stop sharing")}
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
            <h3 className="text-sm font-semibold text-ink-900">{tr("Lịch sử trò chuyện cũ", "Past conversations")}</h3>
            <p className="text-xs text-ink-500">{tr("Bạn đã ngừng chia sẻ với các mentor này. Chỉ bạn xem lại được, không gửi thêm.", "You stopped sharing with these mentors. Only you can read these; no new messages.")}</p>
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

      <section id="nhac-nho" aria-labelledby="remind-heading" className="card min-w-0 scroll-mt-24 p-5">
        <h2 id="remind-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <BellRing className="h-5 w-5 text-indigo-600" aria-hidden />
          {tr("Nhắc nhở", "Reminders")}
        </h2>
        <p className="mt-1 text-xs text-ink-500">
          {tr("PersoAI nhắc khi hôm nay còn việc, khi có việc quá hạn, hoặc khi 2 ngày liền chưa ghi nhật ký. Nhắc trong ứng dụng luôn bật; email là tuỳ chọn.", "PersoAI reminds you when tasks remain today, when something is overdue, or after 2 days without a log. In-app reminders are always on; email is optional.")}
        </p>
        <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm">
          <span>
            <span className="block font-semibold text-ink-900">{tr("Gửi email nhắc nhở", "Send reminder emails")}</span>
            <span className="block text-xs text-ink-500">{tr("Một email tổng hợp mỗi ngày, cộng lời nhắc và tin nhắn của mentor.", "One daily summary email, plus mentor nudges and messages.")}{email?.email ? tr(` Gửi tới ${email.email}.`, ` Sent to ${email.email}.`) : ""}</span>
          </span>
          <input type="checkbox" role="switch" checked={!!email?.emailReminders} disabled={busy} onChange={toggleEmail} className="h-5 w-5 shrink-0 accent-indigo-600" />
        </label>
        {codeSent && !email?.emailVerified && (
          <form onSubmit={verifyCode} className="mt-3 rounded-lg border border-line p-3">
            <label htmlFor="email-code" className="block text-sm font-semibold text-ink-900">
              {tr("Nhập mã 6 số đã gửi tới email", "Enter the 6-digit code sent to your email")}
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                id="email-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                className="field w-32"
              />
              <button type="submit" className="btn-primary text-xs" disabled={busy || code.length !== 6}>
                {tr("Xác minh", "Verify")}
              </button>
              <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={sendCode}>
                {tr("Gửi lại mã", "Resend code")}
              </button>
            </div>
            <p className="mt-2 text-xs text-ink-500">{tr("Mã có hiệu lực 10 phút. Không thấy email thì kiểm tra mục Thư rác.", "The code is valid for 10 minutes. If you do not see the email, check Spam.")}</p>
          </form>
        )}
        {email && !email.mailReal && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-400">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {tr("Chưa cấu hình máy chủ mail: email được ghi vào hộp thư đi (email_outbox) thay vì gửi thật.", "No mail server configured: emails are written to the outbox (email_outbox) instead of being sent.")}
          </p>
        )}
      </section>
    </div>
  );
}
