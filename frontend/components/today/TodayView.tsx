"use client";

import { ArrowLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import Link from "next/link";
import { api, apiOrError } from "@/lib/api";
import { setCurrentTask } from "@/lib/assistant";
import { DEFAULT_COURSE } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { OfflineState } from "@/components/ui/OfflineState";
import { course, quizItems, sessionSteps, todayLabel, type QuizItem, type SessionStepKey } from "@/lib/mock";
import { CoachHints, useCoach } from "./CoachPanel";
import { PracticePanel } from "./PracticePanel";
import { CodePanel, type CodeLanguage } from "@/components/practice/CodePanel";
import type { PracticeLanguage } from "@/components/practice/PracticeLanguageSelect";
import { goalState, QuizRunner, QuizSummary, type QuizGoal, type QuizResult } from "./QuizRunner";
import { StudyCorner, TaskStudyCorner } from "./StudyCorner";
import { LogStep, TaskHeader, TodayCourses, useToday, WeekPanel } from "./TaskCard";

import type { Tr } from "@/lib/i18n";
import { useLang, dayText } from "@/lib/i18n";
import { takeOverTask } from "@/lib/kept";
import { serverText } from "@/lib/serverText";

type StepState = "todo" | "done";
/** What /quiz/session answers. */
type Quiz = {
  items: QuizItem[];
  canGenerate: boolean;
  want?: number;
  queued?: number;
  goal?: QuizGoal | null;
  focus?: { topics: string[]; today: number; earlier: number; other: number } | null;
  /** A task over several chapters: their documents, and for a test each chapter's share. */
  chapters?: { list: { n: number; id: number; name: string; quota: number; have: number }[]; missing: number[]; test: boolean } | null;
  finished?: QuizResult[] | null;
  /** The topic of the lesson is still being looked for, so these questions may not follow it yet: ask again. */
  searching?: boolean;
  /** The task is about something no document of the course teaches, so these questions are about other lessons. */
  outside?: boolean;
  /** The number of questions the title names, when one quiz cannot hold that many. */
  asked?: number | null;
  /** Answers of a chapter test submitted before all its questions were written. */
  earlier?: QuizResult[] | null;
};
/** Finished quizzes the server has not stored yet; kept with the step progress so they survive a reload. */
type Unsaved = Partial<Record<"retest" | "end_of_session", QuizResult[]>>;
type Saved = { state?: Partial<Record<SessionStepKey, StepState>>; current?: SessionStepKey; retestResults?: QuizResult[] | null; quizResults?: QuizResult[] | null; unsaved?: Unsaved };

// Step progress of a task is kept in this browser (per user and task), so reloading the page does not start the session over.
function readSaved(key: string | null): Saved | null {
  if (!key) return null;
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

function forgetUnsaved(key: string, kind: keyof Unsaved) {
  const saved = readSaved(key);
  if (!saved?.unsaved?.[kind]) return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ ...saved, unsaved: { ...saved.unsaved, [kind]: undefined } } satisfies Saved));
  } catch {
    /* storage blocked: nothing was kept either */
  }
}

/**
 * Results still waiting to be saved under another task of this student: confirming a new version of the plan gives its tasks
 * new ids, and the old task no longer opens.
 */
function unsavedElsewhere(email: string, openKey: string | null): { key: string; taskId: number; unsaved: Unsaved }[] {
  const prefix = `persoai.session.${email}.`;
  try {
    return Object.keys(window.localStorage)
      .filter((key) => key !== openKey && key.startsWith(prefix) && /^\d+$/.test(key.slice(prefix.length)))
      .map((key) => ({ key, taskId: Number(key.slice(prefix.length)), unsaved: readSaved(key)?.unsaved ?? {} }))
      .filter((s) => s.unsaved.retest?.length || s.unsaved.end_of_session?.length)
      .sort((a, b) => a.taskId - b.taskId);
  } catch {
    return [];
  }
}

const answersOf = (results: QuizResult[]) => results.filter((r) => !r.flagged).map((r) => ({ itemId: Number(r.id), choice: r.choice, hintUsed: r.hintUsed }));

// The week label arrives in Vietnamese ("Tuần 1 · 0/5 nhiệm vụ xong"); only its wording is translated for display.
function weekText(label: string, tr: Tr) {
  return tr(label, serverText(label, "en").replace("Tuần", "Week").replace("nhiệm vụ xong", "tasks done"));
}

