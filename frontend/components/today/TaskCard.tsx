"use client";

import { AlarmClock, CheckCircle2, Circle, FileText, Flag, Lock, NotebookPen, Target } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { MakeupDialog } from "./MakeupDialog";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { onCourseChange, readStoredCourse, storeCourse } from "@/lib/courses";
import type { Pair } from "@/lib/i18n";
import { logStatuses, otherTasksToday, todayTask as mockTask, todayTaskId, weekProgress, type LogStatus, type OtherTask } from "@/lib/mock";
import { useLang } from "@/lib/i18n";

const STATUS_TEXT: Record<LogStatus, Pair> = { Xong: ["Xong", "Done"], "Đang làm": ["Đang làm", "In progress"], "Bỏ qua": ["Bỏ qua", "Skipped"] };

export type Task = typeof mockTask & { id: string };
type Other = OtherTask & { id: string };
export type TodayCourse = { courseId: string; courseName: string; tasksToday: number; openToday: number };
type TodayResponse = {
  hasPlan: boolean;
  courses?: TodayCourse[];
  dateLabel: string;
  courseId?: string;
  courseName?: string;
  weekLabel: string;
  task: Task | null;
  others: (Omit<Other, "status"> & { status: string })[];
};

/**
 * Reads today's tasks from PostgreSQL. status: loading → live (real data, `hasTask` tells whether today has a task) |
 * offline (today could not be loaded; the page shows a retry screen, never the sample task).
 */
export function useToday() {
  const { tr } = useLang();
  const [task, setTask] = useState<Task>({ ...mockTask, id: todayTaskId });
  const [others, setOthers] = useState<Other[]>(otherTasksToday.map((t, i) => ({ ...t, id: `mock-${i}` })));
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

  // The course comes from the header select / the chips below; the backend falls back to a course that has a task today.
  const load = useCallback(async (switching = false) => {
    const stored = readStoredCourse();
    const d = await api<TodayResponse>(stored ? `/today?course=${encodeURIComponent(stored)}` : "/today");
    // A failed refresh of the open course keeps the session on screen (answers may not be saved yet).
    if (!d) return setStatus((s) => (s === "live" && !switching ? s : "offline"));
    if (d.task) setTask(d.task);
    setOthers(d.others.filter((o) => o.status === tr("Đã xong", "Done") || o.status === "Quá hạn") as Other[]);
    setWeekLabel(d.weekLabel);
    setCourses(d.courses ?? []);
    setInfo({ hasPlan: d.hasPlan, hasTask: d.task !== null, dateLabel: d.dateLabel, courseId: d.courseId ?? null, courseName: d.courseName ?? null });
    setStatus("live");
  }, []);

  useEffect(() => {
    void load();
    return onCourseChange(() => void load(true)); // another course was picked: show its session
  }, [load]);

  const reload = useCallback(() => load(), [load]);
  return { task, setTask, others, weekLabel, live: status === "live" && info.hasTask, status, courses, ...info, reload };
}

/** Every course that has a plan this week, with how many tasks are still open today. Shown only when there are two or more. */
export function TodayCourses({ courses, courseId }: { courses: TodayCourse[]; courseId: string | null }) {
  const { tr } = useLang();
  if (courses.length < 2) return null;
  return (
    <div className="scrollbar-thin flex gap-2 overflow-x-auto p-0.5" role="group" aria-label={tr("Môn học hôm nay", "Today's courses")}>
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
          {c.courseName}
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
        {tr("Đọc phần liên quan trong tài liệu, rồi bấm “Hỏi AI” ở góc dưới bên phải để hỏi. Trợ lý chỉ trả lời từ tài liệu của môn này và trích dẫn nguồn.", "Read the relevant part of the material, then use “Ask AI” at the bottom right for questions. The assistant answers only from this course's materials and cites them.")}
      </p>
    </section>
  );
}

export type StepTile = { key: string; label: string; done: boolean; active: boolean; locked: boolean };

