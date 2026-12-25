"use client";

import { motion } from "framer-motion";
import { CalendarClock,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Coffee,
  FileText,
  Flag,
  GraduationCap,
  History,
  Lock,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Pencil,
  Target,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, apiOrError, validatePlan } from "@/lib/api";
import { realToday } from "@/lib/clock";
import { OfflineState } from "@/components/ui/OfflineState";
import { useCourseChoice } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { ProgressBar } from "@/components/today/TaskCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { FadeUp } from "@/components/ui/FadeUp";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { plan, planDays, planVersions, type PlanDay, type PlanTask, type PlanVersion } from "@/lib/mock";

/* ---------- Rule validator (re-run after each edit) ---------- */

type Check = { id: string; ok: boolean; blocking: boolean; label: string; detail?: string };

function toMin(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function validate(days: PlanDay[], budget: number, deadline?: string | null): Check[] {
  const tasks = days.flatMap((d) => d.tasks.filter((t) => !t.missed).map((t) => ({ t, d })));
  const total = tasks.reduce((s, x) => s + x.t.minutes, 0);
  const missing = tasks.filter((x) => !x.t.title.trim() || !(x.t.minutes > 0));
  const clashes = tasks.filter(({ t, d }) => !t.done &&
    d.busy.some((b) => {
      if (b.allDay) return true;
      if (!t.time || !b.start || !b.end) return false;
      const s = toMin(t.time);
      const e = s + t.minutes;
      return s < toMin(b.end) && e > toMin(b.start);
    }),
  );
  const short = tasks.filter((x) => x.t.minutes > 0 && x.t.minutes < 15);
  const late = deadline ? tasks.filter(({ d }) => d.iso && d.iso > deadline) : [];

  const checks: Check[] = [
    { id: "budget", ok: total <= budget, blocking: true, label: `Ngân sách ${total}/${budget} phút` },
    {
      id: "busy",
      ok: clashes.length === 0,
      blocking: true,
      label: clashes.length === 0 ? "Không trùng giờ bận" : "Trùng giờ bận",
      detail: clashes.length ? clashes.map(({ t, d }) => `${t.title} (${d.short})`).join(", ") : undefined,
    },
    {
      id: "deadline",
      ok: late.length === 0,
      blocking: true,
      label: late.length === 0 ? "Trước hạn chót" : "Có nhiệm vụ sau hạn chót",
      detail: late.length ? late.map(({ t, d }) => `${t.title} (${d.full})`).join(", ") : undefined,
    },
    {
      id: "short",
      ok: short.length === 0,
      blocking: false,
      label: short.length === 0 ? "Không có nhiệm vụ dưới 15 phút" : "Có nhiệm vụ dưới 15 phút",
      detail: short.length ? short.map(({ t, d }) => `${t.title}, ${t.minutes} phút, ${d.full}`).join("; ") : undefined,
    },
  ];
  if (missing.length) {
    checks.splice(3, 0, { id: "fields", ok: false, blocking: true, label: "Thiếu thông tin nhiệm vụ", detail: `${missing.length} nhiệm vụ thiếu tên hoặc số phút` });
  }
  return checks;
}

/* ---------- Week grid components ---------- */

function TaskChip({ task, warn, clash, selected, onSelect }: { task: PlanTask; warn: boolean; clash: boolean; selected: boolean; onSelect: () => void }) {
  return (
    <motion.button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`focus-ring w-full rounded-lg border p-3 text-left transition-shadow ${
        selected
          ? "border-indigo-600 bg-indigo-600 text-white"
          : clash
            ? "border-rose-400 bg-rose-50 text-ink-900"
            : warn
              ? "border-dashed border-amber-400 bg-amber-50 text-ink-900 hover:shadow-lift"
              : "border-line bg-white text-ink-900 hover:shadow-lift"
      }`}
    >
      <span className="flex items-start justify-between gap-1.5">
        <span className="min-w-0 break-words text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]">{task.title}</span>
        {(warn || clash) && (
          <AlertTriangle
            className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-amber-200" : clash ? "text-rose-500" : "text-amber-500"}`}
            aria-label={clash ? "Trùng giờ bận" : "Cảnh báo: dưới 15 phút"}
          />
        )}
      </span>
      <span className={`mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold ${selected ? "text-white/90" : "text-ink-500"}`}>
        <span className={`pill px-2 ${selected ? "bg-white/20 text-white" : "bg-indigo-50 text-indigo-700"}`}>
          <Clock className="h-3 w-3" aria-hidden />
          {task.minutes} phút
        </span>
        {task.time && <span>{task.time}</span>}
      </span>
    </motion.button>
  );
}