// One session = one task: redo → Study Corner → practice → log → quiz (SES-01, UC-08/09).
// Q&A lives only in the Study Assistant (floating chat), not placed in a step.
export function TodayView() {
  const { lang, tr } = useLang();
  const toast = useToast();
  const { firstWeek: newAccount, user } = useDemo();
  const today = useToday();
  const coach = useCoach();
  const { task, setTask, live, reload } = today;
  // Real plan from the database (not sample data). SQL practice runs in the real sandbox; the end-of-session quiz uses the questions of the task's own course.
  const real = today.status === "live";
  // The Figma design only has the new-user flow (persona Lan, decided 27/10): 4 steps, no Redo step, no other tasks.
  // So the sample session follows it for every account; the in-progress persona (Tùng, 5 steps with Redo) is no longer shown.
  const firstWeek = newAccount || !real;
  // Wrong quiz answers from an earlier day (real data only): the student must redo them before any new content, so a Redo step
  // comes first and the other steps stay locked until it is done. Otherwise the 4 steps of the Figma design: study, practice, log, quiz.
  const [retestLive, setRetestLive] = useState<QuizItem[] | null>(null); // null = not loaded yet
  const [quizLive, setQuizLive] = useState<Quiz | null>(null);
  const [making, setMaking] = useState(false);
  const openTask = useRef(task.id); // a quiz written for a task that is no longer open is not shown
  openTask.current = task.id;
  const hasRetest = real && (retestLive?.length ?? 0) > 0;
  // What this course practises: chosen per course; until the answer arrives only the database course has the step.
  const [setting, setSetting] = useState<{ courseId: string; language: PracticeLanguage; usesSql?: boolean; taskId?: string } | null>(null);
  const known = setting && setting.courseId === today.courseId && setting.taskId === task.id ? setting : null;
  const practiceLanguage: PracticeLanguage = !real ? "sql" : known ? known.language : today.courseId === DEFAULT_COURSE ? "sql" : "none";
  // An SQL course has a Lab only once the task has reached SQL; before that it is offered as optional practice.
  const sqlLater = real && known?.language === "sql" && !known.usesSql;
  const hasPractice = real ? !!known && practiceLanguage !== "none" && !sqlLater : true;
  useEffect(() => {
    if (!real || !today.hasTask) return;
    let alive = true;
    api<{ courseId: string; language: PracticeLanguage; usesSql: boolean }>(`/practice/setting?task=${task.id}`).then((r) => alive && r && setSetting({ ...r, taskId: task.id }));
    return () => {
      alive = false;
    };
  }, [real, today.hasTask, task.id]);
  async function changeLanguage(language: CodeLanguage) {
    if (!known) return;
    const res = await apiOrError<{ courseId: string; language: PracticeLanguage }>("/practice/setting", { method: "PUT", body: { courseId: known.courseId, language } });
    if (res.data) setSetting({ ...known, language: res.data.language });
    else toast.fail(res.error ?? tr("Chưa đổi được ngôn ngữ.", "Could not change the language."));
  }
  const steps = sessionSteps.filter((s) => (s.key !== "retest" || hasRetest) && (s.key !== "practice" || hasPractice));
  const weekLabel = firstWeek && !real ? "Tuần 1 · 0/5 nhiệm vụ xong" : today.weekLabel;
  const [current, setCurrent] = useState<SessionStepKey>(steps[0].key);
  // The written exercises of the Study Corner are open: the page narrows to them, as it does for the SQL practice.
  const [practising, setPractising] = useState(false);
  const [extraLab, setExtraLab] = useState(false); // optional SQL practice, open from the Study Corner
  useEffect(() => {
    setPractising(false);
    setExtraLab(false);
  }, [current, task.id]);
  useEffect(() => {
    if (!practising) return;
    window.scrollTo({ top: 0 });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.isComposing && setPractising(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [practising]);
  const [state, setState] = useState<Record<SessionStepKey, StepState>>({ retest: "todo", study: "todo", practice: "todo", log: "todo", quiz: "todo" });
  const [retestResults, setRetestResults] = useState<QuizResult[] | null>(null);
  const [quizResults, setQuizResults] = useState<QuizResult[] | null>(null);
  const [unsaved, setUnsaved] = useState<Unsaved>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [practice, setPractice] = useState({ passed: 0, total: 5 });

  const contentRef = useRef<HTMLElement>(null);

  const storeKey = real && today.hasTask && user.email ? `persoai.session.${user.email}.${task.id}` : null;
  const [hydrated, setHydrated] = useState<string | null>(null);

  const retestPending = hasRetest && state.retest === "todo";

  // Load the redo queue and the end-of-session questions of the open task (the server decides what blocks; see QuizService).
  useEffect(() => {
    if (!real || !today.hasTask) {
      setRetestLive(null);
      setQuizLive(null);
      return;
    }
    let alive = true;
    setQuizLive(null); // another task's questions are not shown while these load
    // Loaded apart: the redo queue decides what is locked and is quick; the quiz may need the AI and must not hold up the page.
    api<{ items: QuizItem[] }>(`/quiz/retest?task=${task.id}`).then((r) => {
      if (!alive) return;
      setRetestLive(r?.items ?? []);
      // Wrong answers stay queued after a redo, so only jump back to Redo when it was not already done in this session.
      if (r?.items.length && readSaved(storeKey)?.state?.retest !== "done") setCurrent("retest");
    });
    api<Quiz>(`/quiz/session?task=${task.id}`).then((s) => {
      if (!alive) return;
      setQuizLive(s ?? { items: [], canGenerate: false });
      // Already finished (on another device, or the browser data was cleared): show the saved result, not a new quiz.
      const finished = s?.finished;
      if (finished) {
        setQuizResults((prev) => prev ?? finished);
        setState((st) => ({ ...st, quiz: "done" }));
      }
    });
    return () => {
      alive = false;
    };
  }, [real, today.hasTask, task.id]);
  const stepIndex = Math.max(0, steps.findIndex((s) => s.key === current));

  // The step list changes when the real data arrives; make sure the open step still exists in it.
  useEffect(() => {
    if (current === "practice" && real && !known) return; // the course setting has not arrived yet
    if (!steps.some((s) => s.key === current)) setCurrent(steps[0].key);
  }, [steps, current, real, known]);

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
    takeOverTask(user.email!, task.id, task.earlierIds);
    const saved = readSaved(storeKey);
    const restored = { retest: "todo", study: "todo", practice: "todo", log: "todo", quiz: "todo", ...(saved?.state ?? {}) } as Record<SessionStepKey, StepState>;
    if (task.status === "Xong") restored.log = "done";
    setState(restored);
    setRetestResults(saved?.retestResults ?? null);
    setQuizResults(saved?.quizResults ?? null);
    setUnsaved(saved?.unsaved ?? {});
    setSaveError(null);
    // Another task of the day starts at its own first step, not at the step the previous one was left on.
    setCurrent((c) => saved?.current ?? (c === "retest" ? c : "study"));
    setHydrated(storeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeKey]);

  // Save after every change, but only once this task's saved progress has been loaded (otherwise defaults would overwrite it).
  useEffect(() => {
    if (!storeKey || hydrated !== storeKey) return;
    try {
      window.localStorage.setItem(storeKey, JSON.stringify({ state, current, retestResults, quizResults, unsaved } satisfies Saved));
    } catch {
      /* storage blocked: progress simply is not remembered */
    }
  }, [storeKey, hydrated, state, current, retestResults, quizResults, unsaved]);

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
      toast.note(tr("Hãy làm lại các câu sai của buổi trước để học nội dung mới", "Redo last session's wrong answers before starting new content"));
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
  // False when they are not stored: the results stay in `unsaved` and the page offers to save them again.
  async function saveQuiz(kind: keyof Unsaved, results: QuizResult[]): Promise<boolean> {
    if (!real) return true;
    const answers = answersOf(results);
    if (!answers.length) return true;
    const id = task.id;
    setUnsaved((u) => ({ ...u, [kind]: results })); // before the request: closing the page while it runs must not lose them
    setSaving(true);
    const res = await apiOrError("/quiz/finish", { method: "POST", body: { taskId: Number(id), kind, answers } });
    setSaving(false);
    if (openTask.current !== id) {
      // Another task is open now: note the outcome in that task's own saved progress.
      if (!res.error && storeKey) forgetUnsaved(storeKey, kind);
      return !res.error;
    }
    setSaveError(res.error);
    if (!res.error) setUnsaved((u) => ({ ...u, [kind]: undefined }));
    return !res.error;
  }

  // Results of tasks that are not open now; read again after every attempt to save them.
  const [elsewhere, setElsewhere] = useState<ReturnType<typeof unsavedElsewhere>>([]);
  useEffect(() => {
    setElsewhere(real && user.email ? unsavedElsewhere(user.email, storeKey) : []);
  }, [real, user.email, storeKey]);

  // The redo first: the server refuses a new quiz while earlier wrong answers are still open. Each result is sent on its own,
  // so one the server refuses does not hold back the others.
  async function saveAgain() {
    let failed = false;
    for (const kind of ["retest", "end_of_session"] as const) {
      const results = unsaved[kind];
      if (results && !(await saveQuiz(kind, results))) failed = true;
    }
    setSaving(true);
    for (const { key, taskId, unsaved: kept } of elsewhere) {
      for (const kind of ["retest", "end_of_session"] as const) {
        const answers = answersOf(kept[kind] ?? []);
        const res = answers.length ? await apiOrError("/quiz/finish", { method: "POST", body: { taskId, kind, answers } }) : null;
        // 404: the task was deleted with its goal, so there is nothing left to count the answers for.
        if (!res?.error || res.status === 404) forgetUnsaved(key, kind);
        else {
          failed = true;
          setSaveError(res.error);
        }
      }
    }
    setSaving(false);
    if (user.email) setElsewhere(unsavedElsewhere(user.email, storeKey));
    if (!failed) toast.show(tr("Đã lưu kết quả", "Results saved"));
    void reload();
  }

  async function makeQuiz() {
    const id = task.id;
    setMaking(true);
    const res = await apiOrError<{ items: QuizItem[] }>("/study/quiz", { method: "POST", body: { taskId: Number(id) } });
    setMaking(false);
    if (!res.data) return toast.fail(res.error ?? tr("Chưa tạo được câu hỏi.", "Could not create questions."));
    // The new questions join the ones already in the bank, so ask the server for the whole set.
    const all = await apiOrError<Quiz>(`/quiz/session?task=${id}`);
    if (openTask.current !== id) return;
    // A chapter test can still be short after one round; its card then offers the rest again.
    if (all.data) setQuizLive(all.data.chapters?.test ? all.data : { ...all.data, canGenerate: false });
    else setQuizLive({ items: res.data.items, canGenerate: false });
  }

  // Several chapters: one tab per document in the Study Corner; a test also shares its questions between them.
  const chapters = real ? quizLive?.chapters ?? null : null;
  const [chapterTab, setChapterTab] = useState<number | null>(null);
  const chapterDoc = chapters?.list.find((c) => c.id === chapterTab) ?? chapters?.list[0];
  const earlier = (real && quizLive?.earlier) || null;
  // Results that are only the earlier part of the test do not close it.
  const results = earlier && quizResults && quizResults.length <= earlier.length ? null : quizResults;
  const inHand = (earlier?.length ?? 0) + (quizLive?.items.length ?? 0);
  // "Start with what there is": the card is not shown again for this task.
  const [asIs, setAsIs] = useState<string | null>(null);

  const stepMeta = steps[stepIndex];
  // A redo opens by itself, so the page only narrows to the questions once the student has started answering.
  const [redoing, setRedoing] = useState(false);
  const [skipping, setSkipping] = useState(false);
  // The offer to write more questions is only for before the first answer.
  const [startedTask, setStartedTask] = useState<string | null>(null);
  // The lesson's topic was still being looked for: ask again a few times, until the student opens or starts the quiz.
  const quizOpen = current === "quiz" || startedTask === task.id;
  const searching = !!quizLive?.searching;
  useEffect(() => {
    if (!real || !searching || quizOpen) return;
    let tries = 0;
    let alive = true;
    const timer = setInterval(() => {
      if (++tries >= 6) clearInterval(timer);
      api<Quiz>(`/quiz/session?task=${task.id}`).then((s) => {
        if (alive && s && !s.searching) setQuizLive(s);
      });
    }, 8000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [real, searching, quizOpen, task.id]);
  const logged = state.log !== "todo" || task.status !== "Chưa làm";
  // "Xem lại" on a finished task's card; until then the card is folded and the lesson stays out of the way.
  const [reviewTask, setReviewTask] = useState<string | null>(null);
  const quizCount = (real ? quizLive?.items.length : quizItems.length) ?? 0;
  // A chapter test short of questions first says so and offers to write the rest.
  const chapterShort = !!chapters?.test && !!quizLive?.canGenerate && inHand < (quizLive.want ?? 0) && startedTask !== task.id && asIs !== task.id;
  // Nothing in the course is about this task: its questions are only shown when the student asks for them.
  const outside = real && !!quizLive?.outside && quizCount > 0 && startedTask !== task.id && asIs !== task.id;
  // Once done, wrong answers move to the redo queue, so the loaded set no longer says how many questions the quiz had.
  const quizSize = results?.length ?? (chapters?.test ? quizLive?.want ?? quizCount : quizCount);
  const scored = results?.filter((r) => !r.flagged);
  const quizPending = !results && (quizCount > 0 || chapterShort);
  const folded = task.status === "Xong" && !quizPending && reviewTask !== task.id;
  const notSaved = !!(unsaved.retest || unsaved.end_of_session) || elsewhere.length > 0;
  const saveBanner = notSaved && !saving && (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
      <span className="min-w-[220px] flex-1">
        {tr("Chưa lưu được kết quả bài làm nên chưa tính vào báo cáo tuần.", "Your quiz results are not saved, so they do not count towards the weekly report yet.")} {saveError}
      </span>
      <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => void saveAgain()}>
        {tr("Lưu lại", "Save again")}
      </button>
    </div>
  );
  const coding = current === "practice" && hasPractice && !retestPending; // the editor needs the whole width
  const writing = practising && current === "study";
  const extraOpen = extraLab && current === "study";
  const wide = coding || writing || extraOpen;
  const focus = wide || (current === "quiz" && !results && quizCount > 0 && !chapterShort && !outside) || (current === "retest" && redoing && state.retest === "todo");
  // Answers given today are kept per task, so switching steps or reloading does not lose them.
  const quizKey = (kind: string) => (storeKey ? `${storeKey}.${kind}.${today.dateLabel}` : undefined);

  const courseName = serverText((real ? today.courseName : null) ?? course.name, lang);
  // "Tuần 1 · 1/4 nhiệm vụ xong" from the server; absent when there is no plan.
  const week = /(\d+)\/(\d+) nhiệm vụ/.exec(weekLabel);
  const greeting = (
    <header>
      <h1 className="page-title">{user.name ? tr(`Chào ${user.name} 👋`, `Hi ${user.name} 👋`) : tr("Hôm nay", "Today")}</h1>
      <p className="mt-0.5 text-sm text-ink-500">
        {dayText((real ? today.dateLabel : null) ?? todayLabel, lang)} · {week ? tr(`Tuần này ${week[1]}/${week[2]} nhiệm vụ`, `${week[1]}/${week[2]} tasks this week`) : weekText(weekLabel.split(" · ")[0], tr)}
      </p>
    </header>
  );

  const aside = (
    <aside className="mt-10 space-y-6 lg:mt-0">
      <WeekPanel week={today.week} hasFree={coach?.hasFreeSlots ?? true} reload={reload} onOpen={today.openTask} />
      <CoachHints data={coach} courseId={today.courseId} redoShown={hasRetest} />
    </aside>
  );
  const columns = "lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-10";

  if (today.status === "loading" || (real && today.hasTask && retestLive === null)) return <p className="text-sm text-ink-500">{tr("Đang tải buổi học…", "Loading your session…")}</p>;
  if (today.status === "offline") return <OfflineState onRetry={reload} />;
  // Real data but nothing to do today: say why instead of showing a sample task.
  if (real && !today.hasTask)
    return (
      <div className={columns}>
        <div className="min-w-0">
        <div className="mb-4">{greeting}</div>
        {saveBanner}
        <div className="mb-4 empty:hidden">
          <TodayCourses courses={today.courses} courseId={today.courseId} />
        </div>
        <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <h2 className="text-xl font-semibold text-ink-900">{today.hasPlan ? tr("Hôm nay bạn không có nhiệm vụ", "You have no task today") : tr("Chưa có kế hoạch đang áp dụng", "No active plan yet")}</h2>
          <p className="max-w-xl text-sm text-ink-500">
            {today.hasPlan
              ? tr("Kế hoạch tuần này không xếp nhiệm vụ cho hôm nay (ngày nghỉ, giờ bận hoặc đã làm xong). Xem lịch cả tuần ở trang Kế hoạch.", "This week's plan has nothing for today (day off, busy hours or already done). See the whole week on the Plan page.")
              : tr("Hoàn tất các bước ở trang Kế hoạch tuần (soạn và xác nhận kế hoạch) để có nhiệm vụ đầu tiên.", "Finish the steps on the Weekly plan page (draft and confirm a plan) to get your first task.")}
          </p>
          <Link href="/ke-hoach" className="btn-primary">
            {tr("Mở kế hoạch tuần", "Open the weekly plan")}
          </Link>
        </div>
        </div>
        {today.hasPlan && aside}
      </div>
    );

  return (
    <div className={focus ? "" : columns}>
      <div className={`min-w-0 ${wide ? "max-w-[1200px]" : "max-w-[800px]"} ${focus ? "mx-auto" : ""}`}>
      {focus ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line pb-3">
          <button type="button" className="btn-ghost px-2 py-1.5 text-sm" onClick={() => (extraOpen ? setExtraLab(false) : writing ? setPractising(false) : current === "retest" ? setRedoing(false) : goTo(retestPending ? "retest" : "study"))}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {tr("Thoát bài", "Exit")}
          </button>
          <p className="ml-auto min-w-0 text-sm text-ink-500 [overflow-wrap:anywhere]">
            {task.title} · {extraOpen ? tr("Luyện thêm SQL", "Extra SQL practice") : writing ? tr("Bài tập", "Exercises") : tr(...stepMeta.label)}
          </p>
        </div>
      ) : (
        <>
          <div className="mb-4 empty:hidden">
            <TodayCourses courses={today.courses} courseId={today.courseId} />
          </div>
          <TaskHeader
            task={task}
            dateLabel={today.dateLabel ?? todayLabel}
            courseName={courseName}
            quizPending={quizPending}
            review={reviewTask === task.id}
            onReview={(open) => setReviewTask(open ? task.id : null)}
            next={today.week.find((t) => t.state === "today" && t.id !== task.id)}
            onNext={today.openTask}
            goal={quizLive?.goal}
            goalMet={quizLive?.goal && results && goalState(results, quizLive.goal) !== "short" ? goalState(results, quizLive.goal) === "met" : null}
            score={scored ? `${scored.filter((r) => r.correct).length}/${scored.length}` : null}
            onPick={(key) => goTo(key as SessionStepKey)}
            steps={steps.map((s) => ({
              key: s.key,
              label:
                s.key === "retest" ? tr(`Làm lại ${retestLive?.length ?? 0} câu`, `Redo ${retestLive?.length ?? 0}`) : s.key === "study" ? tr("Đọc tài liệu", "Read") : s.key === "practice" ? (practice.passed ? `Lab ${practice.passed}/${practice.total}` : "Lab") : s.key === "log" ? tr("Nhật ký", "Log") : quizSize ? tr(`Luyện ${quizSize} câu`, `Quiz: ${quizSize}`) : tr("Bài luyện", "Quiz"),
              done: state[s.key] !== "todo",
              active: s.key === current,
              locked: retestPending && s.key !== "retest",
            }))}
          />
        </>
      )}

      <div className="mt-5">
        <section ref={contentRef} aria-labelledby="step-heading" className="min-w-0 scroll-mt-20">
          <h2 id="step-heading" className="sr-only">
            {tr(...stepMeta.label)}
          </h2>

          {saveBanner}

          {retestPending && current !== "retest" && !writing && !extraOpen && (
            <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm" role="status">
              <span className="min-w-[220px] flex-1 text-ink-900">
                {tr(`Còn ${retestLive?.length ?? 0} câu sai từ buổi trước cần làm lại trước nội dung mới của môn này.`, `${retestLive?.length ?? 0} wrong answers from last session must be redone before new content in this course.`)}
              </span>
              <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => goTo("retest")}>
                {tr("Làm lại ngay", "Redo now")}
              </button>
            </div>
          )}

          {current === "retest" &&
            (state.retest !== "todo" ? (
              <div className="space-y-4">
                {retestResults && <QuizSummary results={retestResults} unsaved={!!unsaved.retest} />}
                <button type="button" className="btn-primary" onClick={() => goTo("study")}>
                  {tr("Sang Góc học tập", "Go to Study Corner")}
                </button>
              </div>
            ) : (
              <div>
                <QuizRunner
                  saveKey={quizKey("retest")}
                  onStart={() => setRedoing(true)}
                  items={retestLive ?? []}
                  finishLabel={tr("Hoàn tất làm lại", "Finish redo")}
                  extra={
                    <button type="button" className="focus-ring rounded px-1 py-2 text-sm text-ink-500 hover:text-ink-900 hover:underline" aria-expanded={skipping} onClick={() => setSkipping((v) => !v)}>
                      {tr("Bỏ qua phần làm lại", "Skip the redo")}
                    </button>
                  }
                  onFinish={async (r) => {
                    setRetestResults(r);
                    await saveQuiz("retest", r);
                    complete("retest");
                  }}
                />
                {skipping && <SkipRetest
                  onCancel={() => setSkipping(false)}
                  onSkip={async (reason) => {
                    const res = await apiOrError<{ skipped: number }>("/quiz/retest/skip", { method: "POST", body: { taskId: Number(task.id), reason } });
                    if (res.error) {
                      toast.fail(res.error);
                      return false;
                    }
                    toast.note(tr("Đã bỏ qua phần làm lại hôm nay; các câu này sẽ hỏi lại ở buổi sau.", "Redo skipped for today; these questions come back next session."));
                    complete("retest");
                    setSkipping(false);
                    return true;
                  }}
                />}
              </div>
            ))}

          {current === "study" && !folded && (
            <div className="space-y-5">
              {/* Hidden, not removed, under the extra practice, so the slide page and the written answers stay. */}
              <div className={extraOpen ? "hidden" : ""}>
                {real && quizLive === null && !writing && (
                  <p className="mb-3 text-sm text-ink-500" role="status">
                    {tr("Đang tìm tài liệu của bài này…", "Finding the documents of this lesson…")}
                  </p>
                )}
                {chapters && chapters.missing.length > 0 && !writing && (
                  <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-ink-900" role="status">
                    <MissingChapters missing={chapters.missing} />
                  </p>
                )}
                {chapters && chapters.list.length > 0 && !writing && (
                  <div role="group" aria-label={tr("Chương", "Chapters")} className="mb-3 flex flex-wrap border-b border-line">
                    {chapters.list.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={c.id === chapterDoc?.id}
                        onClick={() => setChapterTab(c.id)}
                        className={`focus-ring -mb-px max-w-full truncate border-b-2 px-3 py-2 text-sm text-indigo-600 ${c.id === chapterDoc?.id ? "border-indigo-600 font-semibold" : "border-transparent hover:bg-indigo-50"}`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                {chapters && !chapters.test && chapters.list.length > 1 && !writing && chapters.list.every((c) => c.n > 0 && c.n === chapters.list[0].n) && (
                  <p className="mb-3 text-sm text-ink-500">
                    {tr(`Chương ${chapters.list[0].n} có ${chapters.list.length} tài liệu; bạn đang xem ${chapters.list.findIndex((c) => c.id === chapterDoc?.id) + 1}/${chapters.list.length}.`, `Chapter ${chapters.list[0].n} has ${chapters.list.length} documents; you are on ${chapters.list.findIndex((c) => c.id === chapterDoc?.id) + 1}/${chapters.list.length}.`)}
                  </p>
                )}
                {real ? <TaskStudyCorner task={chapterDoc ? { ...task, material: chapterDoc.name } : task} courseId={today.courseId} practising={writing} onPractise={() => setPractising(true)} /> : <StudyCorner />}
              </div>
              {extraOpen && <PracticePanel key={task.id} task={task.id} extra />}
              {sqlLater && !writing && !extraOpen && (
                <p className="text-sm text-ink-500">
                  {tr("Bài này chưa dùng SQL.", "This lesson does not use SQL yet.")}{" "}
                  <button type="button" className="focus-ring inline-flex items-center gap-1 rounded font-semibold text-indigo-600 hover:underline" onClick={() => { setExtraLab(true); window.scrollTo({ top: 0 }); }}>
                    {tr("Luyện thêm SQL", "Extra SQL practice")}
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </button>
                </p>
              )}
              <div className={writing || extraOpen ? "hidden" : "flex flex-wrap items-center gap-x-4 gap-y-2"}>
                <button type="button" className="btn-primary" onClick={() => complete("study")}>
                  {tr("Đã đọc xong, sang", "Done reading, go to")} {steps[stepIndex + 1] ? tr(...steps[stepIndex + 1].label) : tr("bước tiếp", "the next step")}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
                <span className="text-sm text-ink-500">{tr("Hỏi đáp không bắt buộc", "Asking questions is optional")}</span>
              </div>
            </div>
          )}

          {current === "practice" && (
            <div className="space-y-5">
              {practiceLanguage === "sql" || practiceLanguage === "none" ? (
                <PracticePanel key={task.id} task={real ? task.id : undefined} onPassedChange={(passed, total) => setPractice({ passed, total })} />
              ) : (
                <CodePanel key={task.id} task={task.id} language={practiceLanguage} onLanguage={(l) => void changeLanguage(l)} onPassedChange={(passed, total) => setPractice({ passed, total })} />
              )}
              <div className="border-t border-line pt-4">
                <button type="button" className="btn-primary" onClick={() => complete("practice")}>
                  {tr("Kết thúc Lab", "Finish Lab")}
                </button>
                <p className="mt-2 text-xs text-ink-500">{tr("Bài chưa đạt khi kết thúc buổi sẽ vào hàng đợi làm lại.", "Exercises not passed by the end of the session join the redo queue.")}</p>
              </div>
            </div>
          )}

          {current === "log" && (
            <div className="max-w-2xl">
              {real && state.log !== "todo" ? (
                <div className="card space-y-2 p-5 text-sm text-ink-700" role="status">
                  <p className="font-semibold text-ink-900">{tr("Đã ghi nhật ký. Buổi học hôm nay đã xong.", "Log saved. Today's session is done.")}</p>
                  <p>{!notSaved && tr("Kết quả được tính vào báo cáo tuần.", "It counts towards the weekly report.")} {tr("Xem các ngày còn lại ở trang Kế hoạch tuần.", "See the other days on the Weekly plan page.")}</p>
                </div>
              ) : (
                <LogStep
                  task={task}
                  live={live}
                  onSaved={(status) => {
                    setTask((t) => ({ ...t, status }));
                    complete("log");
                    if (live) void reload(); // the week's count and the finished card come from the server
                  }}
                />
              )}
            </div>
          )}

          {current === "quiz" && real && !results && !!quizLive?.asked && (
            <p className="mb-3 text-sm text-ink-700">
              {tr(`Nhiệm vụ ghi ${quizLive.asked} câu, nhưng mỗi bài ở đây tối đa ${quizLive.want} câu. Phần còn lại bạn làm thêm ở trang Luyện tập.`, `The task says ${quizLive.asked} questions, but one quiz here holds at most ${quizLive.want}. Do the rest on the Practice page.`)}
            </p>
          )}
          {current === "quiz" &&
            (results ? (
              <div className="max-w-2xl space-y-4">
                <QuizSummary
                  results={results}
                  unsaved={!!unsaved.end_of_session}
                  goal={quizLive?.goal}
                  onReread={() => {
                    setReviewTask(task.id); // a finished card hides the lesson until asked
                    goTo("study");
                  }}
                />
                {logged ? (
                  <p className="text-sm text-ink-500">{saving ? tr("Đang lưu kết quả…", "Saving results…") : notSaved ? tr("Buổi học đã xong, còn kết quả bài luyện chưa lưu.", "Session done, but the quiz results are not saved yet.") : tr("Buổi học đã xong. Kết quả được tính vào báo cáo tuần.", "Session done. The result counts towards the weekly report.")}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button type="button" className="btn-primary" onClick={() => goTo("log")}>
                      {tr("Ghi nhật ký", "Log")}
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </button>
                    <span className="text-sm text-ink-500">{tr("Còn bước ghi nhật ký để xong buổi học.", "Write the study log to finish the session.")}</span>
                  </div>
                )}
              </div>
            ) : (
              <div>
                {outside ? (
                  <div className="card p-5">
                    <p className="font-semibold text-ink-900">{tr("Chưa thấy nội dung này trong tài liệu của môn", "The course materials do not cover this topic")}</p>
                    <p className="mt-2 text-sm text-ink-700">
                      {tr(`Chưa có câu hỏi nào về “${task.title}”. Bạn có thể thêm tài liệu về chủ đề này, hoặc luyện câu của các bài khác trong môn.`, `There are no questions about “${task.title}” yet. You can add materials on this topic, or practise questions from other lessons of the course.`)}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <Link href="/mon-hoc" className="btn-primary">
                        {tr("Thêm tài liệu", "Add materials")}
                      </Link>
                      <button type="button" className="btn-ghost text-sm" onClick={() => setAsIs(task.id)}>
                        {tr(`Luyện ${quizCount} câu của bài khác`, `Practise ${quizCount} from other lessons`)}
                      </button>
                    </div>
                  </div>
                ) : chapterShort && quizLive && chapters ? (
                  <div className="card p-5">
                    <p className="font-semibold text-ink-900">{tr(`Đề thi thử ${quizLive.want} câu`, `Mock test: ${quizLive.want} questions`)}</p>
                    <ChapterLine chapters={chapters} />
                    <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-ink-900">
                      {tr(
                        `Có ${inHand}/${quizLive.want} câu. AI cần soạn thêm ${(quizLive.want ?? 0) - inHand} câu từ slide (tốn phí gọi AI, có thể phải chờ vài phút). Câu AI soạn chưa có người duyệt.`,
                        `${inHand}/${quizLive.want} questions ready. AI has to write ${(quizLive.want ?? 0) - inHand} more from the slides (uses paid AI and may take a few minutes). Nobody has reviewed AI questions.`,
                      )}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <button type="button" className="btn-primary" disabled={making} onClick={() => void makeQuiz()}>
                        {making ? tr("Đang soạn câu hỏi…", "Writing questions…") : tr(`Soạn thêm ${(quizLive.want ?? 0) - inHand} câu`, `Write ${(quizLive.want ?? 0) - inHand} more`)}
                      </button>
                      {quizCount > 0 && !making && (
                        <button type="button" className="btn-ghost text-sm" onClick={() => setAsIs(task.id)}>
                          {tr(`Làm ${quizCount} câu đang có`, `Start with ${quizCount}`)}
                        </button>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-ink-500">
                      {quizLive.goal && tr(`Đạt từ ${quizLive.goal.need}/${quizLive.goal.total}. `, `Pass mark ${quizLive.goal.need}/${quizLive.goal.total}. `)}
                      {tr("Câu của các chương được trộn lẫn.", "Questions of all chapters are mixed.")}
                    </p>
                  </div>
                ) : (real ? quizLive?.items ?? [] : quizItems).length === 0 ? (
                  <div>
                    <p className="text-sm text-ink-700">
                      {real && quizLive === null
                        ? tr("Đang tải câu hỏi…", "Loading questions…")
                        : quizLive?.queued
                          ? tr(`${quizLive.queued} câu của môn này đang chờ làm lại, sẽ được hỏi trước buổi học kế tiếp.`, `${quizLive.queued} questions of this course are waiting to be redone; they come before your next session.`)
                          : quizLive?.canGenerate
                          ? tr("Môn này chưa có câu hỏi luyện tập. AI có thể soạn câu hỏi từ tài liệu của nhiệm vụ này.", "This course has no practice questions yet. AI can write some from this task's materials.")
                          : tr("Môn này chưa có câu hỏi và chưa có tài liệu để soạn câu hỏi. Bạn đã xong buổi học hôm nay.", "This course has no questions and no materials to write them from. You are done for today.")}
                    </p>
                    {quizLive?.canGenerate && (
                      <button type="button" className="btn-primary mt-4" disabled={making} onClick={() => void makeQuiz()}>
                        {making ? tr("Đang soạn câu hỏi…", "Writing questions…") : tr("Tạo câu hỏi từ tài liệu", "Create questions from materials")}
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {chapters && startedTask !== task.id && <div className="mb-3"><ChapterLine chapters={chapters} /></div>}
                    {real && !chapters?.test && startedTask !== task.id && quizLive?.canGenerate && quizLive.want !== undefined && quizLive.items.length < quizLive.want && (
                      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-slate-50 px-4 py-3 text-sm text-ink-700">
                        <span>
                          {tr(`Mới có ${quizLive.items.length}/${quizLive.want} câu cho nhiệm vụ này. AI có thể soạn thêm ${quizLive.want - quizLive.items.length} câu từ tài liệu (nên bấm trước khi bắt đầu làm).`, `Only ${quizLive.items.length}/${quizLive.want} questions for this task so far. AI can write ${quizLive.want - quizLive.items.length} more from the materials (best before you start).`)}
                        </span>
                        <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={making} onClick={() => void makeQuiz()}>
                          {making ? tr("Đang soạn câu hỏi…", "Writing questions…") : tr("Soạn thêm", "Write more")}
                        </button>
                      </div>
                    )}
                    {real && startedTask !== task.id && quizLive?.focus && (
                      <p className="mb-3 text-sm text-ink-700">
                        {tr("Bám theo bài hôm nay:", "Following today's lesson:")} <span className="font-medium text-ink-900">{quizLive.focus.topics.join(", ")}</span>. {quizLive.focus.today} {tr("câu theo bài", "on the lesson")}
                        {quizLive.focus.earlier > 0 && tr(`, ${quizLive.focus.earlier} câu ôn lại các buổi trước`, `, ${quizLive.focus.earlier} reviewing earlier sessions`)}
                        {quizLive.focus.other > 0 && tr(`, ${quizLive.focus.other} câu khác của môn`, `, ${quizLive.focus.other} other course questions`)}.
                      </p>
                    )}
                    <QuizRunner
                      saveKey={quizKey(earlier ? "quiz.more" : "quiz")}
                      onStart={() => setStartedTask(task.id)}
                      items={real ? quizLive?.items ?? [] : quizItems}
                      onFinish={async (r) => {
                        setQuizResults(earlier ? [...earlier, ...r] : r);
                        setState((s) => ({ ...s, quiz: "done" }));
                        await saveQuiz("end_of_session", r);
                      }}
                    />
                  </>
                )}
              </div>
            ))}
        </section>

      </div>
      </div>
      {!focus && aside}
    </div>
  );
}

/** "Chương 1: 10 · Chương 2: 10" for a test (a chapter can have several documents), and the chapters that have no document. */
function ChapterLine({ chapters }: { chapters: NonNullable<Quiz["chapters"]> }) {
  const { tr } = useLang();
  const quota = new Map<number, number>();
  if (chapters.test) for (const c of chapters.list) quota.set(c.n, (quota.get(c.n) ?? 0) + c.quota);
  if (!quota.size && !chapters.missing.length) return null;
  return (
    <p className="mt-1 text-sm text-ink-500">
      {[...quota].map(([n, q]) => `${tr("Chương", "Chapter")} ${n}: ${q}`).join(" · ")}
      {quota.size > 0 && chapters.missing.length > 0 && " · "}
      {chapters.missing.length > 0 && <MissingChapters missing={chapters.missing} />}
      {!chapters.list.length && ` ${tr("Các câu dưới đây lấy từ tài liệu khác của môn.", "The questions below come from the course's other documents.")}`}
    </p>
  );
}

function MissingChapters({ missing }: { missing: number[] }) {
  const { tr } = useLang();
  return (
    <>
      {tr(`Chương ${missing.join(", ")} chưa có tài liệu`, `No document for chapter ${missing.join(", ")}`)}{" "}
      <Link href="/mon-hoc" className="font-semibold text-indigo-600 hover:underline">
        {tr("Tải lên", "Upload")}
      </Link>
    </>
  );
}

/** SES-07 soft block: the redo can be skipped for today, but only with a reason. */
function SkipRetest({ onSkip, onCancel }: { onSkip: (reason: string) => Promise<boolean>; onCancel: () => void }) {
  const { tr } = useLang();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-5 rounded-lg border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSkip(reason.trim());
        setBusy(false);
      }}
    >
      <label className="block text-sm font-semibold text-ink-700" htmlFor="skip-reason">
        {tr("Lý do bỏ qua (bắt buộc)", "Reason for skipping (required)")}
      </label>
      <textarea
        id="skip-reason"
        className="mt-1.5 w-full rounded-lg border border-line-strong px-3 py-2 text-[15px] focus:border-indigo-600 focus:outline-none"
        rows={2}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={tr("Ví dụ: hôm nay chỉ có 20 phút, ưu tiên bài mới", "E.g. only 20 minutes today, new material first")}
      />
      <p className="mt-1 text-xs text-ink-500">{tr("Các câu vẫn nằm trong hàng đợi và sẽ được hỏi lại từ buổi sau.", "The questions stay in the queue and come back from the next session.")}</p>
      <div className="mt-3 flex gap-2">
        <button type="submit" className="btn-primary" disabled={busy || reason.trim().length < 5}>
          {tr("Bỏ qua hôm nay", "Skip for today")}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          {tr("Huỷ", "Cancel")}
        </button>
      </div>
    </form>
  );
}
