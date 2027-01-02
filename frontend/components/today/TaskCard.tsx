"use client";

import { Check, CheckCircle2, FileText, Flag, NotebookPen, Target } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { MakeupDialog } from "./MakeupDialog";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { onCourseChange, readStoredCourse, storeCourse } from "@/lib/courses";
import { dayText, type Pair } from "@/lib/i18n";
import { logStatuses, todayTask as mockTask, todayTaskId, weekProgress, type LogStatus } from "@/lib/mock";
import { useChosenInSight } from "@/lib/hooks";
import { useLang } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

const STATUS_TEXT: Record<LogStatus, Pair> = { Xong: ["Xong", "Done"], "Đang làm": ["Đang làm", "In progress"], "Bỏ qua": ["Bỏ qua", "Skipped"] };

/** `earlierIds`: the same task in earlier versions of the plan, newest first. */
export type Task = typeof mockTask & { id: string; earlierIds?: string[] };
/** A task of the open week, in date order. */
export type WeekTask = { id: string; title: string; minutes: number; day: string; date: string; current: boolean; dueToday: boolean; state: "done" | "skipped" | "overdue" | "today" | "next"; /** Reported as missed, without a make-up day yet. */ canMakeup?: boolean };
export type TodayCourse = { courseId: string; courseName: string; tasksToday: number; openToday: number };
type TodayResponse = {
  hasPlan: boolean;
  courses?: TodayCourse[];
  dateLabel: string;
  courseId?: string;
  courseName?: string;
  weekLabel: string;
  task: Task | null;
  week?: WeekTask[];
};

/**
 * Reads today's tasks from PostgreSQL. status: loading → live (real data, `hasTask` tells whether today has a task) |
 * offline (today could not be loaded; the page shows a retry screen, never the sample task).
 */
export function useToday() {
  const [task, setTask] = useState<Task>({ ...mockTask, id: todayTaskId });
  const [week, setWeek] = useState<WeekTask[]>([]);
  const [weekLabel, setWeekLabel] = useState(weekProgress);
  const [status, setStatus] = useState<"loading" | "live" | "offline">("loading");
  const [info, setInfo] = useState<{ hasPlan: boolean; hasTask: boolean; dateLabel: string | null; courseId: string | null; courseName: string | null }>({
    hasPlan: false,
    hasTask: false,
    dateLabel: null,
    courseId: null,
    courseName: null,
  });

  const [courses, setCourses] = useState<TodayCourse[]>([]);

  // The open task (`/?task=12`, kept in the address): a day can have several, and logging one must not swap it for the
  // next while its questions are still open. The backend ignores it when it is not one of today's tasks.
  const open = useRef<string | null>(null);
  const request = useRef(0);
  const adopting = useRef(false);

  // The course comes from the header select / the chips below; the backend falls back to a course that has a task today.
  const load = useCallback(async (switching = false) => {
    const mine = ++request.current;
    const query = new URLSearchParams();
    const stored = readStoredCourse();
    if (stored) query.set("course", stored);
    if (open.current) query.set("task", open.current);
    const d = await api<TodayResponse>(`/today?${query}`);
    if (mine !== request.current) return; // another task or course was picked meanwhile
    // A failed refresh of the open course keeps the session on screen (answers may not be saved yet).
    if (!d) return setStatus((s) => (s === "live" && !switching ? s : "offline"));
    if (d.task) setTask(d.task);
    open.current = d.task?.id ?? null;
    window.history.replaceState(null, "", d.task ? `/?task=${d.task.id}` : "/");
    setWeek(d.week ?? []);
    setWeekLabel(d.weekLabel);
    setCourses(d.courses ?? []);
    setInfo({ hasPlan: d.hasPlan, hasTask: d.task !== null, dateLabel: d.dateLabel, courseId: d.courseId ?? null, courseName: d.courseName ?? null });
    setStatus("live");
    // Nothing chosen yet: the course the server opened becomes the choice, so the header and the assistant name the same one.
    if (!stored && d.courseId) {
      adopting.current = true;
      storeCourse(d.courseId);
      adopting.current = false;
    }
  }, []);

  useEffect(() => {
    open.current = new URLSearchParams(window.location.search).get("task");
    void load();
    return () => void request.current++; // left the page: the answer must not change another page's address
  }, [load]);
  useEffect(
    () =>
      onCourseChange(() => {
        if (adopting.current) return;
        open.current = null; // another course was picked: show its session
        void load(true);
      }),
    [load],
  );

  const reload = useCallback(() => load(), [load]);
  const openTask = useCallback(
    (id: string) => {
      open.current = id;
      void load();
    },
    [load],
  );
  return { task, setTask, week, weekLabel, live: status === "live" && info.hasTask, status, courses, ...info, reload, openTask };
}

