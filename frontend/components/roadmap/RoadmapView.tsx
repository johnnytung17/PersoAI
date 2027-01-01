"use client";

import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, Loader2, Sparkles, Target, XCircle } from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";
import { OfflineState } from "@/components/ui/OfflineState";
import { useCourseChoice, type CourseInfo } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

type Direction = { id: string; name: string; focus: string; prereq: string; load: string; perWeek: number; feasible: boolean; why: string; risk: string };
type Rule = { id: string; label: string; ok: boolean; warn?: boolean; detail: string };
type Milestone = { week: number; range: string; topic: string; minutes: number; output: string; check: string; state: "done" | "current" | "next" | "behind" };
type RoadmapDto = { id: number; version: number; status: string; directionIndex: number | null; rules: Rule[]; milestones: Milestone[] };
type GoalDto = { id: number; courseId: string; courseName: string; output: string; deadline: string; overdue: boolean; weeks: number; budget: number };
type Data = { goal: GoalDto | null; directions?: { sessionId: number; items: Direction[] } | null; active?: RoadmapDto | null; draft?: RoadmapDto | null };

// Study direction → roadmap (UC-05, UC-06): Claude proposes directions and milestones from the profile, the goal and the documents;
// choose exactly 1 direction; the roadmap passes R1–R6 (checked in code) and is saved as active only on confirmation.
export function RoadmapView() {
  const { tr } = useLang();
  const { ready, setup, complete } = useDemo();
  const { courses, courseId, setCourseId, reload } = useCourseChoice();
  if (!ready) return null;
  if (!setup.survey || !setup.course)
    return (
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title={!setup.survey ? tr("Cần hồ sơ học tập trước", "A learning profile comes first") : tr("Cần mục tiêu môn và tài liệu trước", "A course goal and materials come first")}
        text={tr("Hướng học được đề xuất từ hồ sơ (quỹ giờ, điểm yếu) và mục tiêu môn (hạn chót); nội dung môn lấy từ tài liệu đã lập chỉ mục.", "Directions are proposed from your profile (weekly hours, weak points) and course goal (deadline); course content comes from indexed materials.")}
        href={!setup.survey ? "/khao-sat" : "/mon-hoc"}
        action={!setup.survey ? tr("Làm khảo sát", "Take the survey") : tr("Thêm môn học", "Add a course")}
      />
    );
  if (courses === undefined) return null;
  if (courses === null) return <OfflineState onRetry={reload} />;
  const withGoal = courses.filter((c) => c.goals > 0);
  return (
    <div className="space-y-4">
      {withGoal.length > 1 && <CourseChips courses={withGoal} courseId={courseId} onPick={setCourseId} />}
      <RoadmapBody key={courseId} courseId={courseId} onConfirmed={() => complete("roadmap")} />
    </div>
  );
}

function CourseChips({ courses, courseId, onPick }: { courses: CourseInfo[]; courseId: string; onPick: (id: string) => void }) {
  const { lang, tr } = useLang();
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr("Chọn môn học", "Choose a course")}>
      {courses.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={c.id === courseId}
          onClick={() => onPick(c.id)}
          className={`focus-ring rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
            c.id === courseId ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"
          }`}
        >
          {c.code}
          <span className="ml-2 font-normal text-ink-500">{serverText(c.name, lang)}</span>
        </button>
      ))}
    </div>
  );
}

