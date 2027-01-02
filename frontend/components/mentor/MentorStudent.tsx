"use client";

import { ArrowLeft, BellRing, CalendarDays, Loader2, MessagesSquare, NotebookPen, Target } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { MentorChat } from "@/components/chat/MentorChat";
import { InsightsPanel, type Insights } from "@/components/insights/InsightsPanel";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";

type Detail = {
  linkId: string;
  student: { id: string; name: string; email: string; className: string | null };
  courses: { id: string; name: string }[];
  course: string;
  goals: { output: string; deadline: string; status: string }[];
  week: { start: string; label: string };
  tasks: { id: string; date: string; title: string; minutes: number; status: string; statusLabel: string; missReason: string | null; missNote: string | null; makeup: boolean }[];
  logs: { date: string; minutes: number; status: string; note: string | null; task: string }[];
  insights: Insights;
  nudges: { title: string; body: string; createdAt: string; read: boolean }[];
};

import type { Pair, Tr } from "@/lib/i18n";
import { useLang, personName } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const STATUS_CLS: Record<string, string> = {
  Xong: "bg-emerald-50 text-emerald-700",
  "Quá hạn": "bg-rose-50 text-rose-700",
  "Bỏ lỡ": "bg-amber-50 text-amber-800",
  "Đang làm": "bg-indigo-50 text-indigo-700",
  "Chưa làm": "bg-slate-100 text-ink-700",
};

/** Statuses arrive from the server as Vietnamese text; only the display is translated. */
const STATUS_TEXT: Record<string, Pair> = { Xong: ["Xong", "Done"], "Quá hạn": ["Quá hạn", "Overdue"], "Bỏ lỡ": ["Bỏ lỡ", "Missed"], "Đang làm": ["Đang làm", "In progress"], "Chưa làm": ["Chưa làm", "Not started"], "Bỏ qua": ["Bỏ qua", "Skipped"] };
const statusText = (s: string, tr: Tr) => (STATUS_TEXT[s] ? tr(...STATUS_TEXT[s]) : s);

