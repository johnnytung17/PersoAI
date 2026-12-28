"use client";

import { motion } from "framer-motion";
import {
  AlarmClockOff,
  BarChart3,
  Loader2,
  RefreshCw,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Info,
  Lightbulb,
  ListChecks,
  NotebookTabs,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FadeUp } from "@/components/ui/FadeUp";
import { reportNote, type Metric, type Suggestion, type WeeklyReport } from "@/lib/mock";
import { api, apiOrError } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDemo } from "@/lib/demo";
import { OfflineState } from "@/components/ui/OfflineState";
import { useCourseChoice } from "@/lib/courses";
import { WeekCharts } from "@/components/report/WeekCharts";
import { InsightsPanel, type Insights } from "@/components/insights/InsightsPanel";

const toneMap: Record<Metric["tone"], { icon: LucideIcon; chip: string; bar: string }> = {
  indigo: { icon: ListChecks, chip: "bg-indigo-50 text-indigo-600", bar: "bg-indigo-600" },
  cyan: { icon: Clock3, chip: "bg-indigo-50 text-indigo-600", bar: "bg-indigo-400" },
  rose: { icon: AlarmClockOff, chip: "bg-rose-50 text-rose-600", bar: "bg-rose-600" },
  amber: { icon: NotebookTabs, chip: "bg-amber-50 text-amber-700", bar: "bg-amber-500" },
};

/** Metric labels stay Vietnamese in the data; only what is shown is translated. */
const METRIC_TEXT: Record<string, Pair> = {
  "Nhiệm vụ hoàn thành": ["Nhiệm vụ hoàn thành", "Tasks completed"],
  "Phút đã ghi / dự kiến": ["Phút đã ghi / dự kiến", "Minutes logged / planned"],
  "Nhiệm vụ quá hạn": ["Nhiệm vụ quá hạn", "Overdue tasks"],
  "Không có nhật ký": ["Không có nhật ký", "Days without a log"],
};

