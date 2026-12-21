"use client";

import { CheckCircle2, ChevronRight, Circle, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import Link from "next/link";
import { api, apiOrError } from "@/lib/api";
import { setCurrentTask } from "@/lib/assistant";
import { DEFAULT_COURSE } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { course, quizItems, sessionSteps, todayLabel, type QuizItem, type SessionStepKey } from "@/lib/mock";
import { CoachPanel } from "./CoachPanel";
import { PracticePanel } from "./PracticePanel";
import { QuizRunner, QuizSummary, type QuizResult } from "./QuizRunner";
import { StudyCorner, TaskStudyCorner } from "./StudyCorner";
import { LogStep, OtherTasks, TaskBanner, TodayCourses, useToday } from "./TaskCard";

type StepState = "todo" | "done";
type Saved = { state?: Partial<Record<SessionStepKey, StepState>>; current?: SessionStepKey; retestResults?: QuizResult[] | null; quizResults?: QuizResult[] | null };

// Step progress of a task is kept in this browser (per user and task), so reloading the page does not start the session over.
function readSaved(key: string | null): Saved | null {
  if (!key) return null;
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

// One session = one task: redo → Study Corner → practice → log → quiz (SES-01, UC-08/09).
// Q&A lives only in the Study Assistant (floating chat), not placed in a step.
export function TodayView() {
  const toast = useToast();
  const { firstWeek: newAccount, user } = useDemo();
  const today = useToday();
  const { task, setTask, live, reload } = today;
  // Real plan from the database (not sample data). SQL practice runs in the real sandbox; the end-of-session quiz uses the questions of the task's own course.
  const real = today.status === "live";
  // The Figma design only has the new-user flow (persona Lan, decided 27/10): 4 steps, no Redo step, no other tasks.
  // So the sample session follows it for every account; the in-progress persona (Tùng, 5 steps with Redo) is no longer shown.
  const firstWeek = newAccount || !real;
  // Wrong quiz answers from an earlier day (real data only): the student must redo them before any new content, so a Redo step
  // comes first and the other steps stay locked until it is done. Otherwise the 4 steps of the Figma design: study, practice, log, quiz.
  const [retestLive, setRetestLive] = useState<QuizItem[] | null>(null); // null = not loaded yet
  const [quizLive, setQuizLive] = useState<{ items: QuizItem[]; canGenerate: boolean; want?: number } | null>(null);
  const [making, setMaking] = useState(false);
  const openTask = useRef(task.id); // a quiz written for a task that is no longer open is not shown
  openTask.current = task.id;
  const hasRetest = real && (retestLive?.length ?? 0) > 0;
  // The SQL exercises belong to the database course; other courses go straight from studying to the log.
  const hasPractice = !real || today.courseId === DEFAULT_COURSE;
  const steps = sessionSteps.filter((s) => (s.key !== "retest" || hasRetest) && (s.key !== "practice" || hasPractice));
  const others = firstWeek && !real ? [] : today.others;
  const weekLabel = firstWeek && !real ? "Tuần 1 · 0/5 nhiệm vụ xong" : today.weekLabel;
  const [current, setCurrent] = useState<SessionStepKey>(steps[0].key);
  const [state, setState] = useState<Record<SessionStepKey, StepState>>({ retest: "todo", study: "todo", practice: "todo", log: "todo", quiz: "todo" });
  const [retestResults, setRetestResults] = useState<QuizResult[] | null>(null);
  const [quizResults, setQuizResults] = useState<QuizResult[] | null>(null);
  const [practice, setPractice] = useState({ passed: 0, total: 5 });

  const contentRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLElement>(null);

  const storeKey = real && today.hasTask && user.email ? `persoai.session.${user.email}.${task.id}` : null;
  const [hydrated, setHydrated] = useState<string | null>(null);

  // Keep the open step's button within view of the horizontal step bar (narrow screen).
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="step"]');
    if (strip && active) strip.scrollTo({ left: active.offsetLeft - 16, behavior: "smooth" });
  }, [current]);
  const retestPending = hasRetest && state.retest === "todo";

  // Load the redo queue and the end-of-session questions of the open task (the server decides what blocks; see QuizService).
  useEffect(() => {
    if (!real || !today.hasTask) {
      setRetestLive(null);
      setQuizLive(null);
      return;
    }
    let alive = true;
    Promise.all([api<{ items: QuizItem[] }>(`/quiz/retest?task=${task.id}`), api<{ items: QuizItem[]; canGenerate: boolean; want?: number }>(`/quiz/session?task=${task.id}`)]).then(([r, s]) => {
      if (!alive) return;
      setRetestLive(r?.items ?? []);
      setQuizLive(s ?? { items: [], canGenerate: false });
      // Wrong answers stay queued after a redo, so only jump back to Redo when it was not already done in this session.
      if (r?.items.length && readSaved(storeKey)?.state?.retest !== "done") setCurrent("retest");
    });
    return () => {
      alive = false;
    };
  }, [real, today.hasTask, task.id]);
  const doneCount = steps.filter((s) => state[s.key] !== "todo").length;
  const stepIndex = Math.max(0, steps.findIndex((s) => s.key === current));

  // The step list changes when the real data arrives; make sure the open step still exists in it.
  useEffect(() => {
    if (!steps.some((s) => s.key === current)) setCurrent(steps[0].key);
  }, [steps, current]);

  // Another course's session: start its steps from the beginning (the step progress belongs to the previous course's task).
  const shownCourse = today.courseId;
  const lastCourse = useRef<string | null>(null);
  useEffect(() => {
    if (!shownCourse) return;
    if (lastCourse.current && lastCourse.current !== shownCourse) {
      setState({ retest: "todo", study: "todo", practice: "todo", log: "todo", quiz: "todo" });
      setCurrent("study");
    }
    lastCourse.current = shownCourse;
  }, [shownCourse]);

  // Restore this task's progress when it opens (after the course-switch reset above); a log already saved on the server counts as done.
  useEffect(() => {
    if (!storeKey) {
      setHydrated(null);
      return;
    }
    const saved = readSaved(storeKey);
    const restored = { retest: "todo", study: "todo", practice: "todo", log: "todo", quiz: "todo", ...(saved?.state ?? {}) } as Record<SessionStepKey, StepState>;
    if (task.status === "Đã xong") restored.log = "done";
    setState(restored);
    setRetestResults(saved?.retestResults ?? null);
    setQuizResults(saved?.quizResults ?? null);
    if (saved?.current) setCurrent(saved.current);
    setHydrated(storeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeKey]);

  // Save after every change, but only once this task's saved progress has been loaded (otherwise defaults would overwrite it).
  useEffect(() => {
    if (!storeKey || hydrated !== storeKey) return;
    try {
      window.localStorage.setItem(storeKey, JSON.stringify({ state, current, retestResults, quizResults } satisfies Saved));
    } catch {
      /* storage blocked: progress simply is not remembered */
    }
  }, [storeKey, hydrated, state, current, retestResults, quizResults]);

  // Tell the floating assistant which task is open so its answers come from that task's course.
  const openTaskId = real && today.hasTask ? task.id : null;
  const openTaskTitle = task.title;
  useEffect(() => {
    setCurrentTask(openTaskId ? { id: openTaskId, title: openTaskTitle } : null);
    return () => setCurrentTask(null);
  }, [openTaskId, openTaskTitle]);

  // Change step; on narrow screens scroll to the top of the step content since the step bar sits above.
  function goTo(key: SessionStepKey, force = false) {
    // Redo first: while earlier wrong answers are not redone, every other step leads back to the Redo step.
    if (retestPending && key !== "retest" && !force) {
      setCurrent("retest");
      toast.show("Hãy làm lại các câu sai của buổi trước để học nội dung mới");
      return;
    }
    setCurrent(key);
    const el = contentRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  }

  function complete(key: SessionStepKey, how: StepState = "done") {
    setState((s) => ({ ...s, [key]: how }));
    const next = steps[steps.findIndex((s) => s.key === key) + 1];
    if (next) goTo(next.key, key === "retest"); // finishing the redo unlocks the next step at once
  }

  // The server grades from the stored key and updates the redo queue; flagged (faulty) questions are not sent.
  async function saveQuiz(kind: "retest" | "end_of_session", results: QuizResult[]) {
    if (!real) return;
    const answers = results.filter((r) => !r.flagged).map((r) => ({ itemId: Number(r.id), choice: r.choice, hintUsed: r.hintUsed }));
    if (!answers.length) return;
    const res = await apiOrError("/quiz/finish", { method: "POST", body: { taskId: Number(task.id), kind, answers } });
    if (res.error) toast.show(res.error);
  }

  async function makeQuiz() {
    const id = task.id;
    setMaking(true);
    const res = await apiOrError<{ items: QuizItem[] }>("/study/quiz", { method: "POST", body: { taskId: Number(id) } });
    setMaking(false);
    if (!res.data) return toast.show(res.error ?? "Chưa tạo được câu hỏi.");
    // The new questions join the ones already in the bank, so ask the server for the whole set.
    const all = await apiOrError<{ items: QuizItem[]; canGenerate: boolean; want?: number }>(`/quiz/session?task=${id}`);
    if (openTask.current === id) setQuizLive({ items: all.data?.items ?? res.data.items, canGenerate: false, want: all.data?.want });
  }

  const stepMeta = steps[stepIndex];

  if (today.status === "loading" || (real && today.hasTask && retestLive === null)) return <p className="text-sm text-ink-500">Đang tải buổi học…</p>;
  // Real data but nothing to do today: say why instead of showing a sample task.
  if (real && !today.hasTask)
    return (
      <div>
        <div className="mb-6">
          <h1 className="page-title">Hôm nay</h1>
          <p className="mt-1 text-[15px] text-ink-500">
            {today.dateLabel ?? todayLabel} · {today.courseName ?? "Chưa có kế hoạch"} · {weekLabel}
          </p>
        </div>
        <TodayCourses courses={today.courses} courseId={today.courseId} />
        <CoachPanel />
        <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <h2 className="text-xl font-semibold text-ink-900">{today.hasPlan ? "Hôm nay bạn không có nhiệm vụ" : "Chưa có kế hoạch đang áp dụng"}</h2>
          <p className="max-w-xl text-sm text-ink-500">
            {today.hasPlan
              ? "Kế hoạch tuần này không xếp nhiệm vụ cho hôm nay (ngày nghỉ, giờ bận hoặc đã làm xong). Xem lịch cả tuần ở trang Kế hoạch."
              : "Hoàn tất các bước ở trang Kế hoạch tuần (soạn và xác nhận kế hoạch) để có nhiệm vụ đầu tiên."}
          </p>
          <Link href="/ke-hoach" className="btn-primary">
            Mở kế hoạch tuần
          </Link>
        </div>
        {others.length > 0 && (
          <div data-other-tasks className="mt-6">
            <OtherTasks others={others} live={live} reload={reload} />
          </div>
        )}
      </div>
    );

  return (
    <div>
      {/* "Hôm nay" and the task card sit side by side, both boxed; they stack on narrow screens. */}
      <div className="mb-5 grid items-stretch gap-3 lg:grid-cols-2">
        <header className="card flex flex-col justify-center p-4 sm:px-5">
          <h1 className="page-title">Hôm nay</h1>
          <p className="mt-1 text-[15px] text-ink-500">
            {(real ? today.dateLabel : null) ?? todayLabel} · {(real ? today.courseName : null) ?? course.name} · {weekLabel}
          </p>
        </header>
        <TaskBanner task={task} done={doneCount} total={steps.length} courseName={real ? today.courseName : null} />
      </div>

      {real && <TodayCourses courses={today.courses} courseId={today.courseId} />}
      {real && <CoachPanel />}

      {/* Mobile/tablet: horizontal step bar so the lesson content sits right below the task card. */}
      <nav ref={stripRef} aria-label="Các bước (thu gọn)" className="scrollbar-thin -mx-4 mt-5 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:hidden">
        <ol className="flex w-max gap-2 pb-1">
          {steps.map((s, i) => {
            const st = state[s.key];
            const active = s.key === current;
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => goTo(s.key)}
                  aria-current={active ? "step" : undefined}
                  className={`focus-ring inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                    active ? "border-indigo-600 bg-indigo-600 text-white" : "border-line-strong text-ink-700"
                  }`}
                >
                  {st === "done" ? (
                    <CheckCircle2 className={`h-4 w-4 ${active ? "text-white" : "text-emerald-600"}`} aria-label="Đã xong" />

                  ) : (
                    <span aria-hidden>{i + 1}.</span>
                  )}
                  {s.label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="mt-6 grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="hidden space-y-6 lg:sticky lg:top-24 lg:block lg:self-start">
          <nav aria-label="Các bước của buổi học">
            <p className="label-eyebrow mb-2 px-2">Buổi học</p>
            <ol className="space-y-0.5">
              {steps.map((s, i) => {
                const st = state[s.key];
                const active = s.key === current;
                const locked = retestPending && s.key !== "retest";
                return (
                  <li key={s.key}>
                    <button
                      type="button"
                      onClick={() => goTo(s.key)}
                      aria-current={active ? "step" : undefined}
                      className={`focus-ring relative flex w-full items-start gap-3 rounded-lg py-2.5 pl-4 pr-3 text-left transition-colors ${
                        active ? "bg-indigo-50" : "hover:bg-slate-50"
                      }`}
                    >
                      {active && <span className="absolute inset-y-1 left-0 w-1 rounded-r bg-indigo-600" aria-hidden />}
                      <span className="mt-0.5 shrink-0">
                        {st === "done" ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-label="Đã xong" />
                        ) : locked ? (
                          <Lock className="h-5 w-5 text-ink-400" aria-label="Chờ làm lại" />
                        ) : (
                          <Circle className="h-5 w-5 text-ink-400" aria-label="Chưa làm" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm font-semibold ${active ? "text-indigo-700" : "text-ink-900"}`}>
                          {i + 1}. {s.label}
                        </span>
                        <span className="block text-xs text-ink-500">
                          {s.key === "retest" ? `${retestLive?.length ?? 0} câu chờ · ${s.hint}` : s.key === "practice" ? `Đạt ${practice.passed}/${practice.total} bài` : s.key === "study" && real ? "Việc cần làm và tài liệu" : s.hint}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
          <div data-other-tasks className="border-t border-line pt-4">
            <OtherTasks others={others} live={live} reload={reload} />
          </div>
        </aside>

        <section ref={contentRef} aria-labelledby="step-heading" className="min-w-0 scroll-mt-20">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
            <div>
              <p className="text-sm text-ink-500">
                Bước {stepIndex + 1}/{steps.length}
              </p>
              <h2 id="step-heading" className="text-xl font-semibold text-ink-900">
                {stepMeta.label}
              </h2>
            </div>
            {stepIndex < steps.length - 1 && current !== "retest" && (
              <button type="button" className="btn-ghost" onClick={() => goTo(steps[stepIndex + 1].key)}>
                Bước tiếp
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>

          {retestPending && current !== "retest" && (
            <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm" role="status">
              <span className="min-w-[220px] flex-1 text-ink-900">
                Còn {retestLive?.length ?? 0} câu sai từ buổi trước cần làm lại trước nội dung mới của môn này.
              </span>
              <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => goTo("retest")}>
                Làm lại ngay
              </button>
            </div>
          )}

          {current === "retest" &&
            (state.retest !== "todo" ? (
              <div className="space-y-4">
                {retestResults && <QuizSummary results={retestResults} />}
                <button type="button" className="btn-primary" onClick={() => goTo("study")}>
                  Sang Góc học tập
                </button>
              </div>
            ) : (
              <div className="max-w-2xl">
                <p className="mb-5 text-sm text-ink-500">
                  Bạn cần làm lại các câu sai của buổi trước rồi mới học được nội dung mới. Câu đúng không còn chặn buổi học và được hỏi lại sau 3, 7, 16 ngày ở trang Luyện tập; câu sai lại vẫn chờ ở buổi sau, và sai lần thứ 3 thì thôi chặn.
                </p>
                <QuizRunner
                  items={retestLive ?? []}
                  finishLabel="Hoàn tất làm lại"
                  onFinish={async (r) => {
                    setRetestResults(r);
                    await saveQuiz("retest", r);
                    complete("retest");
                  }}
                />
                <SkipRetest
                  onSkip={async (reason) => {
                    const res = await apiOrError<{ skipped: number }>("/quiz/retest/skip", { method: "POST", body: { taskId: Number(task.id), reason } });
                    if (res.error) {
                      toast.show(res.error);
                      return false;
                    }
                    toast.show("Đã bỏ qua phần làm lại hôm nay; các câu này sẽ hỏi lại ở buổi sau.");
                    complete("retest");
                    return true;
                  }}
                />
              </div>
            ))}

          {current === "study" && (
            <div className="space-y-5">
              {real ? <TaskStudyCorner task={task} courseId={today.courseId} /> : <StudyCorner />}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" className="btn-primary" onClick={() => complete("study")}>
                  Đã đọc xong, sang {steps[stepIndex + 1]?.label ?? "bước tiếp"}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
                <span className="text-sm text-ink-500">Hỏi đáp không bắt buộc</span>
              </div>
            </div>
          )}

          {current === "practice" && (
            <div className="space-y-5">
              <PracticePanel onPassedChange={(passed, total) => setPractice({ passed, total })} />
              <div className="border-t border-line pt-4">
                <button type="button" className="btn-primary" onClick={() => complete("practice")}>
                  Kết thúc thực hành
                </button>
                <p className="mt-2 text-xs text-ink-500">Bài chưa đạt khi kết thúc buổi sẽ vào hàng đợi làm lại.</p>
              </div>
            </div>
          )}

          {current === "log" && (
            <div className="max-w-2xl">
              {real && state.log !== "todo" ? (
                <div className="card space-y-2 p-5 text-sm text-ink-700" role="status">
                  <p className="font-semibold text-ink-900">Đã ghi nhật ký. Buổi học hôm nay đã xong.</p>
                  <p>Kết quả được tính vào báo cáo tuần. Xem các ngày còn lại ở trang Kế hoạch tuần.</p>
                </div>
              ) : (
                <LogStep
                  task={task}
                  live={live}
                  onSaved={(status) => {
                    setTask((t) => ({ ...t, status }));
                    complete("log");
                  }}
                />
              )}
            </div>
          )}

          {current === "quiz" &&
            (quizResults ? (
              <div className="max-w-2xl space-y-4">
                <QuizSummary results={quizResults} />
                <p className="text-sm text-ink-500">Buổi học đã xong. Kết quả được tính vào báo cáo tuần.</p>
              </div>
            ) : (
              <div className="max-w-2xl">
                {(real ? quizLive?.items ?? [] : quizItems).length === 0 ? (
                  <div>
                    <p className="text-sm text-ink-700">
                      {real && quizLive === null
                        ? "Đang tải câu hỏi…"
                        : quizLive?.canGenerate
                          ? "Môn này chưa có câu hỏi luyện tập. AI có thể soạn câu hỏi từ tài liệu của nhiệm vụ này."
                          : "Môn này chưa có câu hỏi và chưa có tài liệu để soạn câu hỏi. Bạn đã xong buổi học hôm nay."}
                    </p>
                    {quizLive?.canGenerate && (
                      <button type="button" className="btn-primary mt-4" disabled={making} onClick={() => void makeQuiz()}>
                        {making ? "Đang soạn câu hỏi…" : "Tạo câu hỏi từ tài liệu"}
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {real && quizLive?.canGenerate && quizLive.want !== undefined && quizLive.items.length < quizLive.want && (
                      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-slate-50 px-4 py-3 text-sm text-ink-700">
                        <span>
                          Mới có {quizLive.items.length}/{quizLive.want} câu cho nhiệm vụ này. AI có thể soạn thêm {quizLive.want - quizLive.items.length} câu từ tài liệu (nên bấm trước khi bắt đầu làm).
                        </span>
                        <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={making} onClick={() => void makeQuiz()}>
                          {making ? "Đang soạn câu hỏi…" : "Soạn thêm"}
                        </button>
                      </div>
                    )}
                    <p className="mb-5 text-sm text-ink-500">
                      {(real ? quizLive?.items.length : quizItems.length) ?? 0} câu cuối buổi. Trả lời trước, xem giải thích sau. Câu sai sẽ phải làm lại trước buổi học của ngày hôm sau.
                    </p>
                    <QuizRunner
                      items={real ? quizLive?.items ?? [] : quizItems}
                      onFinish={async (r) => {
                        setQuizResults(r);
                        setState((s) => ({ ...s, quiz: "done" }));
                        await saveQuiz("end_of_session", r);
                      }}
                    />
                  </>
                )}
              </div>
            ))}
        </section>

        <div data-other-tasks className="border-t border-line pt-4 lg:hidden">
          <OtherTasks others={others} live={live} reload={reload} />
        </div>
      </div>
    </div>
  );
}

/** SES-07 soft block: the redo can be skipped for today, but only with a reason. */
function SkipRetest({ onSkip }: { onSkip: (reason: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button type="button" className="mt-4 text-sm font-semibold text-ink-500 underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
        Bỏ qua phần làm lại hôm nay
      </button>
    );
  return (
    <form
      className="mt-5 rounded-lg border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onSkip(reason.trim());
        setBusy(false);
        if (!ok) return;
        setOpen(false);
      }}
    >
      <label className="block text-sm font-semibold text-ink-700" htmlFor="skip-reason">
        Lý do bỏ qua (bắt buộc)
      </label>
      <textarea
        id="skip-reason"
        className="mt-1.5 w-full rounded-lg border border-line-strong px-3 py-2 text-[15px] focus:border-indigo-600 focus:outline-none"
        rows={2}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Ví dụ: hôm nay chỉ có 20 phút, ưu tiên bài mới"
      />
      <p className="mt-1 text-xs text-ink-500">Các câu vẫn nằm trong hàng đợi và sẽ được hỏi lại từ buổi sau.</p>
      <div className="mt-3 flex gap-2">
        <button type="submit" className="btn-primary" disabled={busy || reason.trim().length < 5}>
          Bỏ qua hôm nay
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Huỷ
        </button>
      </div>
    </form>
  );
}