export function MentorStudent({ id }: { id: string }) {
  const { lang, tr } = useLang();
  const { ready, role } = useDemo();
  const toast = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [course, setCourse] = useState<string | undefined>();
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const r = await apiOrError<Detail>(`/mentor/students/${encodeURIComponent(id)}${course ? `?course=${encodeURIComponent(course)}` : ""}`);
    if (r.data) setData(r.data);
    else setError(r.error);
  }, [id, course]);

  useEffect(() => {
    if (role === "mentor") void load();
  }, [role, load]);

  if (!ready) return null;
  if (error) return <EmptyState icon={<Target className="h-8 w-8" />} title={tr("Không xem được học viên này", "Cannot view this student")} text={error} href="/mentor" action={tr("Về danh sách học viên", "Back to students")} />;
  if (!data) return <p className="text-sm text-ink-500">{tr("Đang tải…", "Loading…")}</p>;

  const overdue = data.tasks.filter((t) => t.statusLabel === "Quá hạn");
  async function send() {
    if (!message.trim() || sending) return;
    setSending(true);
    const r = await apiOrError(`/mentor/students/${encodeURIComponent(id)}/nudge`, { method: "POST", body: { message: message.trim() } });
    setSending(false);
    if (r.error) return toast.fail(r.error);
    setNudgeOpen(false);
    setMessage("");
    toast.show(tr(`Đã gửi lời nhắc tới ${personName(data!.student.name, lang)}.`, `Nudge sent to ${personName(data!.student.name, lang)}.`));
    void load();
  }
  function openNudge() {
    // Pre-fill from the data so the mentor only needs to adjust.
    const parts: string[] = [];
    if (overdue.length) parts.push(tr(`Tuần này em còn ${overdue.length} việc quá hạn (${overdue.slice(0, 2).map((t) => t.title).join(", ")}).`, `You have ${overdue.length} overdue tasks this week (${overdue.slice(0, 2).map((t) => t.title).join(", ")}).`));
    if (data!.insights.weaknesses.length) parts.push(tr(`Em nên ôn thêm: ${data!.insights.weaknesses.map((w) => w.title).join(", ")}.`, `You should review: ${data!.insights.weaknesses.map((w) => w.title).join(", ")}.`));
    setMessage(parts.length ? `${parts.join(" ")} ${tr("Nếu đang bận, em đánh dấu lý do để xếp lịch làm bù nhé.", "If you are busy, mark the reason so a makeup session can be scheduled.")}` : "");
    setNudgeOpen(true);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/mentor" className="focus-ring inline-flex min-h-[28px] items-center gap-1 rounded text-sm font-semibold text-indigo-600 hover:underline">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {tr("Danh sách học viên", "Students")}
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-ink-900">
            {personName(data.student.name, lang)} {data.student.className && <span className="font-normal text-ink-500">· {data.student.className}</span>}
          </h1>
          <p className="text-sm text-ink-500">{data.student.email}</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {data.courses.length > 1 && (
            <select
              aria-label={tr("Chọn môn", "Choose course")}
              value={data.course}
              onChange={(e) => setCourse(e.target.value)}
              className="focus-ring min-w-0 max-w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm font-semibold"
            >
              {data.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {serverText(c.name, lang)}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn-primary" onClick={openNudge}>
            <BellRing className="h-4 w-4" aria-hidden />
            {tr("Gửi lời nhắc", "Send a nudge")}
          </button>
        </div>
      </div>

      {data.goals.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {data.goals.map((g) => (
            <span key={g.output} className="pill inline-flex items-center gap-1 bg-indigo-50 text-indigo-700">
              <Target className="h-3.5 w-3.5" aria-hidden />
              {g.output} · {tr("hạn", "due")} {ddmm(g.deadline)}
            </span>
          ))}
        </div>
      )}

      <section aria-labelledby="week-heading" className="card overflow-hidden">
        <h2 id="week-heading" className="flex items-center gap-2 px-5 pt-5 text-base font-semibold text-ink-900">
          <CalendarDays className="h-5 w-5 text-indigo-600" aria-hidden />
          {tr("Nhiệm vụ tuần", "Tasks, week")} {data.week.label}
        </h2>
        {data.tasks.length === 0 ? (
          <p className="px-5 pb-5 pt-2 text-sm text-ink-500">{tr("Tuần này học viên chưa có kế hoạch đang áp dụng.", "The student has no active plan this week.")}</p>
        ) : (
          <>
          <ul className="mt-3 divide-y divide-line border-t border-line sm:hidden">
            {data.tasks.map((t) => (
              <li key={t.id} className="px-5 py-3 text-sm">
                <p className="text-ink-900 [overflow-wrap:anywhere]">{t.title}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-500">
                  <span>
                    {ddmm(t.date)} · {t.minutes} {tr("phút", "min")}
                  </span>
                  <span className={`pill ${STATUS_CLS[t.statusLabel] ?? "bg-slate-100 text-ink-700"}`}>{statusText(t.statusLabel, tr)}</span>
                  {t.makeup && <span className="pill bg-indigo-50 text-indigo-700">{tr("Làm bù", "Makeup")}</span>}
                </p>
                {(t.missReason || t.missNote) && (
                  <p className="mt-1 text-ink-500 [overflow-wrap:anywhere]">
                    {tr("Lý do bỏ lỡ: ", "Reason missed: ")}
                    {[t.missReason, t.missNote && `“${t.missNote}”`].filter(Boolean).join(" ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-muted text-ink-500">
                <tr>
                  {[tr("Ngày", "Date"), tr("Nhiệm vụ", "Task"), tr("Phút", "Minutes"), tr("Trạng thái", "Status"), tr("Lý do bỏ lỡ", "Reason missed")].map((h) => (
                    <th key={h} scope="col" className="px-5 py-2.5 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((t) => (
                  <tr key={t.id} className="border-t border-line">
                    <td className="whitespace-nowrap px-5 py-2.5 text-ink-700">{ddmm(t.date)}</td>
                    <td className="px-5 py-2.5 text-ink-900">
                      {t.title}
                      {t.makeup && <span className="pill ml-2 bg-indigo-50 text-indigo-700">{tr("Làm bù", "Makeup")}</span>}
                    </td>
                    <td className="px-5 py-2.5 text-ink-700">{t.minutes}</td>
                    <td className="px-5 py-2.5">
                      <span className={`pill ${STATUS_CLS[t.statusLabel] ?? "bg-slate-100 text-ink-700"}`}>{statusText(t.statusLabel, tr)}</span>
                    </td>
                    <td className="px-5 py-2.5 text-ink-700">
                      {t.missReason ?? "—"}
                      {t.missNote && <span className="block text-xs text-ink-500">“{t.missNote}”</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <section id="tro-chuyen" aria-labelledby="chat-heading" className="card scroll-mt-24 p-5">
        <h2 id="chat-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <MessagesSquare className="h-5 w-5 text-indigo-600" aria-hidden />
          {tr("Trò chuyện với", "Chat with")} {personName(data.student.name, lang)}
        </h2>
        <p className="mb-3 mt-1 text-xs text-ink-500">{tr("Chỉ bạn và học viên thấy cuộc trò chuyện này. Nếu học viên ngừng chia sẻ, bạn sẽ không còn xem được.", "Only you and the student see this chat. If the student stops sharing, you lose access.")}</p>
        <MentorChat linkId={data.linkId} otherName={personName(data.student.name, lang)} onGone={load} />
      </section>

      <InsightsPanel data={data.insights} who="mentor" />

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="logs-heading" className="card p-5">
          <h2 id="logs-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <NotebookPen className="h-5 w-5 text-indigo-600" aria-hidden />
            {tr("Nhật ký gần đây", "Recent logs")}
          </h2>
          {data.logs.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">{tr("Chưa có nhật ký.", "No logs yet.")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {data.logs.map((l, i) => (
                <li key={i} className="py-2">
                  <span className="font-semibold text-ink-900">{ddmm(l.date)}</span> · {l.task} · {l.minutes} {tr("phút", "min")} · {statusText(l.status, tr)}
                  {l.note && <span className="block text-xs text-ink-500">“{l.note}”</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="nudges-heading" className="card p-5">
          <h2 id="nudges-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <BellRing className="h-5 w-5 text-indigo-600" aria-hidden />
            {tr("Lời nhắc bạn đã gửi", "Nudges you sent")}
          </h2>
          {data.nudges.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">{tr("Chưa gửi lời nhắc nào.", "No nudges sent.")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {data.nudges.map((n, i) => (
                <li key={i} className="py-2">
                  <span className="text-ink-900">{n.body}</span>
                  <span className="block text-xs text-ink-500">
                    {new Date(n.createdAt).toLocaleString(tr("vi-VN", "en-US"))} · {n.read ? tr("đã đọc", "read") : tr("chưa đọc", "unread")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Modal
        open={nudgeOpen}
        onClose={() => setNudgeOpen(false)}
        title={tr(`Gửi lời nhắc tới ${personName(data.student.name, lang)}`, `Send a nudge to ${personName(data.student.name, lang)}`)}
        description={tr("Lời nhắc hiện trong thông báo của học viên, và gửi email nếu học viên bật email nhắc nhở. Tối đa 3 lần mỗi 24 giờ.", "The nudge appears in the student's notifications, and by email if they turned reminders on. At most 3 per 24 hours.")}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setNudgeOpen(false)}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={send} disabled={sending || !message.trim()}>
              {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {tr("Gửi", "Send")}
            </button>
          </>
        }
      >
        <label htmlFor="nudge-text" className="sr-only">
          {tr("Nội dung lời nhắc", "Nudge message")}
        </label>
        <textarea
          id="nudge-text"
          rows={5}
          maxLength={500}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="focus-ring w-full rounded-lg border border-line-strong p-3 text-sm"
        />
        <p className="mt-1 text-right text-xs text-ink-400">{message.length}/500</p>
      </Modal>
    </div>
  );
}