/** One segment per item, filled from the left. */
export function ProgressBar({ done, total, label, color = "bg-indigo-600", className = "" }: { done: number; total: number; label: string; color?: string; className?: string }) {
  return (
    <div className={`flex gap-1 ${className}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-1.5 min-w-0 flex-1 rounded-full ${i < done ? color : "bg-line"}`} />
      ))}
    </div>
  );
}

/**
 * Today's task as the one highlighted block of the page; the steps of the session are its buttons.
 * Once the task is logged as done the block turns green, and it folds its steps away when nothing is left to answer.
 */
export function TaskBanner({
  task,
  courseName,
  steps,
  onPick,
  onStart,
  quizPending,
  score,
  goal,
  goalMet,
  review,
  onReview,
}: {
  task: Task;
  courseName?: string | null;
  steps: StepTile[];
  onPick: (key: string) => void;
  /** The main button: open this step and bring it into view. */
  onStart: (key: string) => void;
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
}) {
  const { tr } = useLang();
  const finished = task.status === "Xong";
  const folded = finished && !quizPending && !review;
  const next = steps.find((s) => !s.done && !s.locked);
  return (
    <section aria-labelledby="task-heading" className={`rounded-lg border p-4 ${finished ? "border-emerald-200 bg-emerald-50" : "border-indigo-200 bg-indigo-50"}`}>
      {finished ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" aria-hidden />
          <div className="min-w-0 flex-1 basis-52">
            <h2 id="task-heading" className="text-lg font-semibold leading-snug text-emerald-800">
              {tr("Đã hoàn thành nhiệm vụ hôm nay", "Today's task is done")}
            </h2>
            <p className="text-sm text-ink-500 [overflow-wrap:anywhere]">
              {task.title} · {task.minutes} {tr("phút", "min")}{score ? tr(` · bài luyện ${score}`, ` · quiz ${score}`) : ""}
              {goalMet === null ? "" : goalMet ? tr(" · đạt mục tiêu", " · goal met") : tr(" · chưa đạt mục tiêu", " · goal not met")}
              {quizPending ? tr(" · còn bài luyện", " · quiz left") : ""}
            </p>
          </div>
          {!quizPending && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" aria-expanded={review} onClick={() => onReview(!review)}>
              {review ? tr("Thu gọn", "Collapse") : tr("Xem lại", "Review")}
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-60">
            <h2 id="task-heading" className="text-lg font-semibold leading-snug text-ink-900 [overflow-wrap:anywhere]">
              {task.title}
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-ink-500">
              <span>
                {courseName ? `${courseName} · ` : ""}
                {task.minutes} {tr("phút", "min")}{task.status === "Bỏ qua" ? tr(" · Bỏ qua", " · Skipped") : ""}
                {goal ? tr(` · Mục tiêu: đúng từ ${goal.need}/${goal.total}`, ` · Goal: at least ${goal.need}/${goal.total} correct`) : ""}
              </span>
              {task.material && (
                <span className="flex min-w-0 max-w-full items-center gap-1 text-indigo-600">
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{task.material}</span>
                </span>
              )}
            </p>
          </div>
          {next && (
            <button type="button" className="btn-primary shrink-0" onClick={() => onStart(next.key)}>
              {steps.some((s) => s.done) ? tr("Làm tiếp", "Continue") : tr("Bắt đầu", "Start")}
            </button>
          )}
        </div>
      )}
      <nav aria-label={tr("Các bước của buổi học", "Session steps")} hidden={folded}>
        <ol className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          {steps.map((s, i) => {
            const Icon = s.done ? CheckCircle2 : s.locked ? Lock : Circle;
            return (
              <li key={s.key} className="flex items-center gap-2">
                {i > 0 && <span className="hidden h-px w-5 bg-line-strong sm:block" aria-hidden />}
                <button
                  type="button"
                  onClick={() => onPick(s.key)}
                  aria-current={s.active ? "step" : undefined}
                  className={`focus-ring flex min-h-[36px] items-center gap-1.5 rounded px-1 text-sm hover:underline ${s.active ? "font-semibold text-indigo-700" : "text-ink-500"}`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${s.done ? "text-emerald-600" : s.active && !s.locked ? "fill-indigo-600 text-indigo-600" : ""}`}
                    aria-label={s.done ? tr("Đã xong", "Done") : s.locked ? tr("Chờ làm lại", "Waiting for redo") : undefined}
                    aria-hidden={s.done || s.locked ? undefined : true}
                  />
                  {s.label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </section>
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

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (live) {
      const { error } = await apiOrError("/logs", { method: "POST", body: { taskId: task.id, status, minutes: Number(minutes), note } });
      if (error) return toast.show(error);
    }
    toast.show(tr("Đã ghi nhật ký", "Log saved"));
    onSaved(status);
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <LogFields idPrefix="log" status={status} setStatus={setStatus} minutes={minutes} setMinutes={setMinutes} note={note} setNote={setNote} submitted={submitted} setSubmitted={setSubmitted} />
      <button type="submit" className="btn-primary">
        <NotebookPen className="h-4 w-4" aria-hidden />
        {tr("Lưu nhật ký", "Save log")}
      </button>
    </form>
  );
}

/** Other tasks of the week, with late logging for overdue tasks. */
export function OtherTasks({ others, live, reload }: { others: Other[]; live: boolean; reload: () => Promise<void> }) {
  const { tr } = useLang();
  const toast = useToast();
  const [target, setTarget] = useState<Other | null>(null);
  const [status, setStatus] = useState<LogStatus>("Xong");
  const [minutes, setMinutes] = useState("30");
  const [note, setNote] = useState("");
  const [lateLogged, setLateLogged] = useState<string[]>([]);
  const [missing, setMissing] = useState<Other | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    if (live) {
      const { error } = await apiOrError("/logs", { method: "POST", body: { taskId: target.id, status, minutes: Number(minutes), note } });
      if (error) return toast.show(error);
      await reload();
    } else if (status === "Xong") setLateLogged((l) => [...l, target.title]);
    toast.show(tr(`Đã ghi nhật ký muộn cho "${target.title}"`, `Late log saved for "${target.title}"`));
    setTarget(null);
  }

  return (
    <section aria-labelledby="others-heading">
      <h2 id="others-heading" className="text-sm font-semibold text-ink-900">
        {tr("Nhiệm vụ khác trong tuần", "Other tasks this week")}
      </h2>
      {others.length === 0 && <p className="mt-2 px-2 text-sm text-ink-500">{tr("Chưa có nhiệm vụ nào khác đã xong hoặc quá hạn.", "No other done or overdue tasks.")}</p>}
      <ul className="mt-2 space-y-1">
        {others.map((t) => {
          const overdue = t.status === "Quá hạn" && !lateLogged.includes(t.title);
          return (
            <li key={t.id} className="flex items-start gap-2.5 rounded-lg px-2 py-2 text-sm">
              {overdue ? <AlarmClock className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className={`block font-semibold ${overdue ? "text-ink-900" : "text-ink-500 line-through"}`}>{t.title}</span>
                <span className="text-xs text-ink-500">
                  {t.minutes} {tr("phút", "min")}{t.due ? ` · ${t.due}` : ""}
                  {overdue && <span className="ml-1 font-semibold text-rose-700">{tr("· Quá hạn", "· Overdue")}</span>}
                </span>
                {overdue && (
                  <button
                    type="button"
                    className="focus-ring mt-1 block rounded text-xs font-semibold text-indigo-600 hover:underline"
                    onClick={() => {
                      setTarget(t);
                      setMinutes(String(t.minutes));
                      setStatus("Xong");
                      setNote("");
                    }}
                  >
                    {tr("Ghi nhật ký muộn", "Log late")}
                  </button>
                )}
                {overdue && live && (
                  <button type="button" className="focus-ring mt-1 block rounded text-xs font-semibold text-ink-500 hover:text-indigo-600 hover:underline" onClick={() => setMissing(t)}>
                    {tr("Bỏ lỡ · xếp làm bù", "Missed · schedule make-up")}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 px-2 text-[11px] text-ink-400">{tr("Quá hạn tính tự động theo giờ Việt Nam.", "Overdue is computed automatically in Vietnam time.")}</p>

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
            <button type="submit" form="late-log-form" className="btn-primary">
              {tr("Lưu", "Save")}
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