function RoadmapBody({ courseId, onConfirmed }: { courseId: string; onConfirmed: () => void }) {
  const { lang, tr } = useLang();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "directions" | "drafting" | "confirming">(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [changeDir, setChangeDir] = useState(false);
  // DIR-01: questions the server asks before proposing directions (≤ 3, only for what the profile lacks).
  const [questions, setQuestions] = useState<{ key: string; question: string }[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const apply = useCallback((d: Data) => {
    setData(d);
    setPicked(d.draft?.directionIndex ?? d.active?.directionIndex ?? null);
  }, []);

  const load = useCallback(async () => {
    const { data: d, error } = await apiOrError<Data>(`/roadmap/current?course=${encodeURIComponent(courseId)}`);
    if (!d) return setLoadError(error ?? tr("Không tải được lộ trình.", "Could not load the roadmap."));
    setLoadError(null);
    apply(d);
  }, [courseId, apply]);

  useEffect(() => {
    void load();
  }, [load]);

  async function propose() {
    setBusy("directions");
    const { data: r, error } = await apiOrError<{ sessionId: number | null; questions?: { key: string; question: string }[] }>(
      `/roadmap/directions?course=${encodeURIComponent(courseId)}`,
      { method: "POST", body: questions ? { answers } : {} },
    );
    if (!r) {
      setBusy(null);
      return toast.show(error ?? tr("Chưa đề xuất được hướng học.", "Could not propose directions."));
    }
    if (r.sessionId === null && r.questions?.length) {
      setBusy(null);
      setQuestions(r.questions);
      return toast.show(tr("Trả lời vài câu ngắn để PersoAI đề xuất hướng học phù hợp hơn.", "Answer a few short questions so PersoAI can propose better directions."));
    }
    setQuestions(null);
    await load();
    setBusy(null);
    toast.show(tr("PersoAI đã đề xuất các hướng học. Chọn đúng một hướng.", "PersoAI proposed some directions. Choose exactly one."));
  }

  async function draft() {
    if (!data?.directions || picked === null) return;
    setBusy("drafting");
    const { data: d, error } = await apiOrError<Data>("/roadmap/draft", { method: "POST", body: { sessionId: data.directions.sessionId, index: picked } });
    setBusy(null);
    if (!d) return toast.show(error ?? tr("Chưa soạn được lộ trình.", "Could not draft the roadmap."));
    apply(d);
    setChangeDir(false); // the direction is chosen: close the picker and show the draft
  }

  async function confirm() {
    if (!data?.draft) return;
    setBusy("confirming");
    const { data: d, error } = await apiOrError<Data>(`/roadmap/${data.draft.id}/confirm`, { method: "POST" });
    setBusy(null);
    if (!d) return toast.show(error ?? tr("Chưa lưu được lộ trình.", "Could not save the roadmap."));
    apply(d);
    onConfirmed();
    const v = d.active?.version ?? 1;
    toast.show(v === 1 ? tr("Đã lưu lộ trình phiên bản 1", "Roadmap version 1 saved") : tr(`Đã lưu lộ trình phiên bản ${v}; bản trước được giữ lại`, `Roadmap version ${v} saved; the previous one is kept`));
  }

  async function discard() {
    if (!data?.draft) return;
    const { data: d, error } = await apiOrError<Data>(`/roadmap/${data.draft.id}/discard`, { method: "POST" });
    if (!d) return toast.show(error ?? tr("Chưa bỏ được bản nháp.", "Could not discard the draft."));
    apply(d);
  }

  if (loadError) return <OfflineState onRetry={load} message={loadError} />;
  if (!data) return <p className="text-sm text-ink-500">{tr("Đang tải lộ trình…", "Loading the roadmap…")}</p>;
  if (!data.goal)
    return (
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title={tr("Môn này chưa có mục tiêu", "This course has no goal yet")}
        text={tr("Lộ trình đi từ hôm nay tới hạn chót của mục tiêu. Hãy thêm mục tiêu cho môn này trước.", "A roadmap runs from today to the goal's deadline. Add a goal for this course first.")}
        href="/mon-hoc"
        action={tr("Thêm mục tiêu", "Add a goal")}
      />
    );

  const { goal } = data;
  const dirs = data.directions?.items ?? [];
  const active = data.active ?? null;
  const pending = data.draft ?? null;
  const shown = pending ?? active;
  const baseIdx = pending ? pending.directionIndex : (active?.directionIndex ?? null);
  const changed = picked !== null && picked !== baseIdx;
  const pickedDir = picked !== null ? dirs[picked] : undefined;
  // Once a roadmap exists (draft or saved) the direction picker closes; "Đổi hướng học" opens it again.
  const collapsed = !!shown && !changeDir;
  const chosenDir = baseIdx !== null && baseIdx !== undefined ? dirs[baseIdx] : undefined;
  const rules = shown?.rules ?? [];
  const blocking = rules.filter((r) => !r.ok && !r.warn).length;

  return (
    <div className="space-y-4">
      {/* One summary block: goal, chosen direction, week progress and the single next action. */}
      <section aria-labelledby="goal-heading" className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1">
            <h2 id="goal-heading" className="text-lg font-semibold leading-snug text-ink-900">
              {goal.output}
              {pending && <span className="pill ml-2 bg-amber-50 align-middle text-amber-800">{tr("Bản nháp", "Draft")}</span>}
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              {serverText(goal.courseName, lang)} · {tr("Hạn", "Due")} {goal.deadline} · {goal.budget} {tr("phút/tuần", "min/week")}
              {collapsed && (
                <>
                  {" · "}
                  {chosenDir?.name ?? tr("Đã chọn hướng học", "Direction chosen")}{" "}
                  <button
                    type="button"
                    className="focus-ring inline-flex min-h-[28px] items-center rounded font-semibold text-indigo-600 hover:underline disabled:opacity-50"
                    onClick={() => setChangeDir(true)}
                    disabled={busy !== null || goal.overdue}
                  >
                    {tr("Đổi hướng", "Change")}
                  </button>
                </>
              )}
            </p>
          </div>
          {pending ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary" onClick={discard} disabled={busy !== null}>
                {tr("Bỏ bản nháp", "Discard draft")}
              </button>
              <button type="button" className="btn-primary" onClick={confirm} disabled={blocking > 0 || busy !== null}>
                {busy === "confirming" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {tr("Xác nhận lộ trình", "Confirm roadmap")}
              </button>
            </div>
          ) : (
            active && (
              <Link href="/ke-hoach" className="btn-primary">
                {tr("Soạn kế hoạch tuần", "Draft weekly plan")}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            )
          )}
        </div>
        {shown && <WeekProgress milestones={shown.milestones} />}
      </section>

      {goal.overdue && (
        <p className="rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-ink-900" role="status">
          {tr("Hạn chót của mục tiêu này đã qua. Hãy thêm mục tiêu mới ở trang Môn học để lập lộ trình.", "This goal's deadline has passed. Add a new goal on the Courses page to build a roadmap.")}
        </p>
      )}

      <section aria-labelledby="dir-heading" className={collapsed ? "hidden" : undefined}>
        {collapsed ? null : (
        <>
        <div className="mb-3">
          <h2 id="dir-heading" className="text-lg font-semibold text-ink-900">
            {tr("Hướng học", "Study direction")}
          </h2>
        </div>
        {dirs.length === 0 && questions ? (
          <form
            className="card space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void propose();
            }}
          >
            <p className="text-sm font-semibold text-ink-900">{tr(`Hồ sơ còn thiếu ${questions.length} thông tin. Câu trả lời chỉ dùng cho lần đề xuất này.`, `Your profile is missing ${questions.length} details. The answers are used for this proposal only.`)}</p>
            {questions.map((q) => (
              <label key={q.key} className="block text-sm">
                <span className="font-semibold text-ink-700">{q.question}</span>
                <input
                  className="mt-1.5 w-full rounded-lg border border-line-strong px-3 py-2 text-[15px] focus:border-indigo-600 focus:outline-none"
                  value={answers[q.key] ?? ""}
                  required
                  maxLength={300}
                  onChange={(e) => setAnswers((a) => ({ ...a, [q.key]: e.target.value }))}
                />
              </label>
            ))}
            <button type="submit" className="btn-primary" disabled={busy !== null || questions.some((q) => !answers[q.key]?.trim())}>
              {busy === "directions" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
              {busy === "directions" ? tr("Đang đề xuất…", "Proposing…") : tr("Gửi và đề xuất hướng học", "Send and propose directions")}
            </button>
          </form>
        ) : dirs.length === 0 ? (
          <div className="card flex flex-wrap items-center gap-4 p-5">
            <span className="min-w-[220px] flex-1 text-sm text-ink-700">{tr("Mất khoảng 10–20 giây. Chưa có gì được lưu cho đến khi bạn xác nhận lộ trình.", "Takes about 10–20 seconds. Nothing is saved until you confirm a roadmap.")}</span>
            <button type="button" className="btn-primary" onClick={propose} disabled={busy !== null || goal.overdue}>
              {busy === "directions" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
              {busy === "directions" ? tr("Đang đề xuất…", "Proposing…") : tr("Đề xuất hướng học", "Propose directions")}
            </button>
          </div>
        ) : (
          <fieldset>
            <legend className="sr-only">{tr("Chọn hướng học", "Choose a direction")}</legend>
            <div className="grid gap-3 md:grid-cols-3">
              {dirs.map((d, i) => {
                const selected = picked === i;
                return (
                  <div key={d.id} className={`flex flex-col rounded-lg border bg-white ${selected ? "border-indigo-600 ring-1 ring-indigo-600" : "border-line"}`}>
                    <label className="block flex-1 cursor-pointer rounded-lg p-4 focus-within:ring-2 focus-within:ring-indigo-600">
                      <input type="radio" name="direction" value={d.id} checked={selected} onChange={() => setPicked(i)} className="sr-only" />
                      <span className="flex items-start justify-between gap-2">
                        <span className="text-base font-semibold text-ink-900">{d.name}</span>
                        <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-indigo-600" : "border-line-strong"}`} aria-hidden>
                          {selected && <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />}
                        </span>
                      </span>
                      <span className="mt-1 block text-sm text-ink-500">{d.focus}</span>
                      <span className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                        <span className={d.perWeek > goal.budget ? "text-rose-700" : "text-ink-900"}>{serverText(d.load, lang)}</span>
                        {d.feasible ? (
                          <span className="pill bg-emerald-50 text-emerald-700">{tr("Khả thi", "Feasible")}</span>
                        ) : (
                          <span className="pill bg-rose-50 text-rose-700">{tr("Vượt quỹ giờ", "Over budget")}</span>
                        )}
                        {active?.directionIndex === i && <span className="pill bg-indigo-50 text-indigo-700">{tr("Đang theo", "Current")}</span>}
                      </span>
                    </label>
                    <details className="px-4 pb-3 text-sm">
                      <summary className="focus-ring cursor-pointer rounded text-ink-500">{tr("Chi tiết", "Details")}</summary>
                      <div className="mt-2 space-y-1.5 text-ink-700">
                        <p>
                          <span className="text-ink-500">{tr("Tiên quyết:", "Prerequisites:")}</span> {serverText(d.prereq, lang)}
                        </p>
                        <p>{d.why}</p>
                        <p>
                          <span className="text-ink-500">{tr("Rủi ro:", "Risk:")}</span> {d.risk}
                        </p>
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          </fieldset>
        )}
        {dirs.length > 0 && picked === null && !shown && <p className="mt-3 text-sm text-ink-500">{tr("Chọn đúng một hướng để soạn lộ trình.", "Choose exactly one direction to draft the roadmap.")}</p>}
        {changed && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm">
            <span className="min-w-[220px] flex-1 text-ink-900">
              {pickedDir && !pickedDir.feasible
                ? tr(`Hướng này cần ${pickedDir.perWeek} phút mỗi tuần, vượt quỹ giờ ${goal.budget} phút. Hãy chọn hướng khả thi hoặc tăng quỹ giờ trong hồ sơ.`, `This direction needs ${pickedDir.perWeek} minutes a week, over your ${goal.budget}. Choose a feasible one or raise the hours in your profile.`)
                : !shown
                  ? tr("Chỉ lưu khi bạn xác nhận.", "Saved only when you confirm.")
                  : tr("Lộ trình hiện tại vẫn giữ đến khi bạn xác nhận bản mới.", "The current roadmap stays until you confirm the new one.")}
            </span>
            <button type="button" className="btn-primary" onClick={draft} disabled={busy !== null || !pickedDir?.feasible}>
              {busy === "drafting" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy === "drafting" ? tr("Đang soạn…", "Drafting…") : tr("Soạn lộ trình mới", "Draft new roadmap")}
            </button>
          </div>
        )}
        {shown && (
          <button type="button" className="btn-ghost mt-4" onClick={() => setChangeDir(false)} disabled={busy !== null}>
            {tr("Thu gọn, giữ hướng hiện tại", "Close, keep the current direction")}
          </button>
        )}
        </>
        )}
      </section>

      {shown && (
        // Keyed by roadmap id so opened rows and "show all" reset for another version.
        <Fragment key={shown.id}>
          <Milestones milestones={shown.milestones} />
          <RuleChecks rules={rules} />
        </Fragment>
      )}
    </div>
  );
}

function WeekProgress({ milestones }: { milestones: Milestone[] }) {
  const { tr } = useLang();
  const total = milestones.length;
  const at = milestones.findIndex((m) => m.state === "current");
  const reached = at >= 0 ? at + 1 : milestones.filter((m) => m.state !== "next").length;
  const label = at >= 0 ? tr(`Tuần ${milestones[at].week}/${total}`, `Week ${milestones[at].week}/${total}`) : tr(`${total} tuần`, `${total} weeks`);
  return (
    <div className="mt-3">
      <div className="flex gap-1" role="img" aria-label={label}>
        {milestones.map((m, i) => (
          <span key={m.week} className={`h-1.5 flex-1 rounded-full ${m.state === "behind" ? "bg-rose-500" : i < reached ? "bg-indigo-600" : "bg-slate-200"}`} />
        ))}
      </div>
      <p className="mt-1.5 text-xs text-ink-500">{label}</p>
    </div>
  );
}

// One row per week; only the current (or late) week starts open, weeks further ahead stay behind a button.
function Milestones({ milestones }: { milestones: Milestone[] }) {
  const { lang, tr } = useLang();
  const [all, setAll] = useState(false);
  const current = milestones.findIndex((m) => m.state === "current");
  const openAt = current >= 0 ? current : 0;
  const limit = openAt + 3;
  // Hiding a single row saves nothing, so fold only when at least two weeks would be hidden.
  const folded = !all && milestones.length > limit + 1;
  const visible = folded ? milestones.filter((m, i) => i < limit || m.state === "behind") : milestones;

  return (
    <section aria-label={tr("Cột mốc theo tuần", "Weekly milestones")} className="card divide-y divide-line overflow-hidden">
      {visible.map((m) => {
        const isCurrent = m.state === "current";
        return (
          <details key={m.week} className="group" open={m === milestones[openAt] || m.state === "behind"}>
            <summary
              className={`focus-ring flex cursor-pointer list-none items-center gap-3 border-l-4 px-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden ${
                isCurrent ? "border-indigo-600" : "border-transparent"
              }`}
            >
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                  m.state === "done" ? "bg-emerald-50 text-emerald-700" : isCurrent ? "border-2 border-indigo-600 text-indigo-700" : "border border-line-strong text-ink-500"
                }`}
              >
                {m.state === "done" ? <Check className="h-3.5 w-3.5" aria-label={tr(`Tuần ${m.week} đã xong`, `Week ${m.week} done`)} /> : m.week}
              </span>
              <span className={`w-16 shrink-0 ${isCurrent ? "font-semibold text-indigo-700" : "text-ink-500"}`}>{isCurrent ? tr("Tuần này", "This week") : tr(`Tuần ${m.week}`, `Week ${m.week}`)}</span>
              <span className={`min-w-0 flex-1 text-ink-900 ${isCurrent ? "font-semibold" : ""}`}>{serverText(m.topic, lang)}</span>
              {m.state === "behind" && <span className="pill bg-rose-50 text-rose-700">{tr("Chậm", "Behind")}</span>}
              <ChevronDown className="h-4 w-4 shrink-0 text-ink-500 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-1 pb-3 pl-[52px] pr-4 text-sm text-ink-700">
              <p className="text-ink-500">
                {m.range} · {m.minutes} {tr("phút", "min")}
              </p>
              <p>
                <span className="text-ink-500">{tr("Cần làm được:", "You should be able to:")}</span> {serverText(m.output, lang)}
              </p>
              <p>
                <span className="text-ink-500">{tr("Kiểm tra:", "Check:")}</span> {serverText(m.check, lang)}
              </p>
            </div>
          </details>
        );
      })}
      {folded && (
        <button type="button" className="focus-ring block w-full px-4 py-2.5 text-left text-sm font-semibold text-indigo-600 hover:bg-indigo-50" onClick={() => setAll(true)}>
          {tr(`Xem thêm ${milestones.length - visible.length} tuần`, `Show ${milestones.length - visible.length} more weeks`)}
        </button>
      )}
    </section>
  );
}

// R1–R6 fold into one line; the list opens by itself when something failed or warns.
function RuleChecks({ rules }: { rules: Rule[] }) {
  const { lang, tr } = useLang();
  if (rules.length === 0) return null;
  const passed = rules.filter((r) => r.ok).length;
  const blocking = rules.filter((r) => !r.ok && !r.warn).length;
  const clean = passed === rules.length;
  return (
    <details className="text-sm" open={!clean}>
      <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 rounded py-1 text-ink-500 [&::-webkit-details-marker]:hidden">
        {clean ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
        ) : blocking > 0 ? (
          <XCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
        )}
        <span>
          {tr(`Lộ trình đạt ${passed}/${rules.length} kiểm tra`, `Roadmap passes ${passed}/${rules.length} checks`)} · <span className="font-semibold text-indigo-600">{tr("Chi tiết", "Details")}</span>
        </span>
      </summary>
      <ul className="card mt-2 grid gap-3 p-4 sm:grid-cols-2">
        {rules.map((r) => (
          <li key={r.id} className="flex items-start gap-2.5">
            {r.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label={tr("Đạt", "Passed")} />
            ) : r.warn ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-label={tr("Cảnh báo", "Warning")} />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-label={tr("Không đạt", "Failed")} />
            )}
            <span>
              <span className="font-semibold text-ink-900">
                {r.id} {serverText(r.label, lang)}
              </span>
              <span className="block text-ink-500">{serverText(r.detail, lang)}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
