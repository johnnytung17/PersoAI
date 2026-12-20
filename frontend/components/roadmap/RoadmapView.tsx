"use client";

import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Loader2, Sparkles, Target, XCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";
import { useCourseChoice, type CourseInfo } from "@/lib/courses";
import { useDemo } from "@/lib/demo";

type Direction = { id: string; name: string; focus: string; prereq: string; load: string; perWeek: number; feasible: boolean; why: string; risk: string };
type Rule = { id: string; label: string; ok: boolean; warn?: boolean; detail: string };
type Milestone = { week: number; range: string; topic: string; minutes: number; output: string; check: string; state: "done" | "current" | "next" | "behind" };
type RoadmapDto = { id: number; version: number; status: string; directionIndex: number | null; rules: Rule[]; milestones: Milestone[] };
type GoalDto = { id: number; courseId: string; courseName: string; output: string; deadline: string; overdue: boolean; weeks: number; budget: number };
type Data = { goal: GoalDto | null; directions?: { sessionId: number; items: Direction[] } | null; active?: RoadmapDto | null; draft?: RoadmapDto | null };

const stateStyle = {
  done: { label: "Đã xong", cls: "bg-emerald-50 text-emerald-700" },
  current: { label: "Tuần này", cls: "bg-indigo-600 text-white" },
  next: { label: "Sắp tới", cls: "bg-slate-100 text-ink-500" },
  behind: { label: "Chậm", cls: "bg-rose-50 text-rose-700" },
} as const;

// Study direction → roadmap (UC-05, UC-06): Claude proposes directions and milestones from the profile, the goal and the documents;
// choose exactly 1 direction; the roadmap passes R1–R6 (checked in code) and is saved as active only on confirmation.
export function RoadmapView() {
  const { ready, setup, complete } = useDemo();
  const { courses, courseId, setCourseId } = useCourseChoice();
  if (!ready) return null;
  if (!setup.survey || !setup.course)
    return (
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title={!setup.survey ? "Cần hồ sơ học tập trước" : "Cần mục tiêu môn và tài liệu trước"}
        text="Hướng học được đề xuất từ hồ sơ (quỹ giờ, điểm yếu) và mục tiêu môn (hạn chót); nội dung môn lấy từ tài liệu đã lập chỉ mục."
        href={!setup.survey ? "/khao-sat" : "/mon-hoc"}
        action={!setup.survey ? "Làm khảo sát" : "Thêm môn học"}
      />
    );
  if (courses === undefined) return null;
  const withGoal = (courses ?? []).filter((c) => c.goals > 0);
  return (
    <div className="space-y-8">
      {withGoal.length > 1 && <CourseChips courses={withGoal} courseId={courseId} onPick={setCourseId} />}
      <RoadmapBody key={courseId} courseId={courseId} onConfirmed={() => complete("roadmap")} />
    </div>
  );
}

function CourseChips({ courses, courseId, onPick }: { courses: CourseInfo[]; courseId: string; onPick: (id: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chọn môn học">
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
          <span className="ml-2 font-normal text-ink-500">{c.name}</span>
        </button>
      ))}
    </div>
  );
}