/** Every course that has a plan this week, with how many tasks are still open today. Shown only when there are two or more. */
export function TodayCourses({ courses, courseId }: { courses: TodayCourse[]; courseId: string | null }) {
  const { lang, tr } = useLang();
  const row = useChosenInSight(courseId);
  if (courses.length < 2) return null;
  return (
    <div ref={row} className="scrollbar-thin flex gap-2 overflow-x-auto p-0.5" role="group" aria-label={tr("Môn học hôm nay", "Today's courses")}>
      {courses.map((c) => (
        <button
          key={c.courseId}
          type="button"
          aria-pressed={c.courseId === courseId}
          onClick={() => storeCourse(c.courseId)}
          className={`focus-ring shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
            c.courseId === courseId ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"
          }`}
        >
          {serverText(c.courseName, lang)}
          <span className={`ml-2 text-xs font-normal ${c.openToday > 0 ? "text-amber-700" : "text-ink-500"}`}>
            {c.tasksToday === 0 ? tr("không có việc", "nothing today") : c.openToday > 0 ? tr(`${c.openToday} việc hôm nay`, `${c.openToday} to do today`) : tr("đã xong", "done")}
          </span>
        </button>
      ))}
    </div>
  );
}

/** The "Study Corner" for a real task: what to do, what counts as done, and which document to read (the slide viewer is sample-only). */
export function TaskBrief({ task }: { task: Task }) {
  const { tr } = useLang();
  return (
    <section aria-labelledby="brief-heading" className="card space-y-4 p-5 sm:p-6">
      <h3 id="brief-heading" className="text-base font-semibold text-ink-900">
        {tr("Việc cần làm", "To do")}
      </h3>
      <dl className="space-y-3.5 text-sm">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600" aria-hidden>
            <Target className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <dt className="text-ink-500">{tr("Đầu ra", "Output")}</dt>
            <dd className="font-semibold text-ink-900">{task.output}</dd>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600" aria-hidden>
            <Flag className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <dt className="text-ink-500">{tr("Tiêu chí hoàn thành", "Done when")}</dt>
            <dd className="font-semibold text-ink-900">{task.criteria}</dd>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600" aria-hidden>
            <FileText className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <dt className="text-ink-500">{tr("Tài liệu", "Material")}</dt>
            <dd className="break-words font-semibold text-indigo-600 [overflow-wrap:anywhere]">{task.material || tr("Không chỉ định", "Not specified")}</dd>
          </div>
        </div>
      </dl>
      <p className="border-t border-line pt-3 text-sm text-ink-700">
        {tr("Đọc phần liên quan trong tài liệu, rồi bấm “Hỏi AI” để hỏi. Trợ lý trả lời từ tài liệu của môn này và trích dẫn nguồn.", "Read the relevant part of the material, then use “Ask AI” for questions. The assistant answers from this course's materials and cites them.")}
      </p>
    </section>
  );
}

export type StepTile = { key: string; label: string; done: boolean; active: boolean; locked: boolean };

/**
 * Top of the session: which task, and the steps as one progress line whose parts are buttons.
 * Once the task is logged as done the steps fold away when nothing is left to answer.
 */
