"use client";

import { useCallback, useEffect, useState } from "react";
import { MentorChat } from "@/components/chat/MentorChat";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang, personName } from "@/lib/i18n";

type Link = { id: string; status: "pending" | "accepted"; statusLabel: string; name: string; email: string; createdAt: string };
type MailState = { emailReminders: boolean; email: string | null; emailVerified: boolean; mailReal: boolean };
type Thread = { linkId: string; status: string; canSend: boolean; other: { name: string }; unread: number };

/**
 * Student side of the mentor link and the email reminder switch (advisor requests #1 and #4).
 * A mentor sees nothing until the student accepts here; the student can stop sharing at any time.
 */
export function MentorAccess() {
  const { lang, tr } = useLang();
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

  // Opened from a notification (#mentor, #nhac-nho): these sections appear after the page has loaded, so scroll to them now.
  const loaded = links !== null || email !== null;
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (loaded && (id === "mentor" || id === "nhac-nho")) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [loaded]);

  if (!ready || role !== "student" || (links === null && email === null)) return null;

  async function decide(l: Link, decision: "accepted" | "declined" | "revoked") {
    const { error } = await apiOrError(`/mentor-links/${l.id}/decision`, { method: "POST", body: { decision } });
    if (error) return toast.fail(error);
    toast.show(decision === "accepted" ? tr(`${personName(l.name, lang)} đã có thể xem tiến độ của bạn.`, `${personName(l.name, lang)} can now see your progress.`) : decision === "declined" ? tr("Đã từ chối lời mời.", "Invitation declined.") : tr(`Đã ngừng chia sẻ với ${personName(l.name, lang)}.`, `Stopped sharing with ${personName(l.name, lang)}.`));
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
    if (error) return toast.fail(error);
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
    if (error) return toast.fail(error);
    toast.show(data?.simulated ? tr("Chế độ giả lập: mã được lưu trên máy chủ, không gửi đi.", "Simulation mode: the code is kept on the server and is not sent.") : tr(`Đã gửi mã tới ${data?.email}.`, `Code sent to ${data?.email}.`));
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const { error } = await apiOrError("/notifications/email/verify", { method: "POST", body: { code } });
    setBusy(false);
    if (error) return toast.fail(error);
    setCodeSent(false);
    setCode("");
    setEmail((cur) => cur && { ...cur, emailReminders: true, emailVerified: true });
    toast.show(tr("Đã xác minh email và bật nhắc nhở.", "Email verified and reminders turned on."));
  }

  const active = threads.find((t) => t.linkId === chatOpen);
  const chatWith = links?.find((l) => l.id === chatOpen)?.name ?? active?.other.name;
  const pending = links?.filter((l) => l.status === "pending") ?? [];
  const accepted = links?.filter((l) => l.status === "accepted") ?? [];
  const link = "focus-ring rounded py-1.5 text-sm font-semibold text-indigo-600 hover:underline";

  return (
    <>
      <section id="mentor" aria-labelledby="mentor-heading" className="min-w-0 scroll-mt-24 py-5">
        <h2 id="mentor-heading" className="text-base font-semibold text-ink-900">
          Mentor
        </h2>
        {links?.length === 0 && <p className="mt-1 text-sm text-ink-500">{tr("Chưa có mentor nào mời bạn.", "No mentor has invited you.")}</p>}
        {pending.map((l) => (
          <div key={l.id} className="mt-2 rounded-lg bg-indigo-50 p-4 text-sm">
            <p className="text-ink-900 [overflow-wrap:anywhere]">
              <span className="font-semibold">{personName(l.name, lang)}</span> ({l.email}) {tr("muốn theo dõi tiến độ của bạn.", "wants to follow your progress.")}
            </p>
            <p className="mt-1 text-ink-700">
              {tr("Nếu đồng ý, mentor xem được kế hoạch, nhật ký, kết quả luyện tập và điểm mạnh/yếu của bạn; không sửa được gì, không xem câu hỏi bạn hỏi Trợ lý.", "If you accept, they can see your plan, logs, practice results and strengths/weaknesses; they cannot edit anything or see your questions to the Assistant.")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-primary" onClick={() => decide(l, "accepted")}>
                {tr("Đồng ý", "Accept")}
              </button>
              <button type="button" className="btn-ghost" onClick={() => decide(l, "declined")}>
                {tr("Từ chối", "Decline")}
              </button>
            </div>
          </div>
        ))}
        {accepted.map((l) => (
          <div key={l.id} className="mt-1 text-sm">
            <p className="text-ink-500 [overflow-wrap:anywhere]" title={l.email}>
              {tr(`${personName(l.name, lang)} đang theo dõi tiến độ của bạn.`, `${personName(l.name, lang)} is following your progress.`)}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
              <button type="button" className={link} onClick={() => toggleChat(l.id)}>
                {tr("Nhắn tin", "Message")}
                {unreadOf(l.id) > 0 && <span className="pill ml-1.5 bg-rose-600 text-white">{unreadOf(l.id)}</span>}
              </button>
              <button type="button" className={`${link} text-ink-500`} onClick={() => decide(l, "revoked")}>
                {tr("Ngừng chia sẻ", "Stop sharing")}
              </button>
            </div>
          </div>
        ))}
        {history.length > 0 && (
          <p className="mt-3 text-sm text-ink-500">
            {tr("Trò chuyện cũ:", "Past conversations:")}{" "}
            {history.map((t, i) => (
              <span key={t.linkId}>
                {i > 0 && ", "}
                <button type="button" className={link} onClick={() => toggleChat(t.linkId)}>
                  {t.other.name}
                </button>
              </span>
            ))}
          </p>
        )}
        <Modal
          open={chatOpen !== null}
          onClose={() => chatOpen && toggleChat(chatOpen)}
          title={chatWith ?? "Mentor"}
          description={active?.status === "revoked" ? tr("Bạn đã ngừng chia sẻ với mentor này. Chỉ bạn xem lại được, không gửi thêm.", "You stopped sharing with this mentor. Only you can read this; no new messages.") : undefined}
        >
          {chatOpen && <MentorChat linkId={chatOpen} otherName={chatWith ?? "Mentor"} />}
        </Modal>
      </section>

      <section id="nhac-nho" aria-labelledby="remind-heading" className="min-w-0 scroll-mt-24 py-5">
        <h2 id="remind-heading" className="text-base font-semibold text-ink-900">
          {tr("Nhắc qua email", "Email reminders")}
        </h2>
        <label className="mt-1 flex cursor-pointer items-center justify-between gap-4 text-sm text-ink-500">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {tr("Một email tổng hợp mỗi ngày, cùng lời nhắn của mentor", "One summary email a day, plus mentor messages")}
            {email?.email && tr(`, gửi tới ${email.email}`, `, sent to ${email.email}`)}
          </span>
          <input type="checkbox" checked={!!email?.emailReminders} disabled={busy || !email} onChange={toggleEmail} className="h-5 w-5 shrink-0 accent-indigo-600" aria-labelledby="remind-heading" />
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
        {email && !email.mailReal && <p className="mt-2 text-sm text-ink-500">{tr("Máy chủ chưa bật gửi email nên hiện chưa có email nào được gửi đi.", "The server has email turned off, so no email is sent for now.")}</p>}
      </section>
    </>
  );
}