function RoadmapBody({ courseId, onConfirmed }: { courseId: string; onConfirmed: () => void }) {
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
    if (!d) return setLoadError(error ?? "Không tải được lộ trình.");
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
      return toast.show(error ?? "Chưa đề xuất được hướng học.");
    }
    if (r.sessionId === null && r.questions?.length) {
      setBusy(null);
      setQuestions(r.questions);
      return toast.show("Trả lời vài câu ngắn để PersoAI đề xuất hướng học phù hợp hơn.");
    }
    setQuestions(null);
    await load();
    setBusy(null);
    toast.show("PersoAI đã đề xuất các hướng học. Chọn đúng một hướng.");
  }

  async function draft() {
    if (!data?.directions || picked === null) return;
    setBusy("drafting");
    const { data: d, error } = await apiOrError<Data>("/roadmap/draft", { method: "POST", body: { sessionId: data.directions.sessionId, index: picked } });
    setBusy(null);
    if (!d) return toast.show(error ?? "Chưa soạn được lộ trình.");
    apply(d);
    setChangeDir(false); // the direction is chosen: close the picker and show the draft
  }

  async function confirm() {
    if (!data?.draft) return;
    setBusy("confirming");
    const { data: d, error } = await apiOrError<Data>(`/roadmap/${data.draft.id}/confirm`, { method: "POST" });
    setBusy(null);
    if (!d) return toast.show(error ?? "Chưa lưu được lộ trình.");
    apply(d);
    onConfirmed();
    const v = d.active?.version ?? 1;
    toast.show(v === 1 ? "Đã lưu lộ trình phiên bản 1" : `Đã lưu lộ trình phiên bản ${v}; bản trước được giữ lại`);
  }

  async function discard() {
    if (!data?.draft) return;
    const { data: d, error } = await apiOrError<Data>(`/roadmap/${data.draft.id}/discard`, { method: "POST" });
    if (!d) return toast.show(error ?? "Chưa bỏ được bản nháp.");
    apply(d);
  }

  if (loadError)
    return (
      <div className="card p-6 text-sm text-ink-700" role="alert">
        <p>{loadError}</p>
        <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>
          Thử lại
        </button>
      </div>
    );
  if (!data) return <p className="text-sm text-ink-500">Đang tải lộ trình…</p>;
  if (!data.goal)
    return (
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title="Môn này chưa có mục tiêu"
        text="Lộ trình đi từ hôm nay tới hạn chót của mục tiêu. Hãy thêm mục tiêu cho môn này trước."
        href="/mon-hoc"
        action="Thêm mục tiêu"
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
    <div className="space-y-10">
      {/* Goal and chosen direction sit side by side (stacked on narrow screens) once a direction is chosen. */}
      <div className={collapsed ? "grid items-stretch gap-3 lg:grid-cols-2" : ""}>
      <section aria-labelledby="goal-heading" className="card flex flex-col justify-center gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <p className="label-eyebrow">Mục tiêu môn · {goal.courseName}</p>
          <h2 id="goal-heading" className="mt-1 text-lg font-semibold leading-snug text-ink-900 sm:text-xl">
            {goal.output}
          </h2>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div>
            <dt className="text-ink-500">Hạn chót</dt>
            <dd className="font-semibold text-ink-900">{goal.deadline}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Chân trời</dt>
            <dd className="font-semibold text-ink-900">{goal.weeks} tuần</dd>
          </div>
          <div>
            <dt className="text-ink-500">Quỹ giờ</dt>
            <dd className="font-semibold text-ink-900">{goal.budget} phút/tuần</dd>
          </div>
          <div>
            <dt className="text-ink-500">Lộ trình</dt>
            <dd className="font-semibold text-ink-900">
              {shown ? `Phiên bản ${shown.version}` : "Chưa có"} {pending && <span className="pill ml-1 bg-amber-50 text-amber-800">Bản nháp</span>}
            </dd>
          </div>
        </dl>
      </section>
      {collapsed && (
        // A roadmap already exists, so the direction is chosen: keep only a short summary and a way to change it.
        <section aria-labelledby="dir-heading" className="card flex items-center gap-4 p-4 sm:p-5">
          <div className="min-w-0 flex-1">
            <p className="label-eyebrow" id="dir-heading">
              Hướng học đã chọn
            </p>
            <p className="mt-1 text-lg font-semibold leading-snug text-ink-900 sm:text-xl">{chosenDir?.name ?? "Hướng học đã chọn"}</p>
            {chosenDir && <p className="mt-1 text-sm text-ink-500">{chosenDir.focus}</p>}
          </div>
          <button type="button" className="btn-secondary shrink-0" onClick={() => setChangeDir(true)} disabled={busy !== null || goal.overdue}>
            Đổi hướng học
          </button>
        </section>
      )}
      </div>

      {goal.overdue && (
        <p className="rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-ink-900" role="status">
          Hạn chót của mục tiêu này đã qua. Hãy thêm mục tiêu mới ở trang Môn học để lập lộ trình.
        </p>
      )}

      <section aria-labelledby="dir-heading" className={collapsed ? "hidden" : undefined}>
        {collapsed ? null : (
        <>
        <div className="mb-4">
          <h2 id="dir-heading" className="text-xl font-semibold text-ink-900">
            Hướng học
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            {dirs.length > 0
              ? `PersoAI đề xuất ${dirs.length} hướng từ hồ sơ, mục tiêu và tài liệu của bạn. Chọn đúng một hướng rồi mới lập lộ trình.`
              : "PersoAI sẽ đề xuất vài hướng học dựa trên hồ sơ, mục tiêu và tài liệu bạn đã tải lên."}
          </p>
        </div>
        {dirs.length === 0 && questions ? (
          <form
            className="card space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void propose();
            }}
          >
            <p className="text-sm font-semibold text-ink-900">Hồ sơ còn thiếu {questions.length} thông tin. Câu trả lời chỉ dùng cho lần đề xuất này.</p>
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
              {busy === "directions" ? "Đang đề xuất…" : "Gửi và đề xuất hướng học"}
            </button>
          </form>
        ) : dirs.length === 0 ? (
          <div className="card flex flex-wrap items-center gap-4 p-5">
            <span className="min-w-[220px] flex-1 text-sm text-ink-700">Mất khoảng 10–20 giây. Chưa có gì được lưu cho đến khi bạn xác nhận lộ trình.</span>
            <button type="button" className="btn-primary" onClick={propose} disabled={busy !== null || goal.overdue}>
              {busy === "directions" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
              {busy === "directions" ? "Đang đề xuất…" : "Đề xuất hướng học"}
            </button>
          </div>
        ) : (
          <fieldset>
            <legend className="sr-only">Chọn hướng học</legend>
            <div className="grid gap-4 md:grid-cols-3">
              {dirs.map((d, i) => {
                const selected = picked === i;
                return (
                  <label
                    key={d.id}
                    className={`relative flex cursor-pointer flex-col rounded-lg border bg-white p-5 transition-shadow focus-within:ring-2 focus-within:ring-indigo-600 hover:shadow-lift ${
                      selected ? "border-indigo-600 ring-1 ring-indigo-600" : "border-line"
                    }`}
                  >
                    <input type="radio" name="direction" value={d.id} checked={selected} onChange={() => setPicked(i)} className="sr-only" />
                    <div className="flex flex-wrap items-center gap-2">
                      {active?.directionIndex === i && <span className="pill bg-indigo-50 text-indigo-700">Đang theo</span>}
                      {d.feasible ? (
                        <span className="pill bg-emerald-50 text-emerald-700">Khả thi</span>
                      ) : (
                        <span className="pill bg-rose-50 text-rose-700">Vượt quỹ giờ</span>
                      )}
                    </div>
                    <h3 className="mt-3 text-lg font-semibold text-ink-900">{d.name}</h3>
                    <p className="mt-1 text-sm text-ink-700">{d.focus}</p>
                    <dl className="mt-4 space-y-1.5 text-sm">
                      <div className="flex gap-2">
                        <dt className="w-24 shrink-0 text-ink-500">Khối lượng</dt>
                        <dd className={`font-semibold ${d.perWeek > goal.budget ? "text-rose-700" : "text-ink-900"}`}>{d.load}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="w-24 shrink-0 text-ink-500">Tiên quyết</dt>
                        <dd className="text-ink-900">{d.prereq}</dd>
                      </div>
                    </dl>
                    <p className="mt-4 border-t border-line pt-3 text-sm text-ink-700">{d.why}</p>
                    <p className="mt-2 flex gap-1.5 text-xs text-ink-500">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                      Rủi ro: {d.risk}
                    </p>
                    <span
                      className={`absolute right-4 top-4 grid h-5 w-5 place-items-center rounded-full border-2 ${selected ? "border-indigo-600" : "border-line-strong"}`}
                      aria-hidden
                    >
                      {selected && <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        {dirs.length > 0 && picked === null && !shown && <p className="mt-4 text-sm text-ink-500">Chọn một thẻ để PersoAI soạn lộ trình theo hướng đó.</p>}
        {changed && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm">
            <span className="min-w-[220px] flex-1 text-ink-900">
              {pickedDir && !pickedDir.feasible
                ? `Hướng này cần ${pickedDir.perWeek} phút mỗi tuần, vượt quỹ giờ ${goal.budget} phút. Hãy chọn hướng khả thi hoặc tăng quỹ giờ trong hồ sơ.`
                : !shown
                  ? "Lộ trình sẽ được soạn theo hướng này, mỗi tuần một cột mốc tới hạn chót, rồi kiểm tra R1–R6. Chỉ lưu khi bạn xác nhận."
                  : "Bạn đã chọn hướng khác. Lộ trình mới sẽ được soạn và kiểm tra R1–R6; lộ trình hiện tại vẫn giữ đến khi bạn xác nhận."}
            </span>
            <button type="button" className="btn-primary" onClick={draft} disabled={busy !== null || !pickedDir?.feasible}>
              {busy === "drafting" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy === "drafting" ? "Đang soạn…" : "Soạn lộ trình mới"}
            </button>
          </div>
        )}
        {shown && (
          <button type="button" className="btn-ghost mt-4" onClick={() => setChangeDir(false)} disabled={busy !== null}>
            Thu gọn, giữ hướng hiện tại
          </button>
        )}
        </>
        )}
      </section>

      {shown && (
        <>
          <section aria-labelledby="ms-heading">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="ms-heading" className="text-xl font-semibold text-ink-900">
                  Cột mốc theo tuần
                </h2>
                <p className="mt-1 text-sm text-ink-500">Mỗi tuần một cột mốc; nhiệm vụ theo ngày chỉ được lập cho tuần kế tiếp.</p>
              </div>
            </div>
            <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {shown.milestones.map((m) => (
                <li key={m.week} className={`rounded-lg border p-4 ${m.state === "current" ? "border-indigo-600 bg-indigo-50/40" : "border-line bg-white"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-ink-500">
                      Tuần {m.week} · {m.range}
                    </p>
                    <span className={`pill ${stateStyle[m.state].cls}`}>{stateStyle[m.state].label}</span>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-ink-900">{m.topic}</h3>
                  <ul className="mt-3 space-y-1.5 text-sm text-ink-700">
                    <li className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4 shrink-0 text-ink-500" aria-hidden />
                      {m.minutes} phút
                    </li>
                    <li className="flex items-start gap-1.5">
                      <Target className="mt-0.5 h-4 w-4 shrink-0 text-ink-500" aria-hidden />
                      {m.output}
                    </li>
                    <li className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-500" aria-hidden />
                      {m.check}
                    </li>
                  </ul>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="rules-heading" className="card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="rules-heading" className="text-base font-semibold text-ink-900">
                Kiểm tra lộ trình R1–R6
              </h2>
              <span className="text-sm text-ink-500">{blocking === 0 ? "Mọi quy tắc chặn đều đạt" : `${blocking} quy tắc chặn chưa đạt`}</span>
            </div>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rules.map((r) => (
                <li key={r.id} className="flex items-start gap-2.5 text-sm">
                  {r.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Đạt" />
                  ) : r.warn ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-label="Cảnh báo" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-label="Không đạt" />
                  )}
                  <span>
                    <span className="font-semibold text-ink-900">
                      {r.id} {r.label}
                    </span>
                    <span className="block text-ink-500">{r.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            {pending && (
              <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                <button type="button" className="btn-secondary" onClick={discard} disabled={busy !== null}>
                  Bỏ bản nháp
                </button>
                <button type="button" className="btn-primary" onClick={confirm} disabled={blocking > 0 || busy !== null}>
                  {busy === "confirming" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  Xác nhận lộ trình
                </button>
              </div>
            )}
            {!pending && active && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <p className="min-w-[220px] flex-1 text-sm text-ink-700">Lộ trình đã lưu. Bước tiếp theo: soạn và xác nhận kế hoạch tuần.</p>
                <Link href="/ke-hoach" className="btn-primary">
                  Soạn kế hoạch tuần
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
