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

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const STATUS_CLS: Record<string, string> = {
  Xong: "bg-emerald-50 text-emerald-700",
  "Quá hạn": "bg-rose-50 text-rose-700",
  "Bỏ lỡ": "bg-amber-50 text-amber-800",
  "Đang làm": "bg-indigo-50 text-indigo-700",
  "Chưa làm": "bg-slate-100 text-ink-700",
};

export function MentorStudent({ id }: { id: string }) {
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
  if (error) return <EmptyState icon={<Target className="h-8 w-8" />} title="Không xem được học viên này" text={error} href="/mentor" action="Về danh sách học viên" />;
  if (!data) return <p className="text-sm text-ink-500">Đang tải…</p>;

  const overdue = data.tasks.filter((t) => t.statusLabel === "Quá hạn");
  async function send() {
    if (!message.trim() || sending) return;
    setSending(true);
    const r = await apiOrError(`/mentor/students/${encodeURIComponent(id)}/nudge`, { method: "POST", body: { message: message.trim() } });
    setSending(false);
    if (r.error) return toast.show(r.error);
    setNudgeOpen(false);
    setMessage("");
    toast.show(`Đã gửi lời nhắc tới ${data!.student.name}.`);
    void load();
  }
  function openNudge() {
    // Pre-fill from the data so the mentor only needs to adjust.
    const parts: string[] = [];
    if (overdue.length) parts.push(`Tuần này em còn ${overdue.length} việc quá hạn (${overdue.slice(0, 2).map((t) => t.title).join(", ")}).`);
    if (data!.insights.weaknesses.length) parts.push(`Em nên ôn thêm: ${data!.insights.weaknesses.map((w) => w.title).join(", ")}.`);
    setMessage(parts.length ? `${parts.join(" ")} Nếu đang bận, em đánh dấu lý do để xếp lịch làm bù nhé.` : "");
    setNudgeOpen(true);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/mentor" className="focus-ring inline-flex items-center gap-1 rounded text-sm font-semibold text-indigo-600 hover:underline">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Danh sách học viên
          </Link>
          <h2 className="mt-2 text-xl font-semibold text-ink-900">
            {data.student.name} {data.student.className && <span className="font-normal text-ink-500">· {data.student.className}</span>}
          </h2>
          <p className="text-sm text-ink-500">{data.student.email}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.courses.length > 1 && (
            <select
              aria-label="Chọn môn"
              value={data.course}
              onChange={(e) => setCourse(e.target.value)}
              className="focus-ring rounded-lg border border-line-strong bg-white px-3 py-2 text-sm font-semibold"
            >
              {data.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn-primary" onClick={openNudge}>
            <BellRing className="h-4 w-4" aria-hidden />
            Gửi lời nhắc
          </button>
        </div>
      </div>

      {data.goals.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {data.goals.map((g) => (
            <span key={g.output} className="pill inline-flex items-center gap-1 bg-indigo-50 text-indigo-700">
              <Target className="h-3.5 w-3.5" aria-hidden />
              {g.output} · hạn {ddmm(g.deadline)}
            </span>
          ))}
        </div>
      )}

      <section aria-labelledby="week-heading" className="card overflow-hidden">
        <h3 id="week-heading" className="flex items-center gap-2 px-5 pt-5 text-base font-semibold text-ink-900">
          <CalendarDays className="h-5 w-5 text-indigo-600" aria-hidden />
          Nhiệm vụ tuần {data.week.label}
        </h3>
        {data.tasks.length === 0 ? (
          <p className="px-5 pb-5 pt-2 text-sm text-ink-500">Tuần này học viên chưa có kế hoạch đang áp dụng.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-muted text-ink-500">
                <tr>
                  {["Ngày", "Nhiệm vụ", "Phút", "Trạng thái", "Lý do bỏ lỡ"].map((h) => (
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
                      {t.makeup && <span className="pill ml-2 bg-indigo-50 text-indigo-700">Làm bù</span>}
                    </td>
                    <td className="px-5 py-2.5 text-ink-700">{t.minutes}</td>
                    <td className="px-5 py-2.5">
                      <span className={`pill ${STATUS_CLS[t.statusLabel] ?? "bg-slate-100 text-ink-700"}`}>{t.statusLabel}</span>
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
        )}
      </section>

      <section id="tro-chuyen" aria-labelledby="chat-heading" className="card scroll-mt-24 p-5">
        <h3 id="chat-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
          <MessagesSquare className="h-5 w-5 text-indigo-600" aria-hidden />
          Trò chuyện với {data.student.name}
        </h3>
        <p className="mb-3 mt-1 text-xs text-ink-500">Chỉ bạn và học viên thấy cuộc trò chuyện này. Nếu học viên ngừng chia sẻ, bạn sẽ không còn xem được.</p>
        <MentorChat linkId={data.linkId} otherName={data.student.name} />
      </section>

      <InsightsPanel data={data.insights} who="mentor" />

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="logs-heading" className="card p-5">
          <h3 id="logs-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <NotebookPen className="h-5 w-5 text-indigo-600" aria-hidden />
            Nhật ký gần đây
          </h3>
          {data.logs.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">Chưa có nhật ký.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {data.logs.map((l, i) => (
                <li key={i} className="py-2">
                  <span className="font-semibold text-ink-900">{ddmm(l.date)}</span> · {l.task} · {l.minutes} phút · {l.status}
                  {l.note && <span className="block text-xs text-ink-500">“{l.note}”</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="nudges-heading" className="card p-5">
          <h3 id="nudges-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <BellRing className="h-5 w-5 text-indigo-600" aria-hidden />
            Lời nhắc bạn đã gửi
          </h3>
          {data.nudges.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">Chưa gửi lời nhắc nào.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {data.nudges.map((n, i) => (
                <li key={i} className="py-2">
                  <span className="text-ink-900">{n.body}</span>
                  <span className="block text-xs text-ink-500">
                    {new Date(n.createdAt).toLocaleString("vi-VN")} · {n.read ? "đã đọc" : "chưa đọc"}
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
        title={`Gửi lời nhắc tới ${data.student.name}`}
        description="Lời nhắc hiện trong thông báo của học viên, và gửi email nếu học viên bật email nhắc nhở. Tối đa 3 lần mỗi 24 giờ."
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setNudgeOpen(false)}>
              Huỷ
            </button>
            <button type="button" className="btn-primary" onClick={send} disabled={sending || !message.trim()}>
              {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Gửi
            </button>
          </>
        }
      >
        <label htmlFor="nudge-text" className="sr-only">
          Nội dung lời nhắc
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
