"use client";

import { ArrowRight, BarChart3, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FadeUp } from "@/components/ui/FadeUp";
import { Segmented } from "@/components/ui/Segmented";
import { reportNote, type Metric, type Suggestion, type TaskText, type WeeklyReport } from "@/lib/mock";
import { api, apiOrError } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDemo } from "@/lib/demo";
import { OfflineState } from "@/components/ui/OfflineState";
import { useCourseChoice } from "@/lib/courses";
import { WeekCharts } from "@/components/report/WeekCharts";
import { InsightsPanel, type Insights } from "@/components/insights/InsightsPanel";

/** A figure that needs attention keeps its colour; zero is good news and stays plain. */
const TONE: Record<Metric["tone"], string> = { indigo: "text-ink-900", cyan: "text-ink-900", rose: "text-rose-700", amber: "text-amber-800" };

/** Metric labels stay Vietnamese in the data; only what is shown is translated. */
const METRIC_TEXT: Record<string, Pair> = {
  "Nhiệm vụ hoàn thành": ["Nhiệm vụ xong", "Tasks done"],
  "Phút đã ghi / dự kiến": ["Phút đã học", "Minutes studied"],
  "Nhiệm vụ quá hạn": ["Quá hạn", "Overdue"],
  "Không có nhật ký": ["Thiếu nhật ký", "Missing logs"],
};