function DayColumn({ day, clashIds, selectedId, onSelect }: { day: PlanDay; clashIds: Set<string>; selectedId: string | null; onSelect: (id: string) => void }) {
  const total = day.tasks.reduce((s, t) => s + t.minutes, 0);
  return (
    <div className={`flex min-w-0 flex-col rounded-lg border p-3 ${day.rest ? "border-dashed border-line-strong bg-white" : "border-line bg-muted"}`}>
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h3 className="text-sm font-bold text-ink-900">
          {day.short} <span className="font-medium text-ink-400">{day.date}</span>
          <span className="sr-only"> ({day.full})</span>
        </h3>
        {total > 0 && <span className="text-[11px] font-semibold text-ink-400">{total}′</span>}
      </div>
      <div className="mt-3 flex flex-1 flex-col gap-2">
        {day.busy.map((b) => (
          <div
            key={b.label}
            className="flex items-start gap-1.5 rounded-xl bg-slate-100 px-2.5 py-2 text-[12px] font-medium text-ink-500"
            style={{ backgroundImage: "repeating-linear-gradient(135deg, rgba(100,108,143,0.06) 0 6px, transparent 6px 12px)" }}
          >
            <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
            <span>
              <span className="sr-only">Giờ bận: </span>
              {b.label}
            </span>
          </div>
        ))}
        {day.tasks.map((t) => (
          <TaskChip
            key={t.id}
            task={t}
            warn={t.minutes < 15}
            clash={clashIds.has(t.id)}
            selected={selectedId === t.id}
            onSelect={() => onSelect(t.id)}
          />
        ))}
        {day.rest && day.tasks.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl py-6 text-center text-ink-400">
            <Coffee className="h-6 w-6" aria-hidden />
            <span className="text-sm font-semibold">Nghỉ</span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Calendar view (time grid, like Google Calendar's week view) ---------- */

const HOUR_PX = 56;
const fmt = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function WeekCalendar({ days, clashIds, selectedId, onSelect }: { days: PlanDay[]; clashIds: Set<string>; selectedId: string | null; onSelect: (id: string) => void }) {
  const todayIso = realToday().iso;
  // Visible hour range: 07:00–22:00 by default, widened to fit anything outside it.
  const spans: number[] = [];
  days.forEach((d) => {
    d.tasks.forEach((t) => t.time && spans.push(toMin(t.time), toMin(t.time) + t.minutes));
    d.busy.forEach((b) => !b.allDay && b.start && b.end && spans.push(toMin(b.start), toMin(b.end)));
  });
  const startH = Math.max(0, Math.min(7, spans.length ? Math.floor(Math.min(...spans) / 60) : 7));
  const endH = Math.min(24, Math.max(22, spans.length ? Math.ceil(Math.max(...spans) / 60) : 22));
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const px = HOUR_PX / 60;
  const top = (m: number) => (m - startH * 60) * px;
  const cols = "grid grid-cols-[44px_repeat(7,minmax(104px,1fr))]";
  // Open scrolled to one hour before the first task of the week (or 08:00), so tasks are visible without hunting.
  const scroller = useRef<HTMLDivElement>(null);
  const firstTask = Math.min(...days.flatMap((d) => d.tasks.filter((t) => t.time).map((t) => toMin(t.time!))), Infinity);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const from = Number.isFinite(firstTask) ? firstTask - 60 : 8 * 60;
    el.scrollTop = Math.max(0, (from - startH * 60) * px);
  }, [firstTask, startH, px]);

  // Tasks scrolled out of sight (evening tasks below, morning tasks above) are announced, so a day never looks empty by mistake.
  const head = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<[number, number] | null>(null); // minutes of the day in sight
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const from = startH * 60 + el.scrollTop / px;
    setView([from, from + (el.clientHeight - (head.current?.offsetHeight ?? 0)) / px]);
  }, [startH, px]);
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure, days]);
  const timed = days.flatMap((d) => d.tasks.filter((t) => t.time).map((t) => ({ from: toMin(t.time!), to: toMin(t.time!) + t.minutes })));
  const above = view ? timed.filter((t) => t.to <= view[0] + 5) : [];
  const below = view ? timed.filter((t) => t.from >= view[1] - 15) : [];
  const show = (minute: number) => scroller.current?.scrollTo({ top: Math.max(0, top(minute)), behavior: "smooth" });
  const hint = "focus-ring inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lift hover:bg-indigo-700";

  return (
    <div className="relative">
      {above.length > 0 && (
        <div className="absolute inset-x-0 z-30 flex justify-center" style={{ top: (head.current?.offsetHeight ?? 0) + 8 }}>
          <button type="button" className={hint} onClick={() => show(Math.min(...above.map((t) => t.from)) - 30)}>
            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
            {above.length} nhiệm vụ sớm hơn
          </button>
        </div>
      )}
      <div ref={scroller} onScroll={measure} className="scrollbar-thin max-h-[600px] overflow-auto rounded-lg border border-line bg-white" role="region" aria-label="Lịch tuần dạng calendar, cuộn lên xuống để xem các giờ, cuộn ngang nếu màn hình hẹp" tabIndex={0}>
        <div className="min-w-[820px]">
          <div ref={head} className={`${cols} sticky top-0 z-20 border-b border-line bg-white`}>
            <div />
            {days.map((d) => {
              const isToday = d.iso === todayIso;
              const unscheduled = d.tasks.filter((t) => !t.time);
              const allDay = d.busy.filter((b) => b.allDay);
              return (
                <div key={d.key} className="min-w-0 border-l border-line px-1.5 pb-2 pt-2 text-center">
                  <div className={`text-[11px] font-bold uppercase tracking-wide ${isToday ? "text-indigo-600" : "text-ink-500"}`}>{d.short}</div>
                  <div className={`mx-auto mt-0.5 flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${isToday ? "bg-indigo-600 text-white" : "text-ink-900"}`}>
                    {d.date.split("/")[0]}
                    <span className="sr-only"> ({d.full} {d.date})</span>
                  </div>
                  <div className="mt-1 space-y-1 text-left">
                    {allDay.map((b) => (
                      <div key={b.label} className="flex items-center gap-1 truncate rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-500">
                        <Lock className="h-3 w-3 shrink-0" aria-hidden /> <span className="truncate">{b.label}</span>
                      </div>
                    ))}
                    {unscheduled.map((t) => (
                      <button key={t.id} type="button" onClick={() => onSelect(t.id)} className={`focus-ring block w-full rounded px-1.5 py-0.5 text-left text-[11px] font-semibold [overflow-wrap:anywhere] ${selectedId === t.id ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-700"}`}>
                        {t.title} · {t.minutes}′
                      </button>
                    ))}
                    {d.rest && d.tasks.length === 0 && allDay.length === 0 && <div className="text-center text-[11px] font-semibold text-ink-400">Nghỉ</div>}
                  </div>
                </div>
              );
            })}
          </div>
          <div className={cols}>
            <div className="relative" style={{ height: hours.length * HOUR_PX }}>
              {hours.map((h, i) => (
                <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[11px] font-semibold text-ink-400" style={{ top: i * HOUR_PX, display: i === 0 ? "none" : undefined }}>
                  {fmt(h * 60)}
                </span>
              ))}
            </div>
            {days.map((d) => (
              <div
                key={d.key}
                className={`relative min-w-0 border-l border-line ${d.iso === todayIso ? "bg-indigo-50/30" : ""}`}
                style={{ height: hours.length * HOUR_PX, backgroundImage: `repeating-linear-gradient(to bottom, #DAE1ED 0 1px, transparent 1px ${HOUR_PX}px)` }}
              >
                {d.busy.filter((b) => !b.allDay && b.start && b.end).map((b) => (
                  <div
                    key={`${b.label}-${b.start}`}
                    className="absolute inset-x-0.5 overflow-hidden rounded bg-slate-100 px-1.5 py-1 text-[11px] font-medium text-ink-500"
                    style={{
                      top: top(toMin(b.start!)),
                      height: Math.max((toMin(b.end!) - toMin(b.start!)) * px, 20),
                      backgroundImage: "repeating-linear-gradient(135deg, rgba(100,108,143,0.08) 0 6px, transparent 6px 12px)",
                    }}
                  >
                    <span className="sr-only">Giờ bận: </span>
                    <span className="flex items-start gap-1 [overflow-wrap:anywhere]">
                      <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {b.label}
                    </span>
                  </div>
                ))}
                {d.tasks.filter((t) => t.time).map((t) => {
                  const s = toMin(t.time!);
                  const h = Math.max(t.minutes * px, 28);
                  const clash = clashIds.has(t.id);
                  const sel = selectedId === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelect(t.id)}
                      aria-pressed={sel}
                      title={`${t.title} · ${t.time}–${fmt(s + t.minutes)}`}
                      className={`focus-ring absolute inset-x-1 min-w-0 overflow-hidden rounded-md border px-2 py-1 text-left shadow-soft transition hover:shadow-lift ${
                        sel ? "border-indigo-700 bg-indigo-600 text-white" : clash ? "border-rose-400 bg-rose-50 text-ink-900" : t.minutes < 15 ? "border-dashed border-amber-400 bg-amber-50 text-ink-900" : "border-indigo-200 bg-indigo-100 text-indigo-900"
                      }`}
                      style={{ top: top(s), height: h }}
                    >
                      <span className="block break-words text-[12px] font-bold leading-tight [overflow-wrap:anywhere]">{t.title}</span>
                      {h >= 46 && <span className={`mt-0.5 block text-[11px] font-semibold ${sel ? "text-white/90" : "text-indigo-700"}`}>{t.time}–{fmt(s + t.minutes)} · {t.minutes}′</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
      {below.length > 0 && (
        // Sticks to the bottom of the window while the calendar reaches below it; the negative margin keeps the layout unchanged.
        <div className="pointer-events-none sticky bottom-4 z-30 -mt-12 flex h-12 items-start justify-center">
          <button type="button" className={`${hint} pointer-events-auto`} onClick={() => show(Math.min(...below.map((t) => t.from)) - 30)}>
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
            {below.length} nhiệm vụ muộn hơn
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Expanded view: month-style calendar, one row per week up to the deadline ---------- */

const isoAdd = (iso: string, n: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
// "16/11 – 22/11" has no year: pick the year that puts the start date closest to the anchor Monday.
function weekStartFromRange(range: string, anchor: string): string {
  const [d, m] = range.split("–")[0].trim().split("/").map(Number);
  const ay = Number(anchor.slice(0, 4));
  const cands = [ay - 1, ay, ay + 1].map((y) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  const t = (s: string) => new Date(`${s}T00:00:00Z`).getTime();
  return cands.sort((a, b) => Math.abs(t(a) - t(anchor)) - Math.abs(t(b) - t(anchor)))[0];
}

type FuturePlan = { weekStart: string; planId: number; version: number; status: string; days: PlanDay[] };

const WEEK_HEAD =["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

function MonthCalendar({
  weeks,
  days,
  deadlineIso,
  clashIds,
  selectedId,
  onSelect,
  loading,
  busyWeek,
  onGenerate,
  onConfirmWeek,
}: {
  weeks: { start: string; ms: WeekMilestone | null; current: boolean; plan: FuturePlan | null }[];
  days: PlanDay[];
  deadlineIso: string | null;
  clashIds: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  loading: boolean;
  busyWeek: string | null;
  onGenerate: (start: string) => void;
  onConfirmWeek: (plan: FuturePlan) => void;
}) {
  const todayIso = realToday().iso;
  return (
    <div className="scrollbar-thin max-h-[680px] overflow-auto rounded-lg border border-line bg-white" role="region" aria-label="Lịch nhiều tuần đến ngày kết thúc, cuộn lên xuống để xem tiếp" tabIndex={0}>
      <div className="min-w-[760px]">
        <div className="sticky top-0 z-10 grid grid-cols-7 border-b border-line bg-white">
          {WEEK_HEAD.map((h) => (
            <div key={h} className="px-2 py-2 text-center text-[11px] font-bold uppercase tracking-wide text-ink-500">
              {h}
            </div>
          ))}
        </div>
        {weeks.map((w) => (
          <section key={w.start} aria-label={`Tuần từ ${w.start}`} className={`border-b border-line last:border-b-0 ${w.current ? "bg-indigo-50/30" : ""}`}>
            {w.ms ? (
              <div className={`mx-1 mt-1 flex flex-wrap items-start justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12px] [overflow-wrap:anywhere] ${w.current ? "bg-indigo-600 text-white" : w.ms.state === "done" ? "bg-emerald-100 text-emerald-900" : w.ms.state === "behind" ? "bg-amber-100 text-amber-900" : "bg-indigo-100 text-indigo-900"}`}>
                <span className="min-w-0 flex-1">
                  <b>Tuần {w.ms.week}</b> · {w.ms.topic || "Chưa đặt chủ đề"} · {w.ms.minutes} phút{w.current ? " · tuần hiện tại" : ""}
                  {w.plan && <> · <b>{w.plan.status}</b></>}
                  {w.ms.output && <span className="block font-medium opacity-90">Đầu ra: {w.ms.output}{w.ms.check ? ` · Kiểm tra: ${w.ms.check}` : ""}</span>}
                </span>
                {!w.current && w.ms.state === "next" && !w.plan && (
                  <button type="button" className="focus-ring shrink-0 rounded bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 shadow-soft disabled:opacity-60" disabled={busyWeek !== null} onClick={() => onGenerate(w.start)}>
                    {busyWeek === w.start ? "Đang soạn…" : "Soạn kế hoạch tuần này"}
                  </button>
                )}
                {!w.current && w.plan && w.plan.status === "Bản nháp" && (
                  <button type="button" className="focus-ring shrink-0 rounded bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 shadow-soft disabled:opacity-60" disabled={busyWeek !== null} onClick={() => onConfirmWeek(w.plan!)}>
                    {busyWeek === w.start ? "Đang xác nhận…" : "Xác nhận tuần này"}
                  </button>
                )}
              </div>
            ) : w.current ? (
              <div className="mx-1 mt-1 rounded-md bg-indigo-600 px-2.5 py-1.5 text-[12px] font-bold text-white">Tuần hiện tại</div>
            ) : null}
            <div className="grid grid-cols-7">
              {Array.from({ length: 7 }, (_, i) => {
                const iso = isoAdd(w.start, i);
                const day = (w.current ? days : (w.plan?.days ?? [])).find((d) => d.iso === iso);
                const isToday = iso === todayIso;
                const isDeadline = iso === deadlineIso;
                const after = deadlineIso !== null && iso > deadlineIso;
                const dd = Number(iso.slice(8));
                return (
                  <div key={iso} className={`min-w-0 border-l border-line px-1 py-1.5 first:border-l-0 ${w.current || w.plan ? "min-h-[96px]" : "min-h-[44px]"} ${after ? "bg-slate-50 opacity-60" : ""}`}>
                    <div className="flex justify-center">
                      <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-bold ${isToday ? "bg-indigo-600 text-white" : "text-ink-900"}`}>
                        {dd === 1 ? `${dd}/${Number(iso.slice(5, 7))}` : dd}
                      </span>
                    </div>
                    {isDeadline && <div className="mt-1 rounded bg-rose-100 px-1.5 py-0.5 text-center text-[11px] font-bold text-rose-700">Hạn chót</div>}
                    {day && (
                      <div className="mt-1 space-y-1">
                        {day.busy.map((b) => (
                          <div key={b.label} className="flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-500 [overflow-wrap:anywhere]">
                            <Lock className="h-3 w-3 shrink-0" aria-hidden /> {b.label}
                          </div>
                        ))}
                        {day.tasks.map((t) =>
                          w.current ? (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => onSelect(t.id)}
                              aria-pressed={selectedId === t.id}
                              title={`${t.title} · ${t.minutes} phút`}
                              className={`focus-ring block w-full rounded px-1.5 py-0.5 text-left text-[11px] font-semibold leading-snug [overflow-wrap:anywhere] ${selectedId === t.id ? "bg-indigo-600 text-white" : clashIds.has(t.id) ? "bg-rose-100 text-rose-800" : "bg-indigo-100 text-indigo-900"}`}
                            >
                              {t.time && <span className="opacity-80">{t.time} </span>}
                              {t.title}
                            </button>
                          ) : (
                            <div key={t.id} title={`${t.title} · ${t.minutes} phút${t.output ? ` · Đầu ra: ${t.output}` : ""}`} className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold leading-snug text-indigo-900 [overflow-wrap:anywhere]">
                              {t.time && <span className="opacity-80">{t.time} </span>}
                              {t.title}
                            </div>
                          ),
                        )}
                        {day.rest && day.tasks.length === 0 && day.busy.length === 0 && <div className="text-center text-[11px] font-semibold text-ink-400">Nghỉ</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {loading && <p className="px-3 py-2 text-sm text-ink-500">Đang tải các tuần tiếp theo…</p>}
      </div>
    </div>
  );
}

type WeekMilestone = { week: number; range: string; topic: string; minutes: number; output: string; check: string; state: "done" | "current" | "next" | "behind" };
const milestoneState: Record<WeekMilestone["state"], string> = { done: "Đã xong", current: "Đang học", next: "Sắp tới", behind: "Chậm" };

function MilestoneCard({ m }: { m: WeekMilestone }) {
  return (
    <div className="rounded-lg border border-line bg-white p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-base font-bold text-ink-900">
        Tuần {m.week} · {m.range}
        <span className={`pill ${m.state === "done" ? "bg-emerald-50 text-emerald-700" : m.state === "behind" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-ink-500"}`}>{milestoneState[m.state]}</span>
      </h3>
      <p className="mt-1 text-sm font-semibold text-ink-900">{m.topic || "Chưa đặt chủ đề"}</p>
      <p className="mt-1 text-xs font-semibold text-ink-400">Mục tiêu {m.minutes} phút</p>
      {m.output && <p className="mt-2 text-sm text-ink-700"><b>Đầu ra:</b> {m.output}</p>}
      {m.check && <p className="mt-1 text-sm text-ink-700"><b>Kiểm tra:</b> {m.check}</p>}
    </div>
  );
}

const versionStyle: Record<PlanVersion["status"], string> = {
  "Bản nháp": "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  "Đang áp dụng": "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  "Đã thay thế": "bg-slate-100 text-ink-500",
  "Đã bỏ": "bg-slate-100 text-ink-400 line-through",
};

/* ---------- Screen ---------- */

type EditForm = { id: string; title: string; minutes: string; day: string; time: string };
type PlanMeta = { id: number | null; version: number; title: string; goal: string; budget: number; deadline?: string | null };
type PlanResponse = { plan: PlanMeta & { status: string }; days: PlanDay[]; versions: PlanVersion[] };

const TITLE = "Kế hoạch tuần";

// Header for the states without a plan card (not set up, loading, no plan this week).
function PlainHeader() {
  return (
    <PageHeader
      title={TITLE}
      description="Nhiệm vụ theo ngày, xếp vào giờ rảnh của bạn."
      actions={
        <Link href="/gio-ranh" className="btn-ghost">
          <Clock className="h-4 w-4" aria-hidden />
          Giờ rảnh
        </Link>
      }
    />
  );
}

export function PlanView() {
  const { ready, setup, account, complete } = useDemo();
  const { courses, courseId, reload } = useCourseChoice();
  if (!ready) return null;
  if (!setup.roadmap)
    return (
      <>
        <PlainHeader />
        <EmptyState
          icon={<CalendarPlus className="h-8 w-8" />}
          title="Không có kế hoạch hoạt động"
          text="Kế hoạch tuần được soạn từ cột mốc của lộ trình đã xác nhận. Hãy chọn hướng học và xác nhận lộ trình trước."
          href={!setup.survey ? "/khao-sat" : !setup.course ? "/mon-hoc" : "/lo-trinh"}
          action={!setup.survey ? "Làm khảo sát" : !setup.course ? "Thêm môn học" : "Chọn hướng học"}
        />
      </>
    );
  if (courses === undefined) return null;
  if (courses === null)
    return (
      <>
        <PlainHeader />
        <OfflineState onRetry={reload} />
      </>
    );
  return <PlanBody key={`${account}-${courseId}`} courseId={courseId} onConfirmed={() => complete("plan")} showNext={!setup.plan} />;
}

function PlanBody({ courseId, onConfirmed, showNext }: { courseId: string; onConfirmed: () => void; showNext: boolean }) {
  const toast = useToast();
  const course = encodeURIComponent(courseId);
  // loading → live (plan from PostgreSQL) | none (no plan for this week yet: offer to write one) | offline (the plan could not be loaded).
  const [mode, setMode] = useState<"loading" | "live" | "none" | "offline">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [days, setDays] = useState<PlanDay[]>(planDays);
  const [versions, setVersions] = useState<PlanVersion[]>(planVersions);
  const [meta, setMeta] = useState<PlanMeta>({ id: null, version: plan.version, title: plan.title, goal: plan.goal, budget: plan.budget });
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditForm | null>(null);
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const live = meta.id !== null;
  // Roadmap milestones (one per week up to the deadline), loaded only when the user expands the schedule.
  const [milestones, setMilestones] = useState<WeekMilestone[] | null>(null);
  const [deadlineIso, setDeadlineIso] = useState<string | null>(null);
  useEffect(() => {
    if (!expanded || !live || milestones !== null) return;
    let alive = true;
    api<{ goal?: { deadline: string } | null; active?: { milestones: WeekMilestone[] } | null }>(`/roadmap/current?course=${course}`).then((d) => {
      if (!alive) return;
      const m = d?.goal?.deadline?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      setDeadlineIso(m ? `${m[3]}-${m[2]}-${m[1]}` : null);
      setMilestones(d?.active?.milestones ?? []);
    });
    return () => {
      alive = false;
    };
  }, [expanded, live, milestones, course]);
  // Plans (drafts / confirmed) of the weeks after this one; each future week is written by Claude on request.
  const [futurePlans, setFuturePlans] = useState<Record<string, FuturePlan>>({});
  const [busyWeek, setBusyWeek] = useState<string | null>(null);
  const loadFuture = useCallback(async () => {
    const d = await api<{ weeks: FuturePlan[] }>(`/plan/weeks?course=${course}`);
    if (d) setFuturePlans(Object.fromEntries(d.weeks.map((w) => [w.weekStart, w])));
  }, [course]);
  useEffect(() => {
    if (expanded && live) void loadFuture();
  }, [expanded, live, loadFuture]);

  const monday = days[0]?.iso ?? null;
  const calWeeks: { start: string; ms: WeekMilestone | null; current: boolean; plan: FuturePlan | null }[] = monday
    ? milestones && milestones.length
      ? milestones.map((m) => {
          const start = weekStartFromRange(m.range, monday);
          return { start, ms: m, current: start === monday, plan: futurePlans[start] ?? null };
        })
      : [{ start: monday, ms: null, current: true, plan: null }]
    : [];
  if (monday && !calWeeks.some((w) => w.current)) calWeeks.unshift({ start: monday, ms: null, current: true, plan: null });
  const missingWeeks = calWeeks.filter((w) => !w.current && w.ms?.state === "next" && !w.plan);

  async function generateWeek(start: string): Promise<boolean> {
    setBusyWeek(start);
    const { data: d, error } = await apiOrError<{ weeks: FuturePlan[] }>(`/plan/generate?course=${course}&week=${start}`, { method: "POST" });
    setBusyWeek(null);
    if (!d) {
      toast.show(error ?? "Chưa soạn được kế hoạch cho tuần này.");
      return false;
    }
    setFuturePlans(Object.fromEntries(d.weeks.map((w) => [w.weekStart, w])));
    return true;
  }
  async function generateAll() {
    if (!window.confirm(`Soạn kế hoạch cho ${missingWeeks.length} tuần còn lại? Mỗi tuần là một lần gọi Claude và có thể mất vài chục giây. Các bản soạn là bản nháp, bạn xác nhận sau.`)) return;
    for (const w of missingWeeks) if (!(await generateWeek(w.start))) return;
    toast.show("Đã soạn xong các tuần còn lại. Hãy xem và xác nhận từng tuần.");
  }
  async function confirmWeek(p: FuturePlan) {
    setBusyWeek(p.weekStart);
    const { data, error } = await apiOrError<unknown>(`/plan/${p.planId}/confirm`, { method: "POST" });
    setBusyWeek(null);
    if (!data) return toast.show(error ?? "Chưa xác nhận được tuần này.");
    await loadFuture();
    toast.show("Đã xác nhận kế hoạch tuần.");
  }
  const curIdx = (milestones ?? []).findIndex((m) => m.state === "current");
  const msBefore = curIdx < 0 ? [] : (milestones ?? []).slice(0, curIdx);
  const msAfter = curIdx < 0 ? (milestones ?? []).filter((m) => m.state === "next") : (milestones ?? []).slice(curIdx + 1);

  function apply(d: PlanResponse) {
    setDays(d.days);
    setVersions(d.versions);
    setMeta({ id: d.plan.id, version: d.plan.version, title: d.plan.title, goal: d.plan.goal, budget: d.plan.budget, deadline: d.plan.deadline ?? null });
    return d.days;
  }

  // Weekly plan read from PostgreSQL. A failed refresh keeps the plan on screen; a failed first load shows the offline screen.
  const reload = useCallback(async () => {
    const { data: d, status, error } = await apiOrError<PlanResponse>(`/plan/current?course=${course}`);
    if (d) {
      setMode("live");
      return apply(d);
    }
    setLoadError(status === 0 ? null : error);
    setMode((m) => (status === 404 ? "none" : m === "live" ? "live" : "offline"));
    return null;
  }, [course]);

  // Asks Claude for this week's tasks (from the active roadmap, busy hours and budget); the result is a draft the student reviews.
  async function generate() {
    setGenerating(true);
    setGenError(null);
    const { data: d, error } = await apiOrError<PlanResponse>(`/plan/generate?course=${course}`, { method: "POST" });
    setGenerating(false);
    if (!d) {
      const msg = error ?? "Chưa soạn được kế hoạch tuần.";
      setGenError(msg); // stays on the page (a toast alone disappears before the student can read it)
      return toast.show(msg);
    }
    setMode("live");
    apply(d);
    toast.show(`Bản nháp phiên bản ${d.plan.version} đã sẵn sàng để bạn xem và sửa`);
  }

  useEffect(() => {
    void reload();
  }, [reload]);

  const draft = versions[0];
  const confirmed = draft.status === "Đang áp dụng";
  const localChecks = useMemo(() => validate(days, meta.budget, meta.deadline), [days, meta.budget, meta.deadline]);
  // Rules run at NestJS; if the API does not respond, use a local check with the same logic.
  const [remote, setRemote] = useState<{ days: PlanDay[]; checks: Check[] } | null>(null);
  useEffect(() => {
    let alive = true;
    validatePlan(days, meta.budget, meta.deadline).then((c) => alive && setRemote(c ? { days, checks: c } : null));
    return () => {
      alive = false;
    };
  }, [days, meta.budget, meta.deadline]);
  const fromServer = remote !== null && remote.days === days;
  const checks = fromServer ? remote.checks : localChecks;
  const blocked = checks.some((c) => c.blocking && !c.ok);
  const clashIds = useMemo(() => {
    const ids = new Set<string>();
    for (const d of days)
      for (const t of d.tasks)
        if (
          !t.done && !t.missed && d.busy.some((b) => b.allDay || (t.time && b.start && b.end && toMin(t.time) < toMin(b.end) && toMin(t.time) + t.minutes > toMin(b.start)))
        )
          ids.add(t.id);
    return ids;
  }, [days]);

  const selected = useMemo(() => {
    for (const d of days) {
      const t = d.tasks.find((x) => x.id === selectedId);
      if (t) return { task: t, day: d };
    }
    return null;
  }, [selectedId, days]);

  const detailRef = useRef<HTMLElement>(null);

  function select(id: string) {
    const willSelect = selectedId !== id;
    setSelectedId(willSelect ? id : null);
    if (willSelect && window.matchMedia("(max-width: 639px)").matches) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }), 50);
    }
  }

  async function confirm() {
    if (blocked) return;
    const { error } = await apiOrError(`/plan/${meta.id}/confirm`, { method: "POST" });
    if (error) return toast.show(error);
    await reload();
    if (showNext) setJustConfirmed(true);
    onConfirmed();
    toast.show(`Đã xác nhận, kế hoạch phiên bản ${draft.version} đang áp dụng`);
  }

  function openEdit() {
    if (!selected) {
      toast.show("Chọn một thẻ nhiệm vụ để sửa");
      return;
    }
    const { task, day } = selected;
    setEdit({ id: task.id, title: task.title, minutes: String(task.minutes), day: day.key, time: task.time ?? "" });
  }

  function report(next: PlanDay[]) {
    const fails = validate(next, meta.budget, meta.deadline).filter((c) => c.blocking && !c.ok);
    toast.show(fails.length ? `Đã kiểm tra lại: ${fails.map((f) => f.label.toLowerCase()).join(", ")}` : "Đã kiểm tra lại: mọi quy tắc chặn đều đạt");
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    const day = days.find((d) => d.key === edit.day);
    const { data, error } = await apiOrError<{ taskId: string }>(`/tasks/${edit.id}`, {
      method: "PUT",
      body: { title: edit.title, minutes: Number(edit.minutes), date: day?.iso, time: edit.time },
    });
    if (error || !data) return toast.show(error ?? "Không lưu được nhiệm vụ.");
    setEdit(null);
    const next = await reload();
    setSelectedId(data.taskId);
    if (next) report(next);
  }

  // Real data: ask Claude for a new draft of this week from the active roadmap; errors stay visible in the dialog.
  async function regenerate() {
    setRegenBusy(true);
    setRegenError(null);
    const { data: d, error } = await apiOrError<PlanResponse>(`/plan/generate?course=${course}`, { method: "POST" });
    setRegenBusy(false);
    if (!d) return setRegenError(error ?? "Chưa soạn được bản nháp mới. Bạn thử lại nhé.");
    setSelectedId(null);
    apply(d);
    setRegenOpen(false);
    toast.show(`Bản nháp phiên bản ${d.plan.version} đã sẵn sàng để bạn xem và sửa`);
  }

  // Same tasks, new hours: for when the student's free hours changed. No AI call.
  const [moving, setMoving] = useState(false);
  async function reschedule() {
    setMoving(true);
    const { data: d, error } = await apiOrError<PlanResponse & { moved: number }>(`/plan/reschedule?course=${course}`, { method: "POST" });
    setMoving(false);
    if (!d) return toast.show(error ?? "Chưa xếp lại được kế hoạch.");
    setSelectedId(null);
    apply(d);
    toast.show(`Đã chuyển ${d.moved} nhiệm vụ. Hãy xem và xác nhận bản nháp.`);
  }

  const allTasks = days.flatMap((d) => d.tasks);
  const doneCount = allTasks.filter((t) => t.done).length;

  if (mode === "loading")
    return (
      <>
        <PlainHeader />
        <p className="text-sm text-ink-500">Đang tải kế hoạch…</p>
      </>
    );
  if (mode === "offline")
    return (
      <>
        <PlainHeader />
        <OfflineState onRetry={reload} message={loadError} />
      </>
    );
  if (mode === "none")
    return (
      <>
      <PlainHeader />
      <div className="card flex flex-col items-center gap-4 px-6 py-12 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-indigo-50 text-indigo-600" aria-hidden>
          <CalendarPlus className="h-7 w-7" />
        </span>
        <div>
          <h2 className="text-xl font-semibold text-ink-900">Chưa có kế hoạch cho tuần này</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-ink-500">
            PersoAI soạn nhiệm vụ theo ngày từ cột mốc tuần này của lộ trình, tránh giờ bận và vừa quỹ giờ trong hồ sơ. Bạn xem, sửa rồi mới xác nhận.
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={generate} disabled={generating}>
          <CalendarPlus className="h-4 w-4" aria-hidden />
          {generating ? "Đang soạn kế hoạch…" : "Soạn kế hoạch tuần"}
        </button>
        {generating && <p className="text-xs text-ink-500">Mất khoảng 10–20 giây.</p>}
        {genError && !generating && (
          <p role="alert" className="max-w-xl rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
            {genError}
          </p>
        )}
      </div>
      </>
    );

  return (
    <div className="space-y-5">
      <section aria-label={TITLE} className="rounded-lg border border-line bg-white p-4 shadow-lift sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <header className="min-w-0 flex-1 basis-72">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="page-title">{TITLE}</h1>
              <span className={`pill ${confirmed ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`} role="status">
                {confirmed ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <Pencil className="h-3 w-3" aria-hidden />}
                {confirmed ? "Đang áp dụng" : "Bản nháp"} · phiên bản {draft.version}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-ink-500 [overflow-wrap:anywhere]">
              {meta.title.replace(`${TITLE} `, "")} · Mục tiêu: {meta.goal}
            </p>
          </header>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary px-3 py-2" title="Lập kế hoạch mới" onClick={() => setRegenOpen(true)}>
              <CalendarPlus className="h-4 w-4" aria-hidden />
              Soạn lại
            </button>
            {live && (
              <button type="button" className="btn-secondary px-3 py-2" title="Xếp lại theo giờ rảnh" onClick={() => void reschedule()} disabled={moving}>
                <CalendarClock className="h-4 w-4" aria-hidden />
                {moving ? "Đang xếp lại…" : "Xếp lại"}
              </button>
            )}
            <Link href="/gio-ranh" className="btn-secondary px-3 py-2" title="Sửa giờ rảnh trong tuần">
              <Clock className="h-4 w-4" aria-hidden />
              Giờ rảnh
            </Link>
            {!confirmed && (
              <button type="button" className="btn-primary px-3 py-2" onClick={confirm} disabled={blocked}>
                <CalendarCheck2 className="h-4 w-4" aria-hidden />
                Xác nhận
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink-500">
            {allTasks.length > 0 && (
              <>
                <span>
                  {doneCount}/{allTasks.length} nhiệm vụ xong
                </span>
                <ProgressBar className="w-40" done={doneCount} total={allTasks.length} label="Tiến độ tuần" color="bg-emerald-600" />
              </>
            )}
          </div>
          <button type="button" className="btn-ghost ml-auto px-3 py-1.5" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            {expanded ? "Thu gọn lịch" : "Xem nhiều tuần"}
          </button>
        </div>
      </section>

      {(showNext || justConfirmed) && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm" role="status">
          <span className="min-w-[220px] flex-1 text-ink-900">
            {justConfirmed
              ? "Thiết lập đã xong. Nhiệm vụ đầu tiên đang chờ bạn ở trang Hôm nay."
              : "Bước 4/4: xem bản nháp, sửa nếu cần rồi bấm Xác nhận. Kế hoạch chỉ được lưu khi mọi quy tắc chặn đều đạt."}
          </span>
          {justConfirmed && (
            <Link href="/" className="btn-primary px-3 py-1.5">
              Bắt đầu buổi học
            </Link>
          )}
        </div>
      )}
      {/* Rule checks are shown only when something needs the student's attention; all-pass stays hidden. */}
      {checks.some((c) => !c.ok) && (
      <FadeUp delay={0.05}>
        <section aria-labelledby="rules-heading" className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="rules-heading" className="label-eyebrow">
              {confirmed ? "Cần chú ý" : "Cần chú ý trước khi xác nhận"}
            </h2>
            {blocked && !confirmed && (
              <p className="text-xs font-semibold text-rose-600" role="alert">
                Chỉ xác nhận được khi mọi quy tắc chặn đều đạt.
              </p>
            )}
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {checks.filter((c) => !c.ok).map((r) => {
              const tone = r.ok ? "ok" : r.blocking ? "fail" : "warn";
              return (
                <li
                  key={r.id}
                  className={`flex items-start gap-2.5 rounded-2xl px-3 py-2.5 text-sm ${
                    tone === "ok" ? "bg-emerald-50/70 text-emerald-900" : tone === "fail" ? "bg-rose-50 text-rose-900 ring-1 ring-rose-200" : "bg-amber-50 text-amber-900 ring-1 ring-amber-200"
                  }`}
                >
                  {tone === "ok" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-label="Đạt" />
                  ) : tone === "fail" ? (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" aria-label="Không đạt, chặn xác nhận" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-label="Cảnh báo" />
                  )}
                  <span className="min-w-0">
                    <span className="font-semibold">{r.label}</span>
                    {r.detail && <span className="mt-0.5 block text-xs opacity-80">({r.detail})</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </FadeUp>
      )}

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_320px]">
        <FadeUp delay={0.1} className="min-w-0">
          <section aria-labelledby="week-heading" className="min-w-0">
            <h2 id="week-heading" className="sr-only">
              Lưới 7 ngày
            </h2>
            {expanded ? (
              <>
              <div className="hidden sm:block">
                {missingWeeks.length > 0 && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-white p-3 text-sm text-ink-700">
                    <span>{missingWeeks.length} tuần sau chưa có nhiệm vụ từng ngày.</span>
                    <button type="button" className="btn-primary" disabled={busyWeek !== null} onClick={() => void generateAll()}>
                      {busyWeek ? "Đang soạn…" : "Soạn tất cả tuần còn lại"}
                    </button>
                  </div>
                )}
                <MonthCalendar weeks={calWeeks} days={days} deadlineIso={deadlineIso} clashIds={clashIds} selectedId={selectedId} onSelect={select} loading={live && milestones === null} busyWeek={busyWeek} onGenerate={(s) => void generateWeek(s)} onConfirmWeek={(p) => void confirmWeek(p)} />
                {live && milestones !== null && milestones.length === 0 && (
                  <p className="mt-3 rounded-lg border border-dashed border-line-strong bg-white p-4 text-sm text-ink-500">
                    Chưa có lộ trình cho môn này nên chưa có các tuần tiếp theo. Hãy chọn hướng học ở trang <Link href="/lo-trinh" className="font-semibold text-indigo-600 underline">Lộ trình</Link>.
                  </p>
                )}
                {calWeeks.length > 1 && <p className="mt-2 text-xs text-ink-400">Tuần sau do Claude soạn thành bản nháp từ cột mốc lộ trình; bạn xem rồi bấm "Xác nhận tuần này".</p>}
              </div>
              <div className="space-y-6 sm:hidden">
                {msBefore.map((m) => (
                  <MilestoneCard key={m.week} m={m} />
                ))}
                <div>
                  <h3 className="mb-2 flex flex-wrap items-center gap-2 text-base font-bold text-ink-900">
                    {meta.title.replace("Kế hoạch tuần", "Tuần")} <span className="pill bg-indigo-50 text-indigo-700">Tuần hiện tại · kế hoạch chi tiết</span>
                  </h3>
              <ol className="space-y-3">
                {days.map((d) => (
                  <li key={d.key} className={`rounded-lg border p-4 ${d.rest ? "border-dashed border-line-strong bg-white" : "border-line bg-muted"}`}>
                    <h3 className="text-sm font-bold text-ink-900">
                      {d.full} <span className="font-medium text-ink-400">{d.date}</span>
                      <span className="ml-2 text-xs font-semibold text-ink-400">{d.tasks.reduce((s, t) => s + t.minutes, 0)} phút</span>
                    </h3>
                    {d.busy.map((b) => (
                      <p key={b.label} className="mt-2 flex items-center gap-1.5 text-xs font-medium text-ink-500">
                        <Lock className="h-3 w-3" aria-hidden /> Giờ bận: {b.label}
                      </p>
                    ))}
                    {d.tasks.length === 0 ? (
                      <p className="mt-2 text-sm text-ink-400">{d.rest ? "Ngày nghỉ" : "Chưa có nhiệm vụ"}</p>
                    ) : (
                      <ul className="mt-3 grid gap-3 lg:grid-cols-2">
                        {d.tasks.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={() => select(t.id)}
                              className={`w-full rounded-lg border bg-white p-3 text-left transition hover:border-indigo-600 ${selectedId === t.id ? "border-indigo-600 ring-2 ring-indigo-200" : "border-line"}`}
                            >
                              <span className="block text-sm font-bold text-ink-900 [overflow-wrap:anywhere]">{t.title}</span>
                              <span className="mt-1 block text-xs font-semibold text-ink-400">
                                {t.minutes} phút{t.time ? ` · ${t.time}` : ""}
                              </span>
                              {t.output && <span className="mt-2 block text-sm text-ink-700"><b>Đầu ra:</b> {t.output}</span>}
                              {t.criteria && <span className="mt-1 block text-sm text-ink-700"><b>Tiêu chí:</b> {t.criteria}</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
                </div>
                {msAfter.map((m) => (
                  <MilestoneCard key={m.week} m={m} />
                ))}
                {live && milestones === null && <p className="text-sm text-ink-500">Đang tải các tuần tiếp theo…</p>}
                {live && milestones !== null && milestones.length === 0 && (
                  <p className="rounded-lg border border-dashed border-line-strong bg-white p-4 text-sm text-ink-500">
                    Chưa có lộ trình cho môn này nên chưa có các tuần tiếp theo. Hãy chọn hướng học ở trang <Link href="/lo-trinh" className="font-semibold text-indigo-600 underline">Lộ trình</Link>.
                  </p>
                )}
                {msAfter.length > 0 && (
                  <p className="text-xs text-ink-400">Các tuần sau chỉ có mục tiêu theo lộ trình; kế hoạch chi tiết từng ngày được soạn khi tuần đó bắt đầu.</p>
                )}
              </div>
              </>
            ) : (
              <>
                <div className="hidden sm:block">
                  <WeekCalendar days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:hidden">
                  {days.map((d) => (
                    <DayColumn key={d.key} day={d} clashIds={clashIds} selectedId={selectedId} onSelect={select} />
                  ))}
                </div>
              </>
            )}
          </section>
        </FadeUp>

        <FadeUp delay={0.15} className="min-w-0 space-y-5">
          <aside ref={detailRef} aria-labelledby="detail-heading" aria-live="polite" className="card scroll-mt-24 p-5">
            <h2 id="detail-heading" className="label-eyebrow">
              Chi tiết nhiệm vụ
            </h2>
            {selected ? (
              <div key={selected.task.id}>
                <h3 className="mt-2 text-lg font-bold text-ink-900">{selected.task.title}</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="pill bg-indigo-50 text-indigo-700">
                    {selected.day.full} {selected.day.date}
                  </span>
                  <span className="pill bg-cyan-50 text-cyan-700">{selected.task.minutes} phút</span>
                  {selected.task.time && <span className="pill bg-slate-100 text-ink-500">{selected.task.time}</span>}
                  {selected.task.minutes < 15 && <span className="pill bg-amber-100 text-amber-800">⚠ Dưới 15 phút</span>}
                </div>
                <dl className="mt-4 grid gap-3 sm:grid-cols-3 2xl:grid-cols-1">
                  <div className="rounded-2xl bg-slate-50 p-3">
                    <dt className="flex items-center gap-1.5 text-xs font-semibold text-ink-500">
                      <Target className="h-3.5 w-3.5 text-violet-500" aria-hidden /> Đầu ra
                    </dt>
                    <dd className="mt-1 text-sm font-medium text-ink-900">{selected.task.output}</dd>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3">
                    <dt className="flex items-center gap-1.5 text-xs font-semibold text-ink-500">
                      <Flag className="h-3.5 w-3.5 text-cyan-500" aria-hidden /> Tiêu chí hoàn thành
                    </dt>
                    <dd className="mt-1 text-sm font-medium text-ink-900">{selected.task.criteria}</dd>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-3">
                    <dt className="flex items-center gap-1.5 text-xs font-semibold text-ink-500">
                      <FileText className="h-3.5 w-3.5 text-indigo-500" aria-hidden /> Tài liệu
                    </dt>
                    <dd className="mt-1 break-words text-sm font-semibold text-indigo-700">{selected.task.material}</dd>
                  </div>
                </dl>
                <button type="button" className="btn-secondary mt-4 w-full" onClick={openEdit}>
                  <Pencil className="h-4 w-4" aria-hidden />
                  Sửa nhiệm vụ này
                </button>
              </div>
            ) : (
              <div className="mt-3 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center">
                <MousePointerClick className="h-6 w-6 text-indigo-400" aria-hidden />
                <p className="text-sm font-medium text-ink-500">Chọn một thẻ nhiệm vụ để xem đầu ra, tiêu chí hoàn thành và tài liệu.</p>
              </div>
            )}
          </aside>

          <section aria-labelledby="history-heading" className="card p-5">
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              aria-expanded={showHistory}
              className="focus-ring flex w-full items-center justify-between gap-2 rounded-xl text-left"
            >
              <h2 id="history-heading" className="flex items-center gap-2 text-sm font-bold text-ink-900">
                <History className="h-4 w-4 text-indigo-500" aria-hidden />
                Lịch sử phiên bản
              </h2>
              <span className="text-xs font-semibold text-indigo-600">{showHistory ? "Ẩn" : `${versions.length} phiên bản`}</span>
            </button>
            {showHistory && (
              <ol className="mt-3 space-y-2">
                {versions.map((v) => (
                  <li key={v.version} className="rounded-2xl bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink-900">Phiên bản {v.version}</span>
                      <span className={`pill ${versionStyle[v.status]}`}>{v.status}</span>
                    </div>
                    <p className="mt-1 text-xs text-ink-500">
                      {v.date} · {v.note}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </FadeUp>
      </div>

      <Modal
        open={edit !== null}
        onClose={() => setEdit(null)}
        title="Sửa nhiệm vụ"
        description="Sau khi lưu, bộ kiểm tra quy tắc sẽ chạy lại."
        icon={<Pencil className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>
              Huỷ
            </button>
            <button type="submit" form="edit-form" className="btn-primary">
              Lưu và kiểm tra lại
            </button>
          </>
        }
      >
        {edit && (
          <form id="edit-form" onSubmit={saveEdit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ed-title" className="text-sm font-semibold text-ink-700">
                Tên nhiệm vụ
              </label>
              <input
                id="ed-title"
                value={edit.title}
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ed-day" className="text-sm font-semibold text-ink-700">
                Ngày
              </label>
              <select
                id="ed-day"
                value={edit.day}
                onChange={(e) => setEdit({ ...edit, day: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              >
                {days.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.full} {d.date}
                    {d.busy.some((b) => b.allDay) ? " (bận cả ngày)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ed-time" className="text-sm font-semibold text-ink-700">
                Giờ bắt đầu
              </label>
              <input
                id="ed-time"
                type="time"
                value={edit.time}
                onChange={(e) => setEdit({ ...edit, time: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ed-min" className="text-sm font-semibold text-ink-700">
                Số phút
              </label>
              <input
                id="ed-min"
                type="number"
                min={0}
                max={600}
                value={edit.minutes}
                onChange={(e) => setEdit({ ...edit, minutes: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              />
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={regenOpen}
        onClose={() => !regenBusy && setRegenOpen(false)}
        title="Soạn lại kế hoạch tuần"
        description={meta.title}
        icon={<CalendarPlus className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRegenOpen(false)} disabled={regenBusy}>
              Huỷ
            </button>
            <button type="button" className="btn-primary" onClick={regenerate} disabled={regenBusy}>
              {regenBusy ? "Đang soạn…" : "Soạn bản nháp mới"}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-700">
          <p>
            <span className="text-ink-500">Mục tiêu: </span>
            <span className="font-semibold text-ink-900">{meta.goal}</span>
          </p>
          <p>PersoAI soạn lại nhiệm vụ từ cột mốc tuần này của lộ trình, tránh giờ bận và vừa quỹ giờ trong hồ sơ. Bản hiện tại được giữ nguyên trong lịch sử; bản mới chỉ có hiệu lực khi bạn bấm Xác nhận.</p>
          {regenBusy && <p className="text-xs text-ink-500">Mất khoảng 10–20 giây.</p>}
          {regenError && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 font-medium text-rose-700 ring-1 ring-rose-200">
              {regenError}
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
