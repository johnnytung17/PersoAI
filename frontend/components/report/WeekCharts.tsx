"use client";

// Charts of the weekly report, drawn as plain SVG/CSS (no chart library). Every figure comes from the stored SQL snapshot.
import { motion } from "framer-motion";
import { dayText, useLang } from "@/lib/i18n";

export type ChartData = {
  total: number;
  done: number;
  overdue: number;
  daily?: { date: string; planned: number; logged: number }[];
  quiz?: { topic: string; correct: number; total: number }[];
  exercises?: { topic: string; passed: number; attempted: number }[];
};

const DAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dayName = (iso: string) => DAY[new Date(`${iso}T00:00:00`).getDay()];
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function Card({ title, note, children, className = "" }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card p-5 sm:p-6 ${className}`}>
      <h2 className="text-base font-semibold text-ink-900">{title}</h2>
      {note && <p className="mt-0.5 text-xs text-ink-500">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Donut: tasks of the week by state. */
function TaskDonut({ d }: { d: ChartData }) {
  const { tr } = useLang();
  const rest = Math.max(d.total - d.done - d.overdue, 0);
  const parts = [
    { label: tr("Hoàn thành", "Completed"), value: d.done, cls: "text-indigo-600 dark:text-[#0A66E5]", dot: "bg-indigo-600" },
    { label: tr("Quá hạn", "Overdue"), value: d.overdue, cls: "text-rose-500", dot: "bg-rose-500" },
    { label: tr("Chưa đến hạn / bỏ qua", "Not due / skipped"), value: rest, cls: "text-slate-300", dot: "bg-slate-300" },
  ];
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <Card title={tr("Nhiệm vụ trong tuần", "Tasks this week")} note={tr(`${d.total} nhiệm vụ trong kế hoạch`, `${d.total} tasks in the plan`)}>
      <div className="flex flex-wrap items-center gap-6">
        <div className="relative h-36 w-36 shrink-0">
          <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" role="img" aria-label={tr(`Hoàn thành ${d.done}, quá hạn ${d.overdue}, còn lại ${rest} trên ${d.total} nhiệm vụ`, `${d.done} completed, ${d.overdue} overdue, ${rest} remaining of ${d.total} tasks`)}>
            <circle cx="70" cy="70" r={R} fill="none" strokeWidth="16" className="stroke-slate-100" />
            {parts.map((p) => {
              if (p.value <= 0) return null;
              const len = (p.value / d.total) * C;
              const el = (
                <motion.circle
                  key={p.label}
                  cx="70"
                  cy="70"
                  r={R}
                  fill="none"
                  strokeWidth="16"
                  stroke="currentColor"
                  className={p.cls}
                  strokeDashoffset={-offset}
                  initial={{ strokeDasharray: `0 ${C}` }}
                  animate={{ strokeDasharray: `${Math.max(len - 1.5, 0.5)} ${C}` }}
                  transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                />
              );
              offset += len;
              return el;
            })}
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div>
              <p className="text-2xl font-semibold leading-none text-ink-900">
                {Math.round((d.done / d.total) * 100)}%
              </p>
              <p className="mt-1 text-xs text-ink-500">{tr("hoàn thành", "completed")}</p>
            </div>
          </div>
        </div>
        <ul className="space-y-2 text-sm">
          {parts.map((p) => (
            <li key={p.label} className="flex items-center gap-2 text-ink-700">
              <span className={`h-2.5 w-2.5 rounded-full ${p.dot}`} aria-hidden />
              <span>{p.label}</span>
              <span className="font-semibold text-ink-900">{p.value}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/** Columns: planned vs logged minutes for each day. */
function DailyBars({ d }: { d: NonNullable<ChartData["daily"]> }) {
  const { tr, lang } = useLang();
  const max = Math.max(...d.flatMap((x) => [x.planned, x.logged]), 30);
  const H = 130;
  return (
    <section>
      <h2 className="text-base font-semibold text-ink-900 sm:text-lg">{tr("Phút học mỗi ngày", "Study minutes per day")}</h2>
      <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-ink-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-blue-200 dark:bg-blue-300/50" aria-hidden />
          {tr("Dự kiến", "Planned")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-indigo-600" aria-hidden />
          {tr("Đã học", "Studied")}
        </span>
      </p>
      <div className="mt-6">
      <div className="flex items-end justify-between gap-1.5 sm:gap-3" role="img" aria-label={d.map((x) => tr(`${dayName(x.date)} ${ddmm(x.date)}: ghi ${x.logged} phút trên ${x.planned} dự kiến`, `${dayText(dayName(x.date), "en")} ${ddmm(x.date)}: ${x.logged} of ${x.planned} planned minutes logged`)).join("; ")}>
        {d.map((x, i) => (
          <div key={x.date} className="flex min-w-0 flex-1 flex-col items-center">
            <div className="flex items-end gap-1" style={{ height: H + 20 }}>
              <motion.div
                className="w-3 rounded-t bg-blue-200 dark:bg-blue-300/50 sm:w-5"
                initial={{ height: 0 }}
                animate={{ height: (x.planned / max) * H }}
                transition={{ duration: 0.7, delay: 0.04 * i, ease: [0.22, 1, 0.36, 1] }}
              />
              <div className="relative">
                {x.logged > 0 && <p className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-[11px] font-semibold leading-4 text-ink-700">{x.logged}</p>}
                <motion.div
                  className="w-3 rounded-t bg-indigo-600 sm:w-5"
                  initial={{ height: 0 }}
                  animate={{ height: (x.logged / max) * H }}
                  transition={{ duration: 0.7, delay: 0.04 * i + 0.08, ease: [0.22, 1, 0.36, 1] }}
                />
              </div>
            </div>
            <div className="mt-1.5 h-px w-full bg-line" />
            <p className="mt-1.5 text-xs font-semibold text-ink-700">{dayText(dayName(x.date), lang)}</p>
          </div>
        ))}
      </div>
      </div>
    </section>
  );
}

/** Horizontal bars: share of correct quiz answers and passed SQL exercises per topic. */
function TopicBars({ d }: { d: ChartData }) {
  const { tr } = useLang();
  const names = Array.from(new Set([...(d.quiz ?? []).map((q) => q.topic), ...(d.exercises ?? []).map((e) => e.topic)]));
  if (names.length === 0) return null;
  const Bar = ({ label, ok, all, cls, i }: { label: string; ok: number; all: number; cls: string; i: number }) => (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-xs text-ink-500">{label}</span>
      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${label}: ${ok}/${all}`}>
        <motion.div className={`h-full rounded-full ${cls}`} initial={{ width: 0 }} animate={{ width: `${(ok / all) * 100}%` }} transition={{ duration: 0.8, delay: 0.05 * i, ease: [0.22, 1, 0.36, 1] }} />
      </div>
      <span className="w-20 shrink-0 text-right text-xs font-semibold text-ink-900">
        {ok}/{all} · {Math.round((ok / all) * 100)}%
      </span>
    </div>
  );
  return (
    <Card title={tr("Kết quả luyện tập theo chủ đề", "Practice results by topic")} note={tr("Tỉ lệ câu quiz đúng và bài SQL đạt trong tuần; chỉ là số liệu, không đánh giá năng lực", "Share of correct quiz answers and passed SQL exercises this week; figures only, not an assessment of ability")}>
      <div className="space-y-4">
        {names.map((t, i) => {
          const q = d.quiz?.find((x) => x.topic === t);
          const e = d.exercises?.find((x) => x.topic === t);
          return (
            <div key={t}>
              <p className="mb-1.5 text-sm font-semibold text-ink-900">{t}</p>
              <div className="space-y-1.5">
                {q && q.total > 0 && <Bar label={tr("Quiz đúng", "Quiz correct")} ok={q.correct} all={q.total} cls="bg-indigo-600" i={i} />}
                {e && e.attempted > 0 && <Bar label={tr("SQL đạt", "SQL passed")} ok={e.passed} all={e.attempted} cls="bg-emerald-500" i={i} />}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** part: "overview" = minutes per day; "detail" = task donut + per-topic results. */
export function WeekCharts({ data, part }: { data: ChartData; part: "overview" | "detail" }) {
  const hasDaily = data.daily?.some((x) => x.planned > 0 || x.logged > 0);
  if (part === "overview") return hasDaily && data.daily ? <DailyBars d={data.daily} /> : null;
  const hasTopics = !!(data.quiz?.length || data.exercises?.length);
  if (data.total === 0) return <TopicBars d={data} />;
  return (
    <div className={`grid gap-4 ${hasTopics ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : ""}`}>
      <TaskDonut d={data} />
      <TopicBars d={data} />
    </div>
  );
}
