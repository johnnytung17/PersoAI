"use client";

import { AlertTriangle, ChevronRight, Clock3, Loader2, Send, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useOnce } from "@/lib/hooks";
import { useLang, personName } from "@/lib/i18n";

export type MentorStudentRow = {
  linkId: string;
  status: "pending" | "accepted";
  statusLabel: string;
  studentId: string;
  name: string;
  email: string;
  className: string | null;
  week: { label: string; total: number; done: number; overdue: number; missed: number } | null;
  lastLog: string | null;
  daysSinceLog: number | null;
  weakTopics: string[];
  unreadNudges: number;
  needsAttention: boolean;
};

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Mentor home (advisor request #1): students who accepted, with this week's progress and who needs attention first. */
export function MentorHome() {
  const { lang, tr } = useLang();
  const { ready, role } = useDemo();
  const toast = useToast();
  const [rows, setRows] = useState<MentorStudentRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);

  const once = useOnce();
  const [chatUnread, setChatUnread] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    const [r, t] = await Promise.all([api<MentorStudentRow[]>("/mentor/students"), api<{ linkId: string; unread: number }[]>("/chat/threads")]);
    if (r) setRows(r);
    else setFailed(true);
    if (t) setChatUnread(Object.fromEntries(t.map((x) => [x.linkId, x.unread])));
  }, []);

  useEffect(() => {
    if (role === "mentor") void load();
  }, [role, load]);

  if (!ready) return null;
  if (role !== "mentor")
    return <EmptyState icon={<Users className="h-8 w-8" />} title={tr("Trang dành cho mentor", "A page for mentors")} text={tr("Tài khoản của bạn là học viên. Bạn có thể cho mentor theo dõi ở trang Hồ sơ.", "Yours is a student account. You can let a mentor follow you on the Profile page.")} href="/ho-so#mentor" action={tr("Mở Hồ sơ", "Open Profile")} />;

  async function invite() {
    if (!email.trim() || sending) return;
    setSending(true);
    const { error } = await apiOrError("/mentor/links", { method: "POST", body: { email: email.trim() } });
    setSending(false);
    if (error) return toast.show(error);
    setEmail("");
    toast.show(tr("Đã gửi lời mời. Học viên cần đồng ý trước khi bạn xem được tiến độ.", "Invitation sent. The student must accept before you can see their progress."));
    void load();
  }

  async function cancel(r: MentorStudentRow) {
    const { error } = await apiOrError(`/mentor/links/${r.linkId}`, { method: "DELETE" });
    if (error) return toast.show(error);
    toast.show(r.status === "pending" ? tr("Đã huỷ lời mời.", "Invitation cancelled.") : tr(`Đã ngừng theo dõi ${personName(r.name, lang)}.`, `Stopped following ${personName(r.name, lang)}.`));
    void load();
  }

  const accepted = (rows ?? []).filter((r) => r.status === "accepted").sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention));
  const pending = (rows ?? []).filter((r) => r.status === "pending");

  return (
    <div className="space-y-5">
      <form onSubmit={(e) => { e.preventDefault(); void once(invite); }} className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="invite-email" className="text-sm font-semibold text-ink-900">
            {tr("Mời học viên theo email", "Invite a student by email")}
          </label>
          <p className="text-xs text-ink-500">{tr("Học viên nhận lời mời trong thông báo và phải đồng ý ở trang Hồ sơ; họ có thể ngừng chia sẻ bất cứ lúc nào.", "The student gets the invitation in notifications and must accept it on the Profile page; they can stop sharing at any time.")}</p>
          <input
            id="invite-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@truong.edu.vn"
            className="focus-ring mt-2 w-full rounded-lg border border-line-strong px-3 py-2 text-sm"
          />
        </div>
        <button type="submit" className="btn-primary" disabled={sending || !email.trim()}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />}
          {tr("Gửi lời mời", "Send invitation")}
        </button>
      </form>

      {failed && !rows && <p className="text-sm text-rose-700">{tr("Không tải được danh sách học viên. Kiểm tra backend (cổng 4000) và CSDL.", "Could not load the student list. Check the backend (port 4000) and the database.")}</p>}
      {rows && accepted.length === 0 && (
        <EmptyState icon={<Users className="h-8 w-8" />} title={tr("Chưa có học viên nào đồng ý", "No student has accepted yet")} text={tr("Gửi lời mời theo email ở trên. Học viên đồng ý xong sẽ hiện ở đây.", "Send an invitation by email above. Students who accept appear here.")} />
      )}

      {accepted.length > 0 && (
        <section aria-labelledby="students-heading">
          <h2 id="students-heading" className="text-base font-semibold text-ink-900">
            {tr("Đang theo dõi", "Following")} ({accepted.length})
          </h2>
          <ul className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {accepted.map((r) => {
              const w = r.week;
              const ratio = w && w.total ? w.done / w.total : 0;
              return (
                <li key={r.linkId} className={`card min-w-0 p-4 ${r.needsAttention ? "ring-1 ring-amber-300" : ""}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink-900">
                        {personName(r.name, lang)} {r.className && <span className="font-normal text-ink-500">· {r.className}</span>}
                      </p>
                      <p className="truncate text-xs text-ink-500">{r.email}</p>
                    </div>
                    {r.needsAttention && (
                      <span className="pill inline-flex shrink-0 items-center gap-1 bg-amber-50 text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                        {tr("Cần chú ý", "Needs attention")}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <div className="flex justify-between text-xs text-ink-500">
                      <span>{tr("Tuần", "Week")} {w?.label}</span>
                      <span>
                        {w?.done ?? 0}/{w?.total ?? 0} {tr("việc xong", "tasks done")}
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)} aria-label={tr(`Tiến độ tuần của ${personName(r.name, lang)}`, `Week progress of ${personName(r.name, lang)}`)}>
                      <div className="h-full rounded-full bg-indigo-600" style={{ width: `${ratio * 100}%` }} />
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-lg bg-muted p-2">
                      <dt className="text-ink-500">{tr("Quá hạn", "Overdue")}</dt>
                      <dd className={`text-base font-semibold ${w?.overdue ? "text-rose-700" : "text-ink-900"}`}>{w?.overdue ?? 0}</dd>
                    </div>
                    <div className="rounded-lg bg-muted p-2">
                      <dt className="text-ink-500">{tr("Bỏ lỡ", "Missed")}</dt>
                      <dd className="text-base font-semibold text-ink-900">{w?.missed ?? 0}</dd>
                    </div>
                    <div className="rounded-lg bg-muted p-2">
                      <dt className="text-ink-500">{tr("Nhật ký gần nhất", "Last log")}</dt>
                      <dd className={`text-base font-semibold ${r.daysSinceLog === null || r.daysSinceLog >= 3 ? "text-rose-700" : "text-ink-900"}`}>
                        {r.lastLog ? ddmm(r.lastLog) : tr("Chưa có", "None")}
                      </dd>
                    </div>
                  </dl>
                  {r.weakTopics.length > 0 && <p className="mt-2 text-xs text-ink-700">{tr("Cần ôn thêm:", "Needs review:")} {r.weakTopics.join(", ")}</p>}
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <button type="button" onClick={() => cancel(r)} className="btn-ghost text-xs">
                      {tr("Ngừng theo dõi", "Stop following")}
                    </button>
                    <Link href={`/mentor/${r.studentId}`} className="btn-secondary text-sm">
                      {tr("Xem chi tiết", "View details")}
                      {(chatUnread[r.linkId] ?? 0) > 0 && <span className="pill bg-rose-600 text-white">{chatUnread[r.linkId]} {tr("tin mới", "new")}</span>}
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {pending.length > 0 && (
        <section aria-labelledby="pending-heading">
          <h2 id="pending-heading" className="text-base font-semibold text-ink-900">
            {tr("Đang chờ đồng ý", "Waiting for consent")} ({pending.length})
          </h2>
          <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
            {pending.map((r) => (
              <li key={r.linkId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-ink-900">{personName(r.name, lang)}</span> <span className="text-ink-500">· {r.email}</span>
                  <span className="mt-0.5 flex items-center gap-1 text-xs text-ink-500">
                    <Clock3 className="h-3.5 w-3.5" aria-hidden />
                    {tr(r.statusLabel, "Pending")}
                  </span>
                </span>
                <button type="button" onClick={() => cancel(r)} className="btn-ghost shrink-0 text-xs" aria-label={tr(`Huỷ lời mời ${personName(r.name, lang)}`, `Cancel invitation to ${personName(r.name, lang)}`)}>
                  <X className="h-4 w-4" aria-hidden />
                  {tr("Huỷ", "Cancel")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="flex items-center gap-1.5 text-xs text-ink-400">
        <Send className="h-3.5 w-3.5" aria-hidden />
        {tr("Mentor chỉ xem, không sửa được kế hoạch hay nhật ký của học viên. Lời nhắc gửi vào thông báo và email (nếu học viên bật).", "Mentors can only view; they cannot edit a student's plan or log. Nudges go to notifications and email (if the student turned it on).")}
      </p>
    </div>
  );
}