export function TaskHeader({
  task,
  dateLabel,
  courseName,
  steps,
  onPick,
  quizPending,
  score,
  goal,
  goalMet,
  review,
  onReview,
  next,
  onNext,
}: {
  task: Task;
  dateLabel: string;
  courseName?: string | null;
  steps: StepTile[];
  onPick: (key: string) => void;
  /** The end-of-session questions are still unanswered. */
  quizPending: boolean;
  /** "7/10" once the questions are answered. */
  score: string | null;
  /** The score the task asks for, and whether it was reached (null while unknown). */
  goal?: { need: number; total: number } | null;
  goalMet: boolean | null;
  /** A finished task's steps were opened again with tr("Xem lại", "Review"). */
  review: boolean;
  onReview: (open: boolean) => void;
  /** Another task still open today, offered once this one is finished. */
  next?: WeekTask;
  onNext: (id: string) => void;
}) {
  const { tr, lang } = useLang();
  const finished = task.status === "Xong";
  const folded = finished && !quizPending && !review;
  const at = Math.max(0, steps.findIndex((s) => s.active));
  return (
    <header>
      <p className="text-sm text-ink-500 sm:text-[15px]">
        {[dayText(dateLabel, lang).replace(/\/\d{4}$/, ""), courseName, `${task.minutes} ${tr("phút", "min")}`, goal && !finished ? tr(`mục tiêu đúng ${goal.need}/${goal.total} câu`, `goal ${goal.need}/${goal.total} correct`) : null, task.status === "Bỏ qua" ? tr("Bỏ qua", "Skipped") : null].filter(Boolean).join(" · ")}
      </p>
      <h1 className="page-title mt-0.5 [overflow-wrap:anywhere]">{task.title}</h1>
      {finished && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-emerald-50 px-4 py-3 text-sm">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden />
          <p className="min-w-0 flex-1 basis-48 text-ink-700">
            <span className="font-semibold text-emerald-800">{tr("Đã hoàn thành nhiệm vụ hôm nay", "Today's task is done")}</span>
            {score ? tr(` · bài luyện ${score}`, ` · quiz ${score}`) : ""}
            {goalMet === null ? "" : goalMet ? tr(" · đạt mục tiêu", " · goal met") : tr(" · chưa đạt mục tiêu", " · goal not met")}
            {quizPending ? tr(" · còn bài luyện", " · quiz left") : ""}
          </p>
          {!quizPending && (
            <button type="button" className="btn-ghost px-3 py-1.5" aria-expanded={review} onClick={() => onReview(!review)}>
              {review ? tr("Thu gọn", "Collapse") : tr("Xem lại", "Review")}
            </button>
          )}
          {next && !quizPending && (
            <button type="button" className="btn-secondary max-w-full px-3 py-1.5 text-left [overflow-wrap:anywhere]" onClick={() => onNext(next.id)}>
              {tr("Việc tiếp theo hôm nay:", "Next today:")} {next.title}
            </button>
          )}
        </div>
      )}
      <nav aria-label={tr("Các bước của buổi học", "Session steps")} hidden={folded} className="mt-5">
        <ol className="flex gap-1.5 sm:gap-2">
          {steps.map((s) => (
            <li key={s.key} className="min-w-0 flex-1">
              <button type="button" onClick={() => onPick(s.key)} aria-current={s.active ? "step" : undefined} className="focus-ring group block w-full rounded py-2 text-left">
                <span className={`block h-1 rounded-full ${s.done || s.active ? "bg-indigo-600" : "bg-line group-hover:bg-line-strong"}`} aria-hidden />
                <span className={`mt-2 hidden items-start gap-1 text-[13px] leading-snug sm:flex ${s.active ? "font-semibold text-indigo-600" : "text-ink-500 group-hover:text-ink-900"}`}>
                  {s.done && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />}
                  <span className="min-w-0">{s.label}</span>
                </span>
                <span className="sr-only">
                  <span className="sm:hidden">{s.label}</span>
                  {s.done ? tr(" (đã xong)", " (done)") : s.locked ? tr(" (chờ làm lại)", " (waiting for redo)") : ""}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="text-sm font-semibold text-indigo-600 sm:hidden" aria-hidden>
          {tr("Bước", "Step")} {at + 1}/{steps.length} · {steps[at]?.label}
        </p>
      </nav>
    </header>
  );
}

function LogFields({
  idPrefix,
  status,
  setStatus,
  minutes,
  setMinutes,
  note,
  setNote,
  submitted,
  setSubmitted,
}: {
  idPrefix: string;
  status: LogStatus;
  setStatus: (s: LogStatus) => void;
  minutes: string;
  setMinutes: (m: string) => void;
  note: string;
  setNote: (n: string) => void;
  submitted?: boolean;
  setSubmitted?: (v: boolean) => void;
}) {
  const { tr } = useLang();
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-sm font-semibold text-ink-700">{tr("Trạng thái", "Status")}</legend>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:max-w-md">
          {logStatuses.map((s) => (
            <label
              key={s}
              className={`flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2.5 text-sm font-semibold transition-colors focus-within:ring-2 focus-within:ring-indigo-600 ${
                status === s ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line-strong text-ink-700 hover:border-ink-500"
              }`}
            >
              <input type="radio" name={`${idPrefix}-status`} value={s} checked={status === s} onChange={() => setStatus(s)} className="sr-only" />
              {tr(...STATUS_TEXT[s])}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="sm:max-w-xs">
        <label htmlFor={`${idPrefix}-minutes`} className="text-sm font-semibold text-ink-700">
          {tr("Số phút thực tế", "Minutes actually spent")}
        </label>
        <div className="relative mt-1.5">
          <input
            id={`${idPrefix}-minutes`}
            type="number"
            inputMode="numeric"
            min={0}
            max={600}
            required={status !== "Bỏ qua"}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            className="field pr-14"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-400">{tr("phút", "min")}</span>
        </div>
      </div>
      {setSubmitted && (
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={submitted} onChange={(e) => setSubmitted(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
          {tr("Đã nộp đầu ra của nhiệm vụ", "Task output submitted")}
        </label>
      )}
      <div>
        <label htmlFor={`${idPrefix}-note`} className="text-sm font-semibold text-ink-700">
          {tr("Ghi chú", "Note")}
        </label>
        <textarea
          id={`${idPrefix}-note`}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={tr("Hôm nay bạn học được gì, còn điều gì chưa rõ?", "What did you learn today, and what is still unclear?")}
          className="field mt-1.5 resize-none"
        />
      </div>
    </div>
  );
}

/** Log-writing step in the study session (LOG-01). */
export function LogStep({ task, live, onSaved }: { task: Task; live: boolean; onSaved: (status: LogStatus) => void }) {
  const { tr } = useLang();
  const toast = useToast();
  const [status, setStatus] = useState<LogStatus>("Xong");
  const [minutes, setMinutes] = useState(String(task.minutes));
  const [note, setNote] = useState("");
  const [submitted, setSubmitted] = useState(true);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (live) {
      setSaving(true);
      const { error } = await apiOrError("/logs", { method: "POST", body: { taskId: task.id, status, minutes: minutes === "" ? null : Number(minutes), note, submitted } });
      setSaving(false);
      if (error) return toast.fail(error);
    }
    toast.show(tr("Đã ghi nhật ký", "Log saved"));
    onSaved(status);
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <LogFields idPrefix="log" status={status} setStatus={setStatus} minutes={minutes} setMinutes={setMinutes} note={note} setNote={setNote} submitted={submitted} setSubmitted={setSubmitted} />
      <button type="submit" className="btn-primary" disabled={saving}>
        <NotebookPen className="h-4 w-4" aria-hidden />
        {saving ? tr("Đang lưu…", "Saving…") : tr("Lưu nhật ký", "Save log")}
      </button>
    </form>
  );
}

/** The week at a glance beside the session, with late logging and make-up days for overdue tasks. */
export function WeekPanel({ week, hasFree, reload, onOpen }: { week: WeekTask[]; hasFree: boolean; reload: () => Promise<void>; onOpen: (id: string) => void }) {
  const { tr, lang } = useLang();
  const toast = useToast();
  const [target, setTarget] = useState<WeekTask | null>(null);
  const [status, setStatus] = useState<LogStatus>("Xong");
  const [minutes, setMinutes] = useState("30");
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState<WeekTask | null>(null);
  const [saving, setSaving] = useState(false);
  const link = "focus-ring inline-flex min-h-[28px] items-center rounded text-sm font-semibold text-indigo-600 hover:underline";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!target || saving) return;
    setSaving(true);
    const { error } = await apiOrError("/logs", { method: "POST", body: { taskId: target.id, status, minutes: minutes === "" ? null : Number(minutes), note } });
    setSaving(false);
    if (error) return toast.fail(error);
    await reload();
    toast.show(tr(`Đã ghi nhật ký muộn cho "${target.title}"`, `Late log saved for "${target.title}"`));
    setTarget(null);
  }

  return (
    <section data-week aria-labelledby="week-heading" className="card p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="week-heading" className="text-base font-semibold text-ink-900">
          {tr("Tuần này", "This week")}
        </h2>
        {week.length > 0 && (
          <p className="text-sm text-ink-500">
            {week.filter((t) => t.state === "done").length}/{week.length} {tr("xong", "done")}
          </p>
        )}
      </div>
      {week.length === 0 && <p className="mt-2 text-sm text-ink-500">{tr("Chưa có nhiệm vụ nào.", "No tasks yet.")}</p>}
      <ul className="-mx-3 mt-2">
        {week.map((t) => (
          <li key={t.id} aria-current={t.current ? "true" : undefined} className={`flex items-start gap-3 rounded-lg px-3 py-2.5 ${t.current ? "bg-indigo-50" : ""}`}>
            <span className={`w-7 shrink-0 pt-0.5 text-[13px] font-semibold ${t.current ? "text-indigo-600" : "text-ink-500"}`} title={t.date}>
              {dayText(t.day, lang)}
            </span>
            <span className="min-w-0 flex-1 text-sm">
              {t.dueToday && !t.current ? (
                <button
                  type="button"
                  className={`focus-ring block w-full rounded text-left font-semibold [overflow-wrap:anywhere] hover:text-indigo-600 hover:underline ${t.state === "today" ? "text-ink-900" : "text-ink-500"}`}
                  aria-label={tr(`Mở buổi học: ${t.title}`, `Open session: ${t.title}`)}
                  onClick={() => {
                    onOpen(t.id);
                    window.scrollTo({ top: 0 });
                  }}
                >
                  {t.title}
                </button>
              ) : (
                <span className={`block font-semibold [overflow-wrap:anywhere] ${t.state === "done" || t.state === "skipped" ? "text-ink-500" : "text-ink-900"}`}>{t.title}</span>
              )}
              {t.state === "overdue" ? (
                <span className="mt-0.5 flex flex-wrap items-center gap-x-3">
                  <span className="text-[13px] font-semibold text-rose-700">{tr("Quá hạn", "Overdue")}</span>
                  <button
                    type="button"
                    className="focus-ring rounded text-[13px] text-ink-500 hover:text-indigo-600 hover:underline"
                    aria-label={tr(`Ghi nhật ký muộn: ${t.title}`, `Log late: ${t.title}`)}
                    onClick={() => {
                      setTarget(t);
                      setMinutes(String(t.minutes));
                      setStatus("Xong");
                      setNote("");
                    }}
                  >
                    {tr("Ghi nhật ký muộn", "Log late")}
                  </button>
                </span>
              ) : (
                <span className="mt-0.5 block text-[13px] text-ink-500">
                  {t.state === "skipped" ? tr("Bỏ qua · ", "Skipped · ") : t.state === "today" ? tr("Hôm nay · ", "Today · ") : ""}
                  {t.minutes} {tr("phút", "min")}
                </span>
              )}
            </span>
            {t.state === "done" && <Check className="mt-1 h-[18px] w-[18px] shrink-0 text-emerald-600" aria-label={tr("Đã xong", "Done")} />}
            {(t.state === "overdue" || t.canMakeup) && (
              <button type="button" className={`${link} shrink-0`} aria-label={tr(`Xếp lại: ${t.title}`, `Reschedule: ${t.title}`)} onClick={() => setMissing(t)}>
                {tr("Xếp lại", "Reschedule")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line pt-3">
        <Link href="/ke-hoach" className={link}>
          {tr("Xem kế hoạch", "View plan")}
        </Link>
        <Link href="/gio-ranh" className={link}>
          {hasFree ? tr("Đổi giờ rảnh", "Edit free hours") : tr("Chọn giờ rảnh", "Set free hours")}
        </Link>
      </div>

      <MakeupDialog task={missing} onClose={() => setMissing(null)} onDone={() => void reload()} />

      <Modal
        open={target !== null}
        onClose={() => setTarget(null)}
        title={tr("Ghi nhật ký muộn", "Log late")}
        description={target ? tr(`Nhiệm vụ: ${target.title}`, `Task: ${target.title}`) : undefined}
        icon={<NotebookPen className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setTarget(null)}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="submit" form="late-log-form" className="btn-primary" disabled={saving}>
              {saving ? tr("Đang lưu…", "Saving…") : tr("Lưu", "Save")}
            </button>
          </>
        }
      >
        <form id="late-log-form" onSubmit={save}>
          <LogFields idPrefix="late" status={status} setStatus={setStatus} minutes={minutes} setMinutes={setMinutes} note={note} setNote={setNote} />
        </form>
      </Modal>
    </section>
  );
}