function TopicTable({ rows, retest }: { rows: TopicRow[]; retest?: { pending: number; cleared: number; escalated: number } }) {
  const { tr } = useLang();
  return (
    <section aria-labelledby="week-topic-heading" className="card overflow-hidden">
      <h2 id="week-topic-heading" className="px-5 pt-5 text-base font-semibold text-ink-900 sm:px-6">
        {tr("Bài luyện và Lab trong tuần", "Practice and Lab this week")}
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className="bg-muted text-ink-500">
            <tr>
              {[tr("Chủ đề", "Topic"), tr("Bài luyện", "Practice"), "Lab SQL"].map((h) => (
                <th key={h} scope="col" className="px-5 py-2.5 font-semibold sm:px-6">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.topic} className="border-t border-line">
                <th scope="row" className="px-5 py-3 font-semibold text-ink-900 sm:px-6">
                  {r.topic}
                </th>
                <td className="px-5 py-3 text-ink-700 sm:px-6">{r.quiz === "—" ? "—" : tr(`đúng ${r.quiz}`, `${r.quiz} correct`)}</td>
                <td className="px-5 py-3 text-ink-700 sm:px-6">{r.exercise === "—" ? "—" : tr(`đạt ${r.exercise}`, `${r.exercise} passed`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {retest && (
        <p className="border-t border-line px-5 py-3 text-sm text-ink-500 sm:px-6">
          {tr(`Hàng đợi làm lại: ${retest.pending} câu chờ · ${retest.cleared} đã làm lại đúng · ${retest.escalated} chuyển thành gợi ý ôn`, `Redo queue: ${retest.pending} pending · ${retest.cleared} redone correctly · ${retest.escalated} turned into review hints`)}
        </p>
      )}
    </section>
  );
}

/** The four figures of the week on one strip. */
function Figures({ metrics }: { metrics: Metric[] }) {
  const { tr } = useLang();
  return (
    <dl aria-label={tr("Số liệu tuần", "Week figures")} className="card grid grid-cols-2 gap-px overflow-hidden bg-line lg:grid-cols-4">
      {metrics.map((m) => {
        const [value, unit] = m.value.split(" ");
        const zero = value === "0" || value === "—";
        const tail = m.total ?? (value === "—" ? "" : m.tone === "rose" ? tr("nhiệm vụ", "tasks") : unit ? tr(unit, "days") : "");
        return (
          <div key={m.label} className="bg-white px-4 py-4 sm:px-6">
            <dt className="text-sm text-ink-500">{METRIC_TEXT[m.label] ? tr(...METRIC_TEXT[m.label]) : m.label}</dt>
            <dd className={`mt-1 text-2xl font-semibold leading-tight sm:text-[28px] ${zero ? "text-ink-900" : TONE[m.tone]}`}>
              {value}
              {tail && <span className={`text-[15px] font-medium text-ink-500 ${m.total ? "" : "ml-1.5"}`}>{tail}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

import type { Pair } from "@/lib/i18n";
import { useOnce } from "@/lib/hooks";
import { dayText, useLang } from "@/lib/i18n";

type Decision = "pending" | "accepted" | "dismissed";

function SuggestionCard({
  s,
  onDecide,
}: {
  s: Suggestion;
  onDecide?: (decision: "accepted" | "rejected") => Promise<{ ok: boolean; version?: number | null }>;
}) {
  const { lang, tr } = useLang();
  const initial: Decision = s.status === "accepted" ? "accepted" : s.status === "rejected" || s.status === "expired" ? "dismissed" : "pending";
  const [state, setState] = useState<Decision>(initial);
  const [newVersion, setNewVersion] = useState<number | null>(null);
  const taskText = (t: TaskText) => `${t.title} (${t.minutes} ${tr("phút", "min")}, ${t.date.slice(8, 10)}/${t.date.slice(5, 7)})`;

  async function decide(next: Decision) {
    if (onDecide) {
      const r = await onDecide(next === "accepted" ? "accepted" : "rejected");
      if (!r.ok) return;
      setNewVersion(r.version ?? null);
    }
    setState(next);
  }
  return (
    <li className="py-5">
      <h3 className={`text-[15px] font-semibold ${state === "dismissed" ? "text-ink-500" : "text-ink-900"}`}>{s.title}</h3>
      <p className="mt-1 text-sm text-ink-500">{s.reason}</p>
      {s.diff && (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm [overflow-wrap:anywhere]">
          {s.diff.from !== "—" && (
            <>
              <span className="text-ink-500 line-through">
                <span className="sr-only">{tr("Cũ: ", "Old: ")}</span>
                {s.diff.before ? taskText(s.diff.before) : dayText(s.diff.from, lang)}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-ink-500" aria-hidden />
            </>
          )}
          <span className="font-semibold text-ink-900">
            <span className={s.diff.from === "—" ? "" : "sr-only"}>{tr("Mới: ", "New: ")}</span>
            {s.diff.after ? taskText(s.diff.after) : dayText(s.diff.to, lang)}
          </span>
        </p>
      )}
      <div className="mt-3" aria-live="polite">
        {state === "pending" ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary min-h-[44px]" aria-label={tr(`Chấp nhận: ${s.title}`, `Accept: ${s.title}`)} onClick={() => void decide("accepted")}>
              {tr("Chấp nhận", "Accept")}
            </button>
            <button type="button" className="btn min-h-[44px] text-ink-500 hover:bg-slate-50" aria-label={tr(`Bỏ qua: ${s.title}`, `Dismiss: ${s.title}`)} onClick={() => void decide("dismissed")}>
              {tr("Bỏ qua", "Dismiss")}
            </button>
          </div>
        ) : state === "accepted" ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            {tr("Đã chấp nhận", "Accepted")}
            {newVersion ? tr(`, đã đưa vào bản nháp phiên bản ${newVersion}`, `, added to draft version ${newVersion}`) : tr(", đã đưa vào bản nháp kế hoạch", ", added to the plan draft")}
          </p>
        ) : (
          <p className="text-sm text-ink-500">{tr("Đã bỏ qua", "Dismissed")}</p>
        )}
      </div>
    </li>
  );
}

type ApiReport = {
  start: string;
  label: string;
  generated: boolean;
  logCount?: number;
  version?: number;
  snapshot?: {
    total: number;
    done: number;
    planned: number;
    logged: number;
    overdue: number;
    missingDays: number;
    logCount: number;
    quiz?: { topic: string; correct: number; total: number }[];
    exercises?: { topic: string; passed: number; attempted: number }[];
    retest?: { pending: number; cleared: number; escalated: number };
    daily?: { date: string; planned: number; logged: number }[];
  };
  narrative?: string | null;
  suggestions?: Suggestion[];
};

type TopicRow = { topic: string; quiz: string; exercise: string; retest: string };

/** Quiz and SQL practice of the week by topic, from the stored snapshot: "đúng X/Y", "đạt X/Y" (RPT-01, HND-08). */
function topicRows(s: ApiReport["snapshot"]): TopicRow[] {
  if (!s?.quiz && !s?.exercises) return [];
  const names = Array.from(new Set([...(s.quiz ?? []).map((q) => q.topic), ...(s.exercises ?? []).map((e) => e.topic)]));
  return names.map((topic) => {
    const q = s.quiz?.find((x) => x.topic === topic);
    const e = s.exercises?.find((x) => x.topic === topic);
    return { topic, quiz: q ? `${q.correct}/${q.total}` : "—", exercise: e ? `${e.passed}/${e.attempted}` : "—", retest: "" };
  });
}

/** Convert the SQL snapshot from NestJS into display data. */
function toWeekly(r: ApiReport, courseName: string): WeeklyReport {
  const s = r.snapshot;
  const has = !!s && s.logCount > 0;
  return {
    key: r.start,
    label: r.label,
    title: `Báo cáo tuần ${r.label} · ${courseName}`,
    logCount: s?.logCount ?? 0,
    metrics: [
      { label: "Nhiệm vụ hoàn thành", value: has ? String(s.done) : "—", total: has ? `/${s.total}` : undefined, ratio: has && s.total ? s.done / s.total : undefined, tone: "indigo" },
      { label: "Phút đã ghi / dự kiến", value: has ? String(s.logged) : "—", total: has ? `/${s.planned}` : undefined, ratio: has && s.planned ? Math.min(s.logged / s.planned, 1) : undefined, tone: "cyan" },
      { label: "Nhiệm vụ quá hạn", value: has ? String(s.overdue) : "—", tone: "rose" },
      { label: "Không có nhật ký", value: has ? `${s.missingDays} ngày` : "—", tone: "amber" },
    ],
    summary: r.narrative ?? null,
    suggestions: r.suggestions ?? [],
    topics: topicRows(s),
    retest: s?.retest,
    chart: s ? { total: s.total, done: s.done, overdue: s.overdue, daily: s.daily, quiz: s.quiz, exercises: s.exercises } : undefined,
    version: r.version,
  };
}

// The controls of the page and, on request, where the figures come from. The menu already names the page on wide screens;
// below lg it sits under "More" and the course picker is hidden there too, so title and course stay visible.
function ReportHeading({ courseName, children }: { courseName?: string; children?: React.ReactNode }) {
  const { tr } = useLang();
  const [open, setOpen] = useState(false);
  return (
    <div className={children ? undefined : "lg:sr-only"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-4">
        <div className="min-w-0 flex-1 lg:sr-only">
          <h1 className="page-title">{tr("Báo cáo tuần", "Weekly report")}</h1>
          {courseName && <p className="mt-0.5 text-sm text-ink-500 sm:text-[15px]">{courseName}</p>}
        </div>
        {children && (
          <button
            type="button"
            className="focus-ring grid h-8 w-8 shrink-0 place-items-center self-start rounded-full lg:order-last lg:self-center text-ink-500 hover:bg-indigo-50 hover:text-indigo-600"
            aria-label={tr("Số liệu này từ đâu", "Where these figures come from")}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <Info className="h-[18px] w-[18px]" aria-hidden />
          </button>
        )}
        {children}
      </div>
      {open && (
        <p className="mt-2 max-w-3xl text-sm text-ink-500">
          {tr("Số liệu 7 ngày tính từ nhật ký và lượt làm bài; AI chỉ diễn giải và đề xuất tối đa 3 thay đổi.", "The 7-day figures come from your study log and attempts; AI only explains them and suggests at most 3 changes.")} {tr(...reportNote)}.
        </p>
      )}
    </div>
  );
}

export function ReportView() {
  const { tr } = useLang();
  const { ready, setup, account } = useDemo();
  const { courses, courseId, reload } = useCourseChoice();
  if (!ready) return null;
  // RPT-02: no plan → "no active plan"; a plan but no logs → "not enough data".
  if (!setup.plan)
    return (
      <div className="space-y-5">
        <ReportHeading />
      <EmptyState
        icon={<BarChart3 className="h-8 w-8" />}
        title={tr("Không có kế hoạch hoạt động", "No active plan")}
        text={tr("Báo cáo tuần được tính từ nhật ký của các nhiệm vụ trong kế hoạch. Hoàn tất thiết lập để có kế hoạch tuần đầu tiên.", "Weekly reports are computed from the logs of planned tasks. Finish setup to get your first weekly plan.")}
        href="/"
        action={tr("Xem các bước thiết lập", "See setup steps")}
      />
      </div>
    );
  if (courses === undefined) return null;
  if (courses === null)
    return (
      <div className="space-y-5">
        <ReportHeading />
        <OfflineState onRetry={reload} />
      </div>
    );
  const courseName = courses.find((c) => c.id === courseId)?.name ?? "Cơ sở dữ liệu";
  return <ReportBody key={`${account}-${courseId}`} courseId={courseId} courseName={courseName} />;
}

function ReportBody({ courseId, courseName }: { courseId: string; courseName: string }) {
  const { tr } = useLang();
  const course = encodeURIComponent(courseId);
  const toast = useToast();
  const [list, setList] = useState<WeeklyReport[]>([]);
  const [status, setStatus] = useState<"loading" | "live" | "offline">("loading");
  const live = status === "live";
  const [weeks, setWeeks] = useState<{ start: string; label: string; current?: boolean }[]>([]);
  const [weekKey, setWeekKey] = useState("");
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generatedAt, setGeneratedAt] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<"summary" | "detail">("summary");
  const [insights, setInsights] = useState<Insights | null>(null);
  const once = useOnce();

  // Strengths and weaknesses over the last 28 days (advisor request #2); independent of the selected week.
  useEffect(() => {
    void api<Insights>(`/insights?course=${course}`).then(setInsights);
  }, [course]);

  // Week list (current week + earlier weeks since signup); the report of a week is read only when that week is chosen.
  const loadWeeks = useCallback(async () => {
    const w = await api<{ start: string; label: string; current?: boolean }[]>("/reports");
    if (!w || w.length === 0) return setStatus("offline");
    setWeeks(w);
    setList([]);
    setGeneratedAt({});
    setWeekKey(w[0].start);
    setStatus("live");
  }, []);
  useEffect(() => {
    void loadWeeks();
  }, [loadWeeks, course, courseName]);

  // Report read from PostgreSQL: figures computed in SQL at NestJS, not taken from the LLM.
  useEffect(() => {
    if (!live || list.some((r) => r.key === weekKey)) return;
    let alive = true;
    setLoadingWeek(true);
    void api<ApiReport>(`/reports/${weekKey}?course=${course}`).then((r) => {
      if (!alive) return;
      setLoadingWeek(false);
      if (!r) return setStatus("offline"); // not "no report yet": we do not know
      setList((l) => (l.some((x) => x.key === r.start) ? l : [...l, toWeekly(r, courseName)]));
      setGeneratedAt((g) => ({ ...g, [r.start]: r.generated }));
    });
    return () => {
      alive = false;
    };
  }, [live, weekKey, list, course, courseName]);

  if (status !== "live")
    return (
      <div className="space-y-5">
        <ReportHeading courseName={courseName} />
        {status === "offline" ? <OfflineState onRetry={loadWeeks} /> : <p className="text-sm text-ink-500">{tr("Đang tải báo cáo…", "Loading the report…")}</p>}
      </div>
    );

  const weekIdx = Math.max(weeks.findIndex((w) => w.start === weekKey), 0);
  const weekInfo = weeks[weekIdx];
  const report: WeeklyReport = list.find((r) => r.key === weekKey) ?? {
    key: weekKey,
    label: weekInfo.label,
    title: `Báo cáo tuần ${weekInfo.label} · ${courseName}`,
    logCount: 0,
    metrics: [],
    summary: null,
    suggestions: [],
  };
  const shown = generatedAt[report.key];
  const noData = report.logCount === 0;

  async function generate() {
    setGenerating(true);
    const { data: r, error } = await apiOrError<ApiReport>(`/reports/${report.key}/generate?course=${course}`, { method: "POST" });
    setGenerating(false);
    if (!r) return toast.fail(error ?? tr("Không tạo được báo cáo.", "Could not create the report."));
    const w = toWeekly(r, courseName);
    setList((l) => l.map((x) => (x.key === w.key ? w : x)));
    setGeneratedAt((g) => ({ ...g, [w.key]: true }));
    // RPT-04: each generation is a new version; earlier snapshots are kept.
    (w.logCount === 0 ? toast.note : toast.show)(w.logCount === 0 ? tr("Tuần này chưa có nhật ký nào, chưa đủ dữ liệu để báo cáo", "No study log this week, not enough data for a report") : tr(`Đã tạo báo cáo phiên bản ${w.version ?? 1} từ ${w.logCount} nhật ký học`, `Report version ${w.version ?? 1} created from ${w.logCount} study logs`));
  }

  async function decide(id: string, decision: "accepted" | "rejected") {
    const { data, error } = await apiOrError<{ status: string; newPlanVersion?: number | null }>(`/suggestions/${id}/decision`, {
      method: "POST",
      body: { decision },
    });
    if (error) {
      toast.fail(error);
      return { ok: false };
    }
    if (data?.status === "expired") {
      // RPT-03: the plan changed after the report, so this suggestion no longer applies.
      toast.fail(tr("Gợi ý đã hết hạn vì kế hoạch đã thay đổi sau khi tạo báo cáo. Hãy tạo lại báo cáo.", "This suggestion expired because the plan changed after the report. Create the report again."));
      return { ok: false };
    }
    return { ok: true, version: data?.newPlanVersion ?? null };
  }

  return (
    <div className="space-y-5">
      <ReportHeading courseName={courseName}>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:gap-3 lg:w-auto lg:flex-1">
            <div role="group" aria-label={tr("Chọn tuần", "Choose week")} className="flex min-w-0 flex-1 basis-56 items-center gap-1 rounded-lg border border-line-strong p-1 sm:flex-none sm:basis-auto">
              <button
                type="button"
                className="focus-ring grid h-8 w-8 place-items-center rounded text-ink-700 hover:bg-indigo-50 disabled:opacity-30"
                aria-label={tr("Tuần trước", "Previous week")}
                disabled={weekIdx >= weeks.length - 1}
                onClick={() => setWeekKey(weeks[weekIdx + 1].start)}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              <select
                aria-label={tr("Chọn tuần", "Choose week")}
                value={weekKey}
                onChange={(e) => setWeekKey(e.target.value)}
                className="focus-ring min-w-0 flex-1 truncate rounded sm:min-w-[9.5rem] bg-transparent px-1 sm:px-2 py-1.5 text-center text-sm font-semibold text-ink-900"
              >
                {weeks.map((w) => (
                  <option key={w.start} value={w.start}>
                    {w.label}
                    {w.current ? tr(" (tuần này)", " (this week)") : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="focus-ring grid h-8 w-8 place-items-center rounded text-ink-700 hover:bg-indigo-50 disabled:opacity-30"
                aria-label={tr("Tuần sau", "Next week")}
                disabled={weekIdx <= 0}
                onClick={() => setWeekKey(weeks[weekIdx - 1].start)}
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          {shown ? (
            <button
              type="button"
              className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-line-strong text-ink-700 hover:bg-indigo-50 disabled:opacity-50"
              onClick={() => void once(generate)}
              disabled={generating}
              aria-label={tr("Tạo lại báo cáo", "Recreate report")}
              title={tr("Tạo lại báo cáo", "Recreate report")}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
            </button>
          ) : (
            <button type="button" className="btn-primary w-full justify-center whitespace-nowrap sm:w-auto" onClick={() => void once(generate)} disabled={generating || loadingWeek}>
              {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
              {generating ? tr("Đang tạo…", "Creating…") : tr("Tạo báo cáo", "Create report")}
            </button>
          )}
          {shown && <Segmented className="sm:ml-auto" label={tr("Phần báo cáo", "Report section")} value={view} onChange={setView} options={[["summary", tr("Tổng quan", "Summary")], ["detail", tr("Chi tiết", "Details")]]} />}
        </div>
      </ReportHeading>

      {loadingWeek && !list.some((r) => r.key === weekKey) ? (
        <div className="card flex items-center justify-center gap-2 px-6 py-14 text-sm text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {tr("Đang tải báo cáo…", "Loading the report…")}
        </div>
      ) : !shown ? (
        <FadeUp delay={0.05}>
          <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
            <BarChart3 className="h-8 w-8 text-indigo-600" aria-hidden />
            <p className="text-lg font-semibold text-ink-900">{tr("Chưa có báo cáo cho tuần", "No report yet for the week")} {report.label}</p>
            <p className="max-w-md text-sm text-ink-500">{tr("Bấm “Tạo báo cáo” để tính số liệu 7 ngày từ nhật ký học của bạn.", "Press “Create report” to compute the 7-day figures from your study log.")}</p>
          </div>
        </FadeUp>
      ) : (
        <>
          {view === "summary" && (
            <>
          <section aria-label={tr("Nhận xét", "Comments")}>
            <p className="max-w-[820px] text-[17px] leading-7 text-ink-900 sm:text-lg sm:leading-8">
              {noData
                ? tr("Chưa đủ dữ liệu: tuần này chưa có nhật ký học nào, nên PersoAI không nhận xét tiến độ và không đưa ra gợi ý.", "Not enough data: there is no study log this week, so PersoAI gives no comment or suggestion.")
                : report.summary}{" "}
              {!noData && report.summary && <span className="whitespace-nowrap text-sm text-ink-500">{tr("AI viết từ số liệu của bạn", "Written by AI from your figures")}</span>}
            </p>
          </section>

          <Figures metrics={report.metrics} />

          <div className={noData ? "" : "grid gap-x-12 gap-y-10 pt-1 lg:grid-cols-2"}>
            {!noData && (
              <section aria-labelledby="sg-heading" className="min-w-0">
                <h2 id="sg-heading" className="text-base font-semibold text-ink-900 sm:text-lg">
                  {tr("Nên đổi gì tuần tới", "What to change next week")}
                </h2>
                {report.suggestions.length === 0 ? (
                  <p className="mt-2 text-sm text-ink-500">{tr("Tuần này không có gợi ý thay đổi.", "No suggested changes this week.")}</p>
                ) : (
                  <>
                    <ul className="mt-3 divide-y divide-line border-y border-line">
                      {report.suggestions.map((s) => (
                        <SuggestionCard key={`${report.key}-${report.version}-${s.id}`} s={s} onDecide={(d) => decide(s.id, d)} />
                      ))}
                    </ul>
                    <p className="mt-3 text-sm text-ink-500">{tr("Thay đổi bạn chấp nhận nằm trong một bản nháp, chỉ áp dụng khi bạn xác nhận ở trang Kế hoạch.", "Accepted changes go into one draft and apply only when you confirm it on the Plan page.")}</p>
                  </>
                )}
              </section>
            )}
            {report.chart && <WeekCharts part="overview" data={report.chart} />}
          </div>
            </>
          )}

          {view === "detail" && (
            <>
          {report.chart && <WeekCharts part="detail" data={report.chart} />}

          {!noData && report.topics && report.topics.length > 0 && <TopicTable rows={report.topics} retest={report.retest} />}

          {insights ? (
            <FadeUp delay={0.1}>
              <InsightsPanel data={insights} />
            </FadeUp>
          ) : null}

            </>
          )}
        </>
      )}
    </div>
  );
}