function TopicTable({ rows, retest }: { rows: TopicRow[]; retest?: { pending: number; cleared: number; escalated: number } }) {
  const { tr } = useLang();
  return (
    <section aria-labelledby="week-topic-heading" className="card overflow-hidden">
      <h2 id="week-topic-heading" className="px-5 pt-5 text-base font-semibold text-ink-900 sm:px-6">
        {tr("Bài luyện và thực hành trong tuần", "Practice and exercises this week")}
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className="bg-muted text-ink-500">
            <tr>
              {[tr("Chủ đề", "Topic"), tr("Bài luyện", "Practice"), tr("Thực hành SQL", "SQL practice")].map((h) => (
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

function MetricCard({ m, i }: { m: Metric; i: number }) {
  const { tr } = useLang();
  const t = toneMap[m.tone];
  const Icon = t.icon;
  const label = METRIC_TEXT[m.label] ? tr(...METRIC_TEXT[m.label]) : m.label;
  return (
    <FadeUp delay={0.04 * i}>
      <motion.article className="card h-full p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink-500">{label}</h3>
          <span className={`hidden h-9 w-9 shrink-0 place-items-center rounded-xl sm:grid ${t.chip}`} aria-hidden>
            <Icon className="h-[18px] w-[18px]" />
          </span>
        </div>
        <p className="mt-3 text-[26px] font-semibold leading-none tracking-tight text-ink-900 sm:text-[32px]">
          {tr(m.value, m.value.replace("ngày", "days"))}
          {m.total && <span className="text-lg font-semibold text-ink-400">{m.total}</span>}
        </p>
        {m.ratio !== undefined ? (
          <div
            className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(m.ratio * 100)}
            aria-label={`${label}: ${Math.round(m.ratio * 100)}%`}
          >
            <motion.div
              className={`h-full rounded-full ${t.bar}`}
              initial={{ width: 0 }}
              animate={{ width: `${m.ratio * 100}%` }}
              transition={{ duration: 0.9, delay: 0.2 + 0.05 * i, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>
        ) : (
          <p className={`mt-4 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${m.value === "—" ? "bg-slate-100 text-ink-400" : t.chip}`}>{m.value === "—" ? tr("Chưa có dữ liệu", "No data") : tr("Cần chú ý", "Needs attention")}</p>
        )}
      </motion.article>
    </FadeUp>
  );
}

import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

type Decision = "pending" | "accepted" | "dismissed";

function SuggestionCard({
  s,
  index,
  total,
  onDecide,
}: {
  s: Suggestion;
  index: number;
  total: number;
  onDecide?: (decision: "accepted" | "rejected") => Promise<{ ok: boolean; version?: number | null }>;
}) {
  const { tr } = useLang();
  const initial: Decision = s.status === "accepted" ? "accepted" : s.status === "rejected" || s.status === "expired" ? "dismissed" : "pending";
  const [state, setState] = useState<Decision>(initial);
  const [newVersion, setNewVersion] = useState<number | null>(null);

  async function decide(next: Decision) {
    if (onDecide) {
      const r = await onDecide(next === "accepted" ? "accepted" : "rejected");
      if (!r.ok) return;
      setNewVersion(r.version ?? null);
    }
    setState(next);
  }
  return (
    <motion.article
      layout
      animate={{ opacity: state === "dismissed" ? 0.55 : 1 }}
      transition={{ duration: 0.25 }}
      aria-labelledby={`sg-${s.id}`}
      className={`overflow-hidden rounded-lg border ${state === "accepted" ? "border-emerald-600 ring-1 ring-emerald-600" : "border-line"}`}
    >
      <div className={`h-full p-5 ${state === "dismissed" ? "bg-muted" : "bg-white"}`}>
        <div className="flex items-start gap-3">
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-bold ${
              state === "accepted" ? "bg-emerald-50 text-emerald-600" : "bg-brand-soft text-indigo-600"
            }`}
            aria-hidden
          >
            {index + 1}
          </span>
          <h3
            id={`sg-${s.id}`}
            className={`pt-1 text-base font-bold leading-snug ${state === "dismissed" ? "text-ink-500 line-through decoration-ink-400/50" : "text-ink-900"}`}
          >
            <span className="text-indigo-600">{tr("Gợi ý", "Suggestion")} {index + 1}/{total} ·</span> {s.title}
          </h3>
        </div>

        <dl className="mt-4 space-y-3 text-sm">
          <div>
            <dt className="label-eyebrow">{tr("Lý do", "Reason")}</dt>
            <dd className="mt-1 text-ink-700">{s.reason}</dd>
          </div>
          <div>
            <dt className="label-eyebrow">{tr("Bằng chứng", "Evidence")}</dt>
            <dd className="mt-1.5 flex flex-wrap gap-1.5">
              {s.evidence.map((e) => (
                <code key={e} className="pill bg-slate-100 font-mono text-[11px] text-ink-700 ring-1 ring-slate-200">
                  {e}
                </code>
              ))}
            </dd>
          </div>
          {s.diff && (
            <div>
              <dt className="label-eyebrow">{tr("Xem trước thay đổi", "Change preview")}</dt>
              <dd className="mt-1.5 flex flex-col gap-1.5 rounded-2xl border border-slate-100 bg-slate-50 p-2.5 font-mono text-[12px] sm:flex-row sm:items-center">
                <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-700 line-through decoration-rose-400/70">
                  <span className="sr-only">{tr("Cũ: ", "Old: ")}</span>− {s.diff.from}
                </span>
                <ArrowRight className="hidden h-4 w-4 shrink-0 text-ink-400 sm:block" aria-hidden />
                <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-700">
                  <span className="sr-only">{tr("Mới: ", "New: ")}</span>+ {s.diff.to}
                </span>
              </dd>
            </div>
          )}
        </dl>

        <div className="mt-5" aria-live="polite">
            {state === "pending" ? (
              <motion.div
                key="actions"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col gap-2 sm:flex-row sm:justify-end"
              >
                <button type="button" className="btn-secondary" onClick={() => void decide("dismissed")}>
                  <X className="h-4 w-4" aria-hidden />
                  {tr("Bỏ qua", "Dismiss")}
                </button>
                <button type="button" className="btn-primary" onClick={() => void decide("accepted")}>
                  <Check className="h-4 w-4" aria-hidden />
                  {tr("Chấp nhận", "Accept")}
                </button>
              </motion.div>
            ) : state === "accepted" ? (
              <motion.p
                key="accepted"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                {tr("Đã chấp nhận", "Accepted")}{onDecide ? (newVersion ? tr(` · tạo kế hoạch phiên bản ${newVersion}`, ` · plan version ${newVersion} created`) : tr(" · đã tạo bản nháp kế hoạch mới", " · new plan draft created")) : tr(" · tạo kế hoạch phiên bản 4", " · plan version 4 created")}
              </motion.p>
            ) : (
              <motion.p
                key="dismissed"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex items-center gap-2 rounded-2xl bg-slate-100 px-3 py-2.5 text-sm font-semibold text-ink-500"
              >
                <X className="h-4 w-4 shrink-0" aria-hidden />
                {tr("Đã bỏ qua", "Dismissed")}
              </motion.p>
            )}
        </div>
      </div>
    </motion.article>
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

// Page title with the course name; the explanation of where the figures come from opens from the info button.
function ReportHeading({ courseName }: { courseName?: string }) {
  const { tr } = useLang();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-2">
        <h1 className="page-title min-w-0">
          {tr("Báo cáo tuần", "Weekly report")}{courseName ? ` · ${courseName}` : ""}
        </h1>
        <button
          type="button"
          className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-400 hover:bg-indigo-50 hover:text-indigo-600"
          aria-label={tr("Số liệu này từ đâu", "Where these figures come from")}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <Info className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>
      {open && (
        <p className="mt-1 max-w-3xl text-sm text-ink-500">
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
    if (!r) return toast.show(error ?? tr("Không tạo được báo cáo.", "Could not create the report."));
    const w = toWeekly(r, courseName);
    setList((l) => l.map((x) => (x.key === w.key ? w : x)));
    setGeneratedAt((g) => ({ ...g, [w.key]: true }));
    // RPT-04: each generation is a new version; earlier snapshots are kept.
    toast.show(w.logCount === 0 ? tr("Tuần này chưa có nhật ký nào, chưa đủ dữ liệu để báo cáo", "No study log this week, not enough data for a report") : tr(`Đã tạo báo cáo phiên bản ${w.version ?? 1} từ ${w.logCount} nhật ký học`, `Report version ${w.version ?? 1} created from ${w.logCount} study logs`));
  }

  async function decide(id: string, decision: "accepted" | "rejected") {
    const { data, error } = await apiOrError<{ status: string; newPlanVersion?: number | null }>(`/suggestions/${id}/decision`, {
      method: "POST",
      body: { decision },
    });
    if (error) {
      toast.show(error);
      return { ok: false };
    }
    if (data?.status === "expired") {
      // RPT-03: the plan changed after the report, so this suggestion no longer applies.
      toast.show(tr("Gợi ý đã hết hạn vì kế hoạch đã thay đổi sau khi tạo báo cáo. Hãy tạo lại báo cáo.", "This suggestion expired because the plan changed after the report. Create the report again."));
      return { ok: false };
    }
    return { ok: true, version: data?.newPlanVersion ?? null };
  }

  return (
    <div className="space-y-5">
      <ReportHeading courseName={courseName} />

      <div className="z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3 shadow-lg ring-1 ring-line sm:sticky sm:top-20">
        {shown ? (
          <div role="tablist" aria-label={tr("Phần báo cáo", "Report section")} className="flex rounded-lg bg-slate-100 p-1">
            {([["summary", tr("Tổng quan", "Summary")], ["detail", tr("Chi tiết", "Details")]] as const).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                type="button"
                aria-selected={view === k}
                onClick={() => setView(k)}
                className={`focus-ring whitespace-nowrap rounded px-4 py-1.5 text-sm font-semibold transition-colors ${view === k ? "bg-white text-indigo-700 shadow-sm ring-1 ring-line" : "text-ink-500 hover:text-ink-900"}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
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
                className="focus-ring min-w-0 flex-1 rounded sm:min-w-[9.5rem] bg-transparent px-2 py-1.5 text-center text-sm font-semibold text-ink-900"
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
              onClick={generate}
              disabled={generating}
              aria-label={tr("Tạo lại báo cáo", "Recreate report")}
              title={tr("Tạo lại báo cáo", "Recreate report")}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
            </button>
          ) : (
            <button type="button" className="btn-primary flex-1 justify-center sm:flex-none" onClick={generate} disabled={generating || loadingWeek}>
              {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
              {generating ? tr("Đang tạo…", "Creating…") : tr("Tạo báo cáo", "Create report")}
            </button>
          )}
        </div>
      </div>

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
          <section aria-label={tr("Số liệu tuần", "Week figures")} className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {report.metrics.map((m, i) => (
              <MetricCard key={`${report.key}-${m.label}`} m={m} i={i} />
            ))}
          </section>

          {report.chart && <WeekCharts part="overview" data={report.chart} />}

          <FadeUp delay={0.15}>
            <section aria-labelledby="insight-heading" className="card p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2.5">
                <Sparkles className="h-5 w-5 text-indigo-600" aria-hidden />
                <h2 id="insight-heading" className="text-base font-semibold text-ink-900">
                  {tr("Nhận xét", "Comments")}
                </h2>
                <span className="pill bg-slate-100 text-ink-500">{tr("Do AI viết từ số liệu", "Written by AI from the figures")}</span>
              </div>
              {noData ? (
                <p className="relative mt-3 flex max-w-3xl items-start gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-[15px] leading-7 text-amber-900 ring-1 ring-amber-200">
                  <NotebookTabs className="mt-1.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
                  {tr("Chưa đủ dữ liệu: tuần này chưa có nhật ký học nào, nên PersoAI không nhận xét tiến độ và không đưa ra gợi ý.", "Not enough data: there is no study log this week, so PersoAI gives no comment or suggestion.")}
                </p>
              ) : (
                <p className="relative mt-3 max-w-3xl text-[15px] leading-7 text-ink-700">{report.summary}</p>
              )}
            </section>
          </FadeUp>

          {!noData && (
            <FadeUp delay={0.2}>
              <section aria-labelledby="sg-heading">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-xl bg-amber-50 text-amber-600" aria-hidden>
                      <Lightbulb className="h-4 w-4" />
                    </span>
                    <h2 id="sg-heading" className="text-base font-bold text-ink-900">
                      {tr("Gợi ý điều chỉnh", "Suggested changes")}
                    </h2>
                  </div>
                  <span className="pill bg-white text-ink-500 ring-1 ring-slate-200">{tr(`${report.suggestions.length} gợi ý · tối đa 3`, `${report.suggestions.length} suggestions · max 3`)}</span>
                </div>
                <div className="mt-3 grid gap-4 lg:grid-cols-2">
                  {report.suggestions.map((s, i) => (
                    <SuggestionCard key={`${report.key}-${s.id}`} s={s} index={i} total={report.suggestions.length} onDecide={(d) => decide(s.id, d)} />
                  ))}
                </div>
                <p className="mt-3 text-xs text-ink-400">{tr("Các gợi ý bạn chấp nhận được gộp vào một bản nháp. Kế hoạch chỉ thay đổi khi bạn xác nhận bản nháp ở trang Kế hoạch.", "Accepted suggestions are merged into one draft. The plan changes only when you confirm the draft on the Plan page.")}</p>
              </section>
            </FadeUp>
          )}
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
