"use client";

import { AlertTriangle, ArrowDown, ArrowUp, CalendarPlus, Check, Clock, Lock, Pencil, X, XCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, apiOrError, validatePlan } from "@/lib/api";
import { realToday } from "@/lib/clock";
import { OfflineState } from "@/components/ui/OfflineState";
import { useCourseChoice } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { DropMenu } from "@/components/ui/DropMenu";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { useToast } from "@/components/ui/Toast";
import { plan, planDays, planVersions, type PlanDay, type PlanTask, type PlanVersion } from "@/lib/mock";

import type { Pair, Tr } from "@/lib/i18n";
import { useOnce } from "@/lib/hooks";
import { dayText, useLang } from "@/lib/i18n";

/* ---------- Rule validator (re-run after each edit) ---------- */

type Check = { id: string; ok: boolean; blocking: boolean; label: string; detail?: string };

function toMin(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function validate(days: PlanDay[], budget: number, deadline: string | null | undefined, tr: Tr): Check[] {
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
  const overlaps = days.flatMap((d) => {
    const timed = d.tasks.filter((t) => !t.missed && !t.done && t.time && t.minutes > 0).sort((a, b) => toMin(a.time!) - toMin(b.time!));
    return timed.flatMap((t, i) => {
      const before = timed.slice(0, i).find((x) => toMin(x.time!) + x.minutes > toMin(t.time!));
      return before ? [`${before.title} ${tr("và", "and")} ${t.title} (${tr(d.short, dayText(d.short, "en"))} ${t.time})`] : [];
    });
  });
  const short = tasks.filter((x) => x.t.minutes > 0 && x.t.minutes < 15);
  const onRest = tasks.filter(({ t, d }) => d.restDay && !t.done);
  const late = deadline ? tasks.filter(({ d }) => d.iso && d.iso > deadline) : [];

  const checks: Check[] = [
    { id: "budget", ok: total <= budget, blocking: true, label: tr(`Ngân sách ${total}/${budget} phút`, `Budget ${total}/${budget} min`) },
    {
      id: "busy",
      ok: clashes.length === 0,
      blocking: true,
      label: clashes.length === 0 ? tr("Không trùng giờ bận", "No clash with busy hours") : tr("Trùng giờ bận", "Clashes with busy hours"),
      detail: clashes.length ? clashes.map(({ t, d }) => `${t.title} (${tr(d.short, dayText(d.short, "en"))})`).join(", ") : undefined,
    },
    {
      id: "overlap",
      ok: overlaps.length === 0,
      blocking: true,
      label: overlaps.length === 0 ? tr("Các nhiệm vụ không trùng giờ nhau", "No two tasks at the same hour") : tr("Hai nhiệm vụ trùng giờ nhau", "Two tasks at the same hour"),
      detail: overlaps.length ? overlaps.join(", ") : undefined,
    },
    {
      id: "deadline",
      ok: late.length === 0,
      blocking: true,
      label: late.length === 0 ? tr("Trước hạn chót", "Before the deadline") : tr("Có nhiệm vụ sau hạn chót", "Tasks after the deadline"),
      detail: late.length ? late.map(({ t, d }) => `${t.title} (${tr(d.full, dayText(d.full, "en"))})`).join(", ") : undefined,
    },
    {
      id: "short",
      ok: short.length === 0,
      blocking: false,
      label: short.length === 0 ? tr("Không có nhiệm vụ dưới 15 phút", "No task under 15 minutes") : tr("Có nhiệm vụ dưới 15 phút", "Tasks under 15 minutes"),
      detail: short.length ? short.map(({ t, d }) => `${t.title}, ${t.minutes} ${tr("phút", "min")}, ${tr(d.full, dayText(d.full, "en"))}`).join("; ") : undefined,
    },
  ];
  if (onRest.length)
    checks.push({ id: "rest", ok: false, blocking: false, label: tr("Có nhiệm vụ vào ngày nghỉ trong hồ sơ", "Tasks on a rest day of your profile"), detail: onRest.map(({ t, d }) => `${t.title} (${tr(d.full, dayText(d.full, "en"))})`).join(", ") });
  if (missing.length) {
    checks.splice(3, 0, { id: "fields", ok: false, blocking: true, label: tr("Thiếu thông tin nhiệm vụ", "Incomplete tasks"), detail: tr(`${missing.length} nhiệm vụ thiếu tên hoặc số phút`, `${missing.length} tasks lack a name or minutes`) });
  }
  return checks;
}

/* ---------- Week board: 7 days × morning / afternoon / evening ---------- */

type Cards = { days: PlanDay[]; clashIds: Set<string>; selectedId: string | null; onSelect: (id: string) => void };

const PARTS: { name: Pair; hours: Pair; from: number; to: number }[] = [
  { name: ["Sáng", "Morning"], hours: ["trước 12:00", "before 12:00"], from: 0, to: 720 },
  { name: ["Chiều", "Afternoon"], hours: ["12:00–18:00", "12:00–18:00"], from: 720, to: 1080 },
  { name: ["Tối", "Evening"], hours: ["sau 18:00", "after 18:00"], from: 1080, to: 1440 },
];

/** A busy slot in words. One that only has a time ("18:00–22:00", "cả ngày") gets "Bận" in front, so it cannot be read as study time. */
function BusyText({ label }: { label: string }) {
  const { tr, lang } = useLang();
  const bare = /^(\d|cả ngày)/i.test(label);
  return (
    <>
      {bare ? tr("Bận ", "Busy ") : <span className="sr-only">{tr("Giờ bận: ", "Busy: ")}</span>}
      {dayText(label, lang)}
    </>
  );
}

/** How a task is drawn everywhere on the page: red = clashes with busy hours, amber = under 15 minutes. */
function cardTone(t: PlanTask, clash: boolean, selected: boolean) {
  const tone = clash ? "border-rose-400 bg-rose-50" : t.minutes < 15 ? "border-amber-400 bg-amber-50" : t.done || t.missed ? "border-line bg-white" : "border-indigo-200 bg-indigo-50";
  return `${tone} ${selected ? "ring-2 ring-indigo-600" : "hover:border-indigo-600"}`;
}

function TaskCardButton({ task: t, clash, selected, onSelect, wide }: { task: PlanTask; clash: boolean; selected: boolean; onSelect: () => void; wide?: boolean }) {
  const { tr } = useLang();
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={`focus-ring w-full rounded-lg border text-left transition-colors ${wide ? "flex items-center justify-between gap-3 px-3 py-3" : "block px-2.5 py-2"} ${cardTone(t, clash, selected)}`}>
      <span className={`min-w-0 text-[13px] font-semibold leading-snug [overflow-wrap:anywhere] ${wide ? "sm:text-sm" : "block"} ${t.missed ? "text-ink-500 line-through" : t.done ? "text-ink-500" : "text-ink-900"}`}>
        {t.done && <Check className="mr-1 inline h-3.5 w-3.5 text-emerald-600" aria-label={tr("Đã xong", "Done")} />}
        {t.title}
        {clash && <span className="sr-only">{tr(" (trùng giờ bận)", " (clashes with busy hours)")}</span>}
      </span>
      <span className={`text-[13px] text-ink-500 ${wide ? "shrink-0" : "mt-0.5 block"}`}>
        {t.time ? `${t.time} · ` : ""}
        {t.minutes}′
      </span>
    </button>
  );
}

function WeekBoard({ days, clashIds, selectedId, onSelect }: Cards) {
  const { tr, lang } = useLang();
  const todayIso = realToday().iso;
  const untimed = days.some((d) => d.tasks.some((t) => !t.time));
  const cols = "grid grid-cols-[84px_repeat(7,minmax(96px,1fr))]";
  const cell = "min-w-0 space-y-1.5 border-l border-line p-1.5";
  const card = (t: PlanTask) => <TaskCardButton key={t.id} task={t} clash={clashIds.has(t.id)} selected={selectedId === t.id} onSelect={() => onSelect(t.id)} />;
  return (
    <div className="scrollbar-thin overflow-x-auto rounded-lg border border-line bg-white" role="region" aria-label={tr("Lịch tuần theo buổi", "Week by part of day")} tabIndex={0}>
      <div className="min-w-[760px]">
        <div className={cols}>
          <div />
          {days.map((d) => (
            <h3 key={d.key} className={`border-l border-line py-2.5 text-center text-sm ${d.iso === todayIso ? "text-indigo-600" : "text-ink-900"}`}>
              <span className="font-semibold">{dayText(d.short, lang)}</span> <span className={d.iso === todayIso ? "" : "text-ink-500"}>{d.date.split("/")[0]}</span>
              {d.iso === todayIso && <span className="sr-only"> ({tr("hôm nay", "today")})</span>}
            </h3>
          ))}
        </div>
        {PARTS.map((p, row) => (
          <div key={p.name[0]} className={`${cols} border-t border-line`}>
            <div className="p-3 text-[13px] leading-snug">
              <p className="font-semibold text-ink-900">{tr(...p.name)}</p>
              <p className="text-ink-500">{tr(...p.hours)}</p>
            </div>
            {days.map((d) => {
              const busy = d.busy.filter((b) => b.allDay || (b.start && b.end && toMin(b.start) < p.to && toMin(b.end) > p.from));
              // The reason is written once: in the first part of the day it covers.
              const named = busy.filter((b) => (b.allDay ? row === 0 : toMin(b.start!) >= p.from || row === 0));
              return (
                <div key={d.key} className={`${cell} min-h-[72px] ${busy.length || d.rest ? "bg-muted" : ""}`}>
                  {named.map((b) => (
                    <p key={b.label} className="px-1 pt-1 text-[13px] leading-snug text-ink-500 [overflow-wrap:anywhere]">
                      <BusyText label={b.label} />
                    </p>
                  ))}
                  {row === 0 && d.rest && !d.busy.length && <p className="px-1 pt-1 text-[13px] text-ink-500">{tr("Nghỉ", "Rest")}</p>}
                  {d.tasks.filter((t) => t.time && toMin(t.time) >= p.from && toMin(t.time) < p.to).map(card)}
                </div>
              );
            })}
          </div>
        ))}
        {untimed && (
          <div className={`${cols} border-t border-line`}>
            <p className="p-3 text-[13px] font-semibold leading-snug text-ink-900">{tr("Chưa có giờ", "No time set")}</p>
            {days.map((d) => (
              <div key={d.key} className={cell}>
                {d.tasks.filter((t) => !t.time).map(card)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The same week as a list, for narrow screens; the details open under the chosen task. */
function WeekAgenda({ days, clashIds, selectedId, onSelect, detail }: Cards & { detail: React.ReactNode }) {
  const { tr, lang } = useLang();
  const todayIso = realToday().iso;
  return (
    <ol className="divide-y divide-line border-y border-line">
      {days.map((d) => (
        <li key={d.key} className="flex gap-3 py-2.5">
          <h3 className={`w-9 shrink-0 pt-1.5 text-center text-sm leading-5 ${d.iso === todayIso ? "text-indigo-600" : "text-ink-900"}`}>
            <span className="block font-semibold">{dayText(d.short, lang)}</span>
            <span className={`block ${d.iso === todayIso ? "" : "text-ink-500"}`}>{d.date.split("/")[0]}</span>
          </h3>
          <div className="min-w-0 flex-1 space-y-1.5">
            {d.tasks.map((t) => (
              <div key={t.id}>
                <TaskCardButton wide task={t} clash={clashIds.has(t.id)} selected={selectedId === t.id} onSelect={() => onSelect(t.id)} />
                {selectedId === t.id && <div className="mt-1.5">{detail}</div>}
              </div>
            ))}
            {d.busy.map((b) => (
              <p key={b.label} className="py-2 text-sm text-ink-500 [overflow-wrap:anywhere]">
                <BusyText label={b.label} />
              </p>
            ))}
            {d.tasks.length === 0 && d.busy.length === 0 && <p className="py-2 text-sm text-ink-500">{d.rest ? tr("Nghỉ", "Rest") : tr("Chưa có nhiệm vụ", "No tasks")}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ---------- Calendar view (time grid, like Google Calendar's week view) ---------- */

const HOUR_PX = 56;
const fmt = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function WeekCalendar({ days, clashIds, selectedId, onSelect }: { days: PlanDay[]; clashIds: Set<string>; selectedId: string | null; onSelect: (id: string) => void }) {
  const { tr, lang } = useLang();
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
  const cols = "grid grid-cols-[44px_repeat(7,minmax(88px,1fr))]";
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
            {above.length} {tr("nhiệm vụ sớm hơn", "earlier tasks")}
          </button>
        </div>
      )}
      <div ref={scroller} onScroll={measure} className="scrollbar-thin max-h-[600px] overflow-auto rounded-lg border border-line bg-white" role="region" aria-label={tr("Lịch tuần dạng calendar, cuộn lên xuống để xem các giờ, cuộn ngang nếu màn hình hẹp", "Week calendar: scroll up and down for hours, sideways on narrow screens")} tabIndex={0}>
        <div className="min-w-[660px]">
          <div ref={head} className={`${cols} sticky top-0 z-20 border-b border-line bg-white`}>
            <div />
            {days.map((d) => {
              const isToday = d.iso === todayIso;
              const unscheduled = d.tasks.filter((t) => !t.time);
              const allDay = d.busy.filter((b) => b.allDay);
              return (
                <div key={d.key} className="min-w-0 border-l border-line px-1.5 pb-2 pt-2 text-center">
                  <div className={`text-[11px] font-bold uppercase tracking-wide ${isToday ? "text-indigo-600" : "text-ink-500"}`}>{dayText(d.short, lang)}</div>
                  <div className={`mx-auto mt-0.5 flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${isToday ? "bg-indigo-600 text-white" : "text-ink-900"}`}>
                    {d.date.split("/")[0]}
                    <span className="sr-only"> ({dayText(d.full, lang)} {d.date})</span>
                  </div>
                  <div className="mt-1 space-y-1 text-left">
                    {allDay.map((b) => (
                      <div key={dayText(b.label, lang)} className="flex items-center gap-1 truncate rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-500">
                        <Lock className="h-3 w-3 shrink-0" aria-hidden /> <span className="truncate">{dayText(b.label, lang)}</span>
                      </div>
                    ))}
                    {unscheduled.map((t) => (
                      <button key={t.id} type="button" onClick={() => onSelect(t.id)} className={`focus-ring block w-full rounded px-1.5 py-0.5 text-left text-[11px] font-semibold [overflow-wrap:anywhere] ${selectedId === t.id ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-700"}`}>
                        {t.title} · {t.minutes}′
                      </button>
                    ))}
                    {d.rest && d.tasks.length === 0 && allDay.length === 0 && <div className="text-center text-[11px] font-semibold text-ink-400">{tr("Nghỉ", "Rest")}</div>}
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
                style={{ height: hours.length * HOUR_PX, backgroundImage: `repeating-linear-gradient(to bottom, rgb(var(--border-line-DEFAULT, 218 225 237)) 0 1px, transparent 1px ${HOUR_PX}px)` }}
              >
                {d.busy.filter((b) => !b.allDay && b.start && b.end).map((b) => (
                  <div
                    key={`${dayText(b.label, lang)}-${b.start}`}
                    className="absolute inset-x-0.5 overflow-hidden rounded bg-slate-100 px-1.5 py-1 text-[11px] font-medium text-ink-500"
                    style={{
                      top: top(toMin(b.start!)),
                      height: Math.max((toMin(b.end!) - toMin(b.start!)) * px, 20),
                      backgroundImage: "repeating-linear-gradient(135deg, rgba(100,108,143,0.08) 0 6px, transparent 6px 12px)",
                    }}
                  >
                    <span className="sr-only">{tr("Giờ bận: ", "Busy: ")}</span>
                    <span className="flex items-start gap-1 [overflow-wrap:anywhere]">
                      <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {dayText(b.label, lang)}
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
                      {/* Only whole lines, ending in "…": the full name is in the tooltip and in the details. */}
                      <span className="overflow-hidden text-[12px] font-bold leading-[15px] [overflow-wrap:anywhere]" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: Math.max(1, Math.floor((h - 10 - (h >= 46 ? 18 : 0)) / 15)) }}>{t.title}</span>
                      {h >= 46 && <span className={`mt-0.5 block truncate text-[11px] font-semibold ${sel ? "text-white/90" : "text-indigo-700"}`}>{t.time}–{fmt(s + t.minutes)} · {t.minutes}′</span>}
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
            {below.length} {tr("nhiệm vụ muộn hơn", "later tasks")}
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

const WEEK_HEAD = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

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
  const { tr, lang } = useLang();
  const todayIso = realToday().iso;
  return (
    <div className="scrollbar-thin max-h-[680px] overflow-auto rounded-lg border border-line bg-white" role="region" aria-label={tr("Lịch nhiều tuần đến ngày kết thúc, cuộn lên xuống để xem tiếp", "Multi-week calendar up to the deadline, scroll to see more")} tabIndex={0}>
      <div className="min-w-[760px]">
        <div className="sticky top-0 z-10 grid grid-cols-7 border-b border-line bg-white">
          {WEEK_HEAD.map((h) => (
            <div key={h} className="px-2 py-2 text-center text-[11px] font-bold uppercase tracking-wide text-ink-500">
              {dayText(h, lang)}
            </div>
          ))}
        </div>
        {weeks.map((w) => (
          <section key={w.start} aria-label={tr(`Tuần từ ${w.start}`, `Week from ${w.start}`)} className={`border-b border-line last:border-b-0 ${w.current ? "bg-indigo-50/30" : ""}`}>
            {w.ms ? (
              <div className={`mx-1 mt-1 flex flex-wrap items-start justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12px] [overflow-wrap:anywhere] ${w.current ? "bg-indigo-600 text-white" : w.ms.state === "done" ? "bg-emerald-100 text-emerald-900" : w.ms.state === "behind" ? "bg-amber-100 text-amber-900" : "bg-indigo-100 text-indigo-900"}`}>
                <span className="min-w-0 flex-1">
                  <b>{tr("Tuần", "Week")} {w.ms.week}</b> · {w.ms.topic || tr("Chưa đặt chủ đề", "No topic yet")} · {w.ms.minutes} {tr("phút", "min")}{w.current ? tr(" · tuần hiện tại", " · current week") : ""}
                  {w.plan && <> · <b>{statusText(w.plan.status, tr)}</b></>}
                  {w.ms.output && <span className="block font-medium opacity-90">{tr("Đầu ra:", "Output:")} {w.ms.output}{w.ms.check ? ` · ${tr("Kiểm tra", "Check")}: ${w.ms.check}` : ""}</span>}
                </span>
                {!w.current && w.ms.state === "next" && !w.plan && (
                  <button type="button" className="focus-ring shrink-0 rounded bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 shadow-soft disabled:opacity-60" disabled={busyWeek !== null} onClick={() => onGenerate(w.start)}>
                    {busyWeek === w.start ? tr("Đang soạn…", "Drafting…") : tr("Soạn kế hoạch tuần này", "Draft this week")}
                  </button>
                )}
                {!w.current && w.plan && w.plan.status === "Bản nháp" && (
                  <button type="button" className="focus-ring shrink-0 rounded bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 shadow-soft disabled:opacity-60" disabled={busyWeek !== null} onClick={() => onConfirmWeek(w.plan!)}>
                    {busyWeek === w.start ? tr("Đang xác nhận…", "Confirming…") : tr("Xác nhận tuần này", "Confirm this week")}
                  </button>
                )}
              </div>
            ) : w.current ? (
              <div className="mx-1 mt-1 rounded-md bg-indigo-600 px-2.5 py-1.5 text-[12px] font-bold text-white">{tr("Tuần hiện tại", "Current week")}</div>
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
                    {isDeadline && <div className="mt-1 rounded bg-rose-100 px-1.5 py-0.5 text-center text-[11px] font-bold text-rose-700">{tr("Hạn chót", "Deadline")}</div>}
                    {day && (
                      <div className="mt-1 space-y-1">
                        {day.busy.map((b) => (
                          <div key={dayText(b.label, lang)} className="flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-500 [overflow-wrap:anywhere]">
                            <Lock className="h-3 w-3 shrink-0" aria-hidden /> {dayText(b.label, lang)}
                          </div>
                        ))}
                        {day.tasks.map((t) =>
                          w.current ? (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => onSelect(t.id)}
                              aria-pressed={selectedId === t.id}
                              title={`${t.title} · ${t.minutes} ${tr("phút", "min")}`}
                              className={`focus-ring block w-full rounded px-1.5 py-0.5 text-left text-[11px] font-semibold leading-snug [overflow-wrap:anywhere] ${selectedId === t.id ? "bg-indigo-600 text-white" : clashIds.has(t.id) ? "bg-rose-100 text-rose-800" : "bg-indigo-100 text-indigo-900"}`}
                            >
                              {t.time && <span className="opacity-90">{t.time} </span>}
                              {t.title}
                            </button>
                          ) : (
                            <div key={t.id} title={`${t.title} · ${t.minutes} ${tr("phút", "min")}${t.output ? ` · ${tr("Đầu ra", "Output")}: ${t.output}` : ""}`} className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold leading-snug text-indigo-900 [overflow-wrap:anywhere]">
                              {t.time && <span className="opacity-90">{t.time} </span>}
                              {t.title}
                            </div>
                          ),
                        )}
                        {day.rest && day.tasks.length === 0 && day.busy.length === 0 && <div className="text-center text-[11px] font-semibold text-ink-400">{tr("Nghỉ", "Rest")}</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {loading && <p className="px-3 py-2 text-sm text-ink-500">{tr("Đang tải các tuần tiếp theo…", "Loading the following weeks…")}</p>}
      </div>
    </div>
  );
}

type WeekMilestone = { week: number; range: string; topic: string; minutes: number; output: string; check: string; state: "done" | "current" | "next" | "behind" };
const milestoneState: Record<WeekMilestone["state"], Pair> = { done: ["Đã xong", "Done"], current: ["Đang học", "In progress"], next: ["Sắp tới", "Upcoming"], behind: ["Chậm", "Behind"] };

function MilestoneCard({ m }: { m: WeekMilestone }) {
  const { tr } = useLang();
  return (
    <div className="rounded-lg border border-line bg-white p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-base font-bold text-ink-900">
        {tr("Tuần", "Week")} {m.week} · {m.range}
        <span className={`pill ${m.state === "done" ? "bg-emerald-50 text-emerald-700" : m.state === "behind" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-ink-500"}`}>{tr(...milestoneState[m.state])}</span>
      </h3>
      <p className="mt-1 text-sm font-semibold text-ink-900">{m.topic || tr("Chưa đặt chủ đề", "No topic yet")}</p>
      <p className="mt-1 text-xs font-semibold text-ink-400">{tr("Mục tiêu", "Target")} {m.minutes} {tr("phút", "min")}</p>
      {m.output && <p className="mt-2 text-sm text-ink-700"><b>{tr("Đầu ra:", "Output:")}</b> {m.output}</p>}
      {m.check && <p className="mt-1 text-sm text-ink-700"><b>{tr("Kiểm tra:", "Check:")}</b> {m.check}</p>}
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
type PlanMeta = { id: number | null; version: number; title: string; goal: string; budget: number; deadline?: string | null; /** Minutes the roadmap asks for this week. */ target?: number | null };
type PlanResponse = { plan: PlanMeta & { status: string }; days: PlanDay[]; versions: PlanVersion[] };

const TITLE: Pair = ["Kế hoạch tuần", "Weekly plan"];
const VERSION_STATUS: Record<PlanVersion["status"], Pair> = { "Bản nháp": ["Bản nháp", "Draft"], "Đang áp dụng": ["Đang áp dụng", "Active"], "Đã thay thế": ["Đã thay thế", "Replaced"], "Đã bỏ": ["Đã bỏ", "Discarded"] };
/** A status sent by the server as Vietnamese text. */
const statusText = (status: string, tr: Tr) => (status in VERSION_STATUS ? tr(...VERSION_STATUS[status as PlanVersion["status"]]) : status);

// Header for the states without a plan card (not set up, loading, no plan this week).
function PlainHeader() {
  const { tr } = useLang();
  return (
    <PageHeader
      hideTitle="always"
      title={tr(...TITLE)}
      description={tr("Nhiệm vụ theo ngày, xếp vào giờ rảnh của bạn.", "Daily tasks, placed in your free hours.")}
      actions={
        <Link href="/gio-ranh" className="btn-ghost">
          <Clock className="h-4 w-4" aria-hidden />
          {tr("Giờ rảnh", "Free hours")}
        </Link>
      }
    />
  );
}

export function PlanView() {
  const { tr } = useLang();
  const { ready, setup, account, complete } = useDemo();
  const { courses, courseId, reload } = useCourseChoice();
  if (!ready) return null;
  if (!setup.roadmap)
    return (
      <>
        <PlainHeader />
        <EmptyState
          icon={<CalendarPlus className="h-8 w-8" />}
          title={tr("Không có kế hoạch hoạt động", "No active plan")}
          text={tr("Kế hoạch tuần được soạn từ cột mốc của lộ trình đã xác nhận. Hãy chọn hướng học và xác nhận lộ trình trước.", "A weekly plan is drafted from the milestones of a confirmed roadmap. Pick a direction and confirm the roadmap first.")}
          href={!setup.survey ? "/khao-sat" : !setup.course ? "/mon-hoc" : "/lo-trinh"}
          action={!setup.survey ? tr("Làm khảo sát", "Take the survey") : !setup.course ? tr("Thêm môn học", "Add a course") : tr("Chọn hướng học", "Pick a direction")}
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

type BudgetInfo = { weekStart: string; budget: number; used: number; left: number; needed: number };

/** Shown before drafting when the week has less left than the milestone asks: keep the budget, or add minutes to this week. */
function BudgetDialog({ ask, query, onDone }: { ask: BudgetInfo | null; query: string; onDone: (go: boolean) => void }) {
  const { tr } = useLang();
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ask) return;
    setExtra(String(Math.max(15, ask.needed - ask.left)));
    setError(null);
  }, [ask]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error: failed } = await apiOrError<BudgetInfo>(`/plan/budget?${query}`, { method: "POST", body: { extra: Number(extra) } });
    setBusy(false);
    if (!data) return setError(failed);
    onDone(true);
  }

  return (
    <Modal
      open={ask !== null}
      onClose={() => !busy && onDone(false)}
      title={tr("Quỹ giờ tuần này còn ít", "Not much time left this week")}
      icon={<Clock className="h-5 w-5" />}
      footer={
        <>
          {ask && ask.left >= 15 && (
            <button type="button" className="btn-secondary" onClick={() => onDone(true)} disabled={busy}>
              {tr(`Giữ quỹ hiện tại (${ask.left} phút)`, `Keep the budget (${ask.left} min)`)}
            </button>
          )}
          <button type="submit" form="budget-form" className="btn-primary" disabled={busy}>
            {tr("Thêm quỹ và soạn", "Add time and draft")}
          </button>
        </>
      }
    >
      {ask && (
        <form id="budget-form" onSubmit={add} className="space-y-3 text-sm text-ink-700">
          <p>
            {tr(`Quỹ ${ask.budget} phút, môn khác đã dùng ${ask.used} phút, còn `, `Budget ${ask.budget} min, other courses use ${ask.used} min, left: `)}
            <b>{ask.left} {tr("phút", "min")}</b>
            {tr(`. Cột mốc tuần này cần khoảng ${ask.needed} phút.`, `. This week's milestone needs about ${ask.needed} min.`)}
          </p>
          <div>
            <label htmlFor="budget-extra" className="font-semibold">
              {tr("Số phút thêm (chỉ cho tuần này)", "Minutes to add (this week only)")}
            </label>
            <input
              id="budget-extra"
              type="number"
              required
              min={15}
              max={Math.max(15, 2400 - ask.budget)}
              step={1}
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            />
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 font-medium text-rose-700 ring-1 ring-rose-200">
              {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}

function PlanBody({ courseId, onConfirmed, showNext }: { courseId: string; onConfirmed: () => void; showNext: boolean }) {
  const { tr, lang } = useLang();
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
  // "hours" needs the width of a tablet; phones show the day list instead.
  const [view, setView] = useState<"week" | "hours" | "weeks">("week");
  const expanded = view === "weeks";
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

  const [budgetAsk, setBudgetAsk] = useState<{ info: BudgetInfo; query: string; done: (go: boolean) => void } | null>(null);
  // Drafts a plan; when the week is short of time the student chooses first. null = they closed the question.
  async function draftPlan<T>(week?: string) {
    const query = `course=${course}${week ? `&week=${week}` : ""}`;
    const info = await api<BudgetInfo>(`/plan/budget?${query}`);
    if (info && info.left < info.needed) {
      const go = await new Promise<boolean>((done) => setBudgetAsk({ info, query, done }));
      setBudgetAsk(null);
      if (!go) return null;
    }
    return apiOrError<T>(`/plan/generate?${query}`, { method: "POST" });
  }
  const budgetDialog = <BudgetDialog ask={budgetAsk?.info ?? null} query={budgetAsk?.query ?? ""} onDone={(go) => budgetAsk?.done(go)} />;

  async function generateWeek(start: string): Promise<boolean> {
    setBusyWeek(start);
    const result = await draftPlan<{ weeks: FuturePlan[] }>(start);
    setBusyWeek(null);
    if (!result) return false;
    const { data: d, error } = result;
    if (!d) {
      toast.fail(error ?? tr("Chưa soạn được kế hoạch cho tuần này.", "Could not draft a plan for this week."));
      return false;
    }
    setFuturePlans(Object.fromEntries(d.weeks.map((w) => [w.weekStart, w])));
    return true;
  }
  async function generateAll() {
    if (!window.confirm(tr(`Soạn kế hoạch cho ${missingWeeks.length} tuần còn lại? Mỗi tuần là một lần gọi Claude và có thể mất vài chục giây. Các bản soạn là bản nháp, bạn xác nhận sau.`, `Draft plans for the ${missingWeeks.length} remaining weeks? Each week is one Claude call and may take tens of seconds. They are drafts for you to confirm later.`))) return;
    for (const w of missingWeeks) if (!(await generateWeek(w.start))) return;
    toast.show(tr("Đã soạn xong các tuần còn lại. Hãy xem và xác nhận từng tuần.", "The remaining weeks are drafted. Review and confirm each one."));
  }
  async function confirmWeek(p: FuturePlan) {
    setBusyWeek(p.weekStart);
    const { data, error } = await apiOrError<unknown>(`/plan/${p.planId}/confirm`, { method: "POST" });
    setBusyWeek(null);
    if (!data) return toast.fail(error ?? tr("Chưa xác nhận được tuần này.", "Could not confirm this week."));
    await loadFuture();
    toast.show(tr("Đã xác nhận kế hoạch tuần.", "Weekly plan confirmed."));
  }
  const curIdx = (milestones ?? []).findIndex((m) => m.state === "current");
  const msBefore = curIdx < 0 ? [] : (milestones ?? []).slice(0, curIdx);
  const msAfter = curIdx < 0 ? (milestones ?? []).filter((m) => m.state === "next") : (milestones ?? []).slice(curIdx + 1);

  function apply(d: PlanResponse) {
    setDays(d.days);
    setVersions(d.versions);
    setMeta({ id: d.plan.id, version: d.plan.version, title: d.plan.title, goal: d.plan.goal, budget: d.plan.budget, deadline: d.plan.deadline ?? null, target: d.plan.target ?? null });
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
    const result = await draftPlan<PlanResponse>();
    setGenerating(false);
    if (!result) return;
    const { data: d, error } = result;
    if (!d) {
      const msg = error ?? tr("Chưa soạn được kế hoạch tuần.", "Could not draft the weekly plan.");
      setGenError(msg); // stays on the page (a toast alone disappears before the student can read it)
      return toast.fail(msg);
    }
    setMode("live");
    apply(d);
    toast.show(tr(`Bản nháp phiên bản ${d.plan.version} đã sẵn sàng để bạn xem và sửa`, `Draft version ${d.plan.version} is ready to review and edit`));
  }

  useEffect(() => {
    void reload();
  }, [reload]);

  const draft = versions[0];
  const confirmed = draft.status === "Đang áp dụng";
  const localChecks = useMemo(() => validate(days, meta.budget, meta.deadline, tr), [days, meta.budget, meta.deadline, tr]);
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
    // Below xl the details sit under the calendar (the day list opens them in place).
    if (willSelect && !window.matchMedia("(min-width: 1280px)").matches) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.setTimeout(() => detailRef.current?.offsetParent && detailRef.current.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" }), 50);
    }
  }

  const once = useOnce();
  async function confirm() {
    if (blocked) return;
    const { error } = await apiOrError(`/plan/${meta.id}/confirm`, { method: "POST" });
    if (error) return toast.fail(error);
    await reload();
    if (showNext) setJustConfirmed(true);
    onConfirmed();
    toast.show(tr(`Đã xác nhận, kế hoạch phiên bản ${draft.version} đang áp dụng`, `Confirmed: plan version ${draft.version} is now active`));
  }

  function openEdit() {
    if (!selected) {
      toast.note(tr("Chọn một thẻ nhiệm vụ để sửa", "Select a task card to edit"));
      return;
    }
    const { task, day } = selected;
    setEdit({ id: task.id, title: task.title, minutes: String(task.minutes), day: day.key, time: task.time ?? "" });
  }

  function report(next: PlanDay[]) {
    const fails = validate(next, meta.budget, meta.deadline, tr).filter((c) => c.blocking && !c.ok);
    (fails.length ? toast.fail : toast.show)(fails.length ? `${tr("Đã kiểm tra lại", "Rechecked")}: ${fails.map((f) => f.label.toLowerCase()).join(", ")}` : tr("Đã kiểm tra lại: mọi quy tắc chặn đều đạt", "Rechecked: all blocking rules pass"));
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!edit) return;
    const day = days.find((d) => d.key === edit.day);
    const { data, error } = await apiOrError<{ taskId: string }>(`/tasks/${edit.id}`, {
      method: "PUT",
      body: { title: edit.title, minutes: Number(edit.minutes), date: day?.iso, time: edit.time },
    });
    if (error || !data) return toast.fail(error ?? tr("Không lưu được nhiệm vụ.", "Could not save the task."));
    setEdit(null);
    const next = await reload();
    setSelectedId(data.taskId);
    if (next) report(next);
  }

  // Real data: ask Claude for a new draft of this week from the active roadmap; errors stay visible in the dialog.
  async function regenerate() {
    setRegenBusy(true);
    setRegenError(null);
    const result = await draftPlan<PlanResponse>();
    setRegenBusy(false);
    if (!result) return;
    const { data: d, error } = result;
    if (!d) return setRegenError(error ?? tr("Chưa soạn được bản nháp mới. Bạn thử lại nhé.", "Could not draft a new version. Please try again."));
    setSelectedId(null);
    apply(d);
    setRegenOpen(false);
    toast.show(tr(`Bản nháp phiên bản ${d.plan.version} đã sẵn sàng để bạn xem và sửa`, `Draft version ${d.plan.version} is ready to review and edit`));
  }

  // Same tasks, new hours: for when the student's free hours changed. No AI call.
  const [moving, setMoving] = useState(false);
  async function reschedule() {
    setMoving(true);
    const { data: d, error } = await apiOrError<PlanResponse & { moved: number }>(`/plan/reschedule?course=${course}`, { method: "POST" });
    setMoving(false);
    if (!d) return toast.fail(error ?? tr("Chưa xếp lại được kế hoạch.", "Could not reschedule the plan."));
    setSelectedId(null);
    apply(d);
    toast.show(tr(`Đã chuyển ${d.moved} nhiệm vụ. Hãy xem và xác nhận bản nháp.`, `Moved ${d.moved} tasks. Review and confirm the draft.`));
  }

  const allTasks = days.flatMap((d) => d.tasks);
  const doneCount = allTasks.filter((t) => t.done).length;

  if (mode === "loading")
    return (
      <>
        <PlainHeader />
        <p className="text-sm text-ink-500">{tr("Đang tải kế hoạch…", "Loading the plan…")}</p>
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
          <h2 className="text-xl font-semibold text-ink-900">{tr("Chưa có kế hoạch cho tuần này", "No plan for this week yet")}</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-ink-500">
            {tr("PersoAI soạn nhiệm vụ theo ngày từ cột mốc tuần này của lộ trình, tránh giờ bận và vừa quỹ giờ trong hồ sơ. Bạn xem, sửa rồi mới xác nhận.", "PersoAI drafts daily tasks from this week's roadmap milestone, avoiding busy hours and fitting your weekly hours. You review and edit before confirming.")}
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={() => void once(generate)} disabled={generating}>
          <CalendarPlus className="h-4 w-4" aria-hidden />
          {generating ? tr("Đang soạn kế hoạch…", "Drafting the plan…") : tr("Soạn kế hoạch tuần", "Draft weekly plan")}
        </button>
        {generating && <p className="text-xs text-ink-500">{tr("Mất khoảng 10–20 giây.", "Takes about 10–20 seconds.")}</p>}
        {genError && !generating && (
          <p role="alert" className="max-w-xl rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
            {genError}
          </p>
        )}
      </div>
      {budgetDialog}
      </>
    );

  const range = meta.title.replace(`${TITLE[0]} `, "");
  // A draft longer than the week of the roadmap (over 120%) is allowed, but the student should know before confirming.
  const planned = days.flatMap((d) => d.tasks).reduce((s, t) => s + (t.missed ? 0 : t.minutes), 0);
  const long: Check[] = !confirmed && meta.target && planned > meta.target * 1.2
    ? [{ id: "milestone", ok: false, blocking: false, label: tr("Nhiều hơn lộ trình", "More than the roadmap asks"), detail: tr(`kế hoạch ${planned} phút, lộ trình ghi ${meta.target} phút cho tuần này`, `the plan has ${planned} min, the roadmap ${meta.target} min for this week`) }]
    : [];
  const failed = [...checks, ...long].filter((c) => !c.ok).sort((a, b) => Number(b.blocking) - Number(a.blocking));
  const detail = selected && (
    <section aria-label={tr("Chi tiết nhiệm vụ", "Task details")} className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-base font-semibold text-ink-900 [overflow-wrap:anywhere]">{selected.task.title}</h3>
        <button type="button" className="focus-ring -mr-1 -mt-1 shrink-0 rounded p-1.5 text-ink-500 hover:bg-slate-50" onClick={() => setSelectedId(null)} aria-label={tr("Đóng chi tiết", "Close details")}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="mt-0.5 text-sm text-ink-500">
        {[dayText(selected.day.full, lang), selected.task.time, `${selected.task.minutes} ${tr("phút", "min")}`].filter(Boolean).join(" · ")}
      </p>
      <dl className="mt-4 space-y-3 text-sm [overflow-wrap:anywhere]">
        {([[tr("Đầu ra", "Output"), selected.task.output], [tr("Xong khi", "Done when"), selected.task.criteria], [tr("Tài liệu", "Material"), selected.task.material]] as const).map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt className="text-ink-500">{name}</dt>
                <dd className="mt-0.5 text-ink-900">{value}</dd>
              </div>
            ),
        )}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {/* The Today page runs the confirmed plan, so a draft's task cannot be opened there yet. */}
        {confirmed && selected.day.iso === realToday().iso && !selected.task.done && (
          <Link href={`/?task=${selected.task.id}`} className="btn-secondary flex-1">
            {tr("Mở buổi học", "Open session")}
          </Link>
        )}
        <button type="button" className="btn-ghost flex-1" onClick={openEdit}>
          <Pencil className="h-4 w-4" aria-hidden />
          {tr("Sửa", "Edit")}
        </button>
      </div>
    </section>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <header className="min-w-0">
          <h1 className="sr-only">{tr(...TITLE)}</h1>
          <p className="text-xl font-semibold text-ink-900">{range}</p>
          <p className="mt-0.5 text-sm text-ink-500" role="status">
            {doneCount > 0 ? tr(`${doneCount}/${allTasks.length} nhiệm vụ xong`, `${doneCount}/${allTasks.length} tasks done`) : tr(`${allTasks.length} nhiệm vụ`, `${allTasks.length} tasks`)} · {confirmed ? tr("Đang áp dụng", "Active") : tr("Bản nháp, chưa áp dụng", "Draft, not active yet")}
          </p>
        </header>
        <div className="flex w-full items-center gap-2 sm:w-auto sm:gap-3">
          <Segmented
            className="hidden sm:flex"
            label={tr("Cách xem lịch", "Calendar view")}
            value={view}
            onChange={setView}
            options={[["week", tr("Tuần", "Week")], ["hours", tr("Theo giờ", "By hour")], ["weeks", tr("Nhiều tuần", "Many weeks")]]}
          />
          <DropMenu
            label={moving ? tr("Đang xếp lại…", "Rescheduling…") : tr("Chỉnh lịch", "Adjust")}
            items={[
              { text: tr("Soạn lại kế hoạch", "Redraft the plan"), note: tr("AI soạn bản nháp mới", "AI writes a new draft"), onClick: () => setRegenOpen(true) },
              ...(live ? [{ text: tr("Xếp lại theo giờ rảnh", "Reschedule to free hours"), note: tr("Giữ nhiệm vụ, chỉ đổi giờ", "Same tasks, new times"), disabled: moving, onClick: () => void once(reschedule) }] : []),
              { text: tr("Đổi giờ rảnh", "Edit free hours"), href: "/gio-ranh" },
              { text: tr(`Lịch sử phiên bản (${versions.length})`, `Version history (${versions.length})`), onClick: () => setShowHistory(true) },
              { text: expanded ? tr("Xem tuần này", "Show this week") : tr("Xem nhiều tuần", "Show more weeks"), className: "sm:hidden", onClick: () => setView(expanded ? "week" : "weeks") },
            ]}
          />
          {!confirmed && (
            <button type="button" className="btn-primary min-h-[44px] flex-1 sm:flex-none" onClick={() => void once(confirm)} disabled={blocked}>
              {tr("Xác nhận kế hoạch", "Confirm plan")}
            </button>
          )}
        </div>
      </div>

      {(showNext || justConfirmed) && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm" role="status">
          <span className="min-w-[220px] flex-1 text-ink-900">
            {justConfirmed
              ? tr("Thiết lập đã xong. Nhiệm vụ đầu tiên đang chờ bạn ở trang Hôm nay.", "Setup complete. Your first task is waiting on the Today page.")
              : tr("Bước 4/4: xem bản nháp, sửa nếu cần rồi bấm Xác nhận. Kế hoạch chỉ được lưu khi mọi quy tắc chặn đều đạt.", "Step 4/4: review the draft, edit if needed, then Confirm. The plan is saved only when all blocking rules pass.")}
          </span>
          {justConfirmed && (
            <Link href="/" className="btn-primary px-3 py-1.5">
              {tr("Bắt đầu buổi học", "Start a session")}
            </Link>
          )}
        </div>
      )}
      {/* Only the rules that need the student's attention; when all pass there is nothing to read. */}
      {failed.length > 0 && (
          <ul className="min-w-0 space-y-1 text-sm" aria-label={tr("Cần chú ý", "Needs attention")}>
            {failed.map((r) => (
              <li key={r.id} className={`flex items-start gap-2 [overflow-wrap:anywhere] ${r.blocking ? "text-rose-700" : "text-amber-800"}`}>
                {r.blocking ? <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                <span className="min-w-0">
                  {r.label}
                  {r.detail && `: ${dayText(r.detail, lang)}`}
                  {r.blocking && !confirmed && tr(". Cần sửa trước khi xác nhận.", ". Fix this before confirming.")}
                </span>
              </li>
            ))}
          </ul>
      )}

      <div className={selected ? "grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]" : ""}>
        <section aria-label={tr("Lịch tuần", "Week calendar")} className="min-w-0">
          {view === "week" && (
            <>
              <div className="hidden lg:block">
                <WeekBoard days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} />
              </div>
              <div className="lg:hidden">
                <WeekAgenda days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} detail={detail} />
              </div>
            </>
          )}
          {view === "hours" && (
            <>
              <div className="hidden sm:block">
                <WeekCalendar days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} />
              </div>
              <div className="sm:hidden">
                <WeekAgenda days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} detail={detail} />
              </div>
            </>
          )}
          {view === "weeks" && (
              <>
              <div className="hidden sm:block">
                {missingWeeks.length > 0 && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-white p-3 text-sm text-ink-700">
                    <span>{tr(`${missingWeeks.length} tuần sau chưa có nhiệm vụ từng ngày.`, `${missingWeeks.length} later weeks have no daily tasks yet.`)}</span>
                    <button type="button" className="btn-primary" disabled={busyWeek !== null} onClick={() => void generateAll()}>
                      {busyWeek ? tr("Đang soạn…", "Drafting…") : tr("Soạn tất cả tuần còn lại", "Draft all remaining weeks")}
                    </button>
                  </div>
                )}
                <MonthCalendar weeks={calWeeks} days={days} deadlineIso={deadlineIso} clashIds={clashIds} selectedId={selectedId} onSelect={select} loading={live && milestones === null} busyWeek={busyWeek} onGenerate={(s) => void generateWeek(s)} onConfirmWeek={(p) => void confirmWeek(p)} />
                {live && milestones !== null && milestones.length === 0 && (
                  <p className="mt-3 rounded-lg border border-dashed border-line-strong bg-white p-4 text-sm text-ink-500">
                    {tr("Chưa có lộ trình cho môn này nên chưa có các tuần tiếp theo. Hãy chọn hướng học ở trang", "This course has no roadmap, so there are no later weeks. Pick a direction on the")} <Link href="/lo-trinh" className="font-semibold text-indigo-600 underline">{tr("Lộ trình", "Roadmap page")}</Link>.
                  </p>
                )}
                {calWeeks.length > 1 && <p className="mt-2 text-xs text-ink-400">{tr('Tuần sau do Claude soạn thành bản nháp từ cột mốc lộ trình; bạn xem rồi bấm "Xác nhận tuần này".', 'Later weeks are drafted by Claude from the roadmap milestones; review them, then press "Confirm this week".')}</p>}
              </div>
              <div className="space-y-6 sm:hidden">
                {msBefore.map((m) => (
                  <MilestoneCard key={m.week} m={m} />
                ))}
                <div>
                  <h3 className="mb-2 flex flex-wrap items-center gap-2 text-base font-bold text-ink-900">
                    {meta.title.replace(TITLE[0], tr("Tuần", "Week"))} <span className="pill bg-indigo-50 text-indigo-700">{tr("Tuần hiện tại · kế hoạch chi tiết", "Current week · daily plan")}</span>
                  </h3>
                  <WeekAgenda days={days} clashIds={clashIds} selectedId={selectedId} onSelect={select} detail={detail} />
                </div>
                {msAfter.map((m) => (
                  <MilestoneCard key={m.week} m={m} />
                ))}
                {live && milestones === null && <p className="text-sm text-ink-500">{tr("Đang tải các tuần tiếp theo…", "Loading the following weeks…")}</p>}
                {live && milestones !== null && milestones.length === 0 && (
                  <p className="rounded-lg border border-dashed border-line-strong bg-white p-4 text-sm text-ink-500">
                    {tr("Chưa có lộ trình cho môn này nên chưa có các tuần tiếp theo. Hãy chọn hướng học ở trang", "This course has no roadmap, so there are no later weeks. Pick a direction on the")} <Link href="/lo-trinh" className="font-semibold text-indigo-600 underline">{tr("Lộ trình", "Roadmap page")}</Link>.
                  </p>
                )}
                {msAfter.length > 0 && (
                  <p className="text-xs text-ink-400">{tr("Các tuần sau chỉ có mục tiêu theo lộ trình; kế hoạch chi tiết từng ngày được soạn khi tuần đó bắt đầu.", "Later weeks only have roadmap targets; daily plans are drafted when each week starts.")}</p>
                )}
              </div>
              </>
          )}
        </section>
        {selected && (
          <aside ref={detailRef} aria-live="polite" className={`min-w-0 scroll-mb-24 scroll-mt-24 ${view === "week" ? "hidden lg:block" : "hidden sm:block"}`}>
            {detail}
          </aside>
        )}
      </div>

      <Modal open={showHistory} onClose={() => setShowHistory(false)} title={tr("Lịch sử phiên bản", "Version history")} description={range}>
        <ol className="divide-y divide-line">
          {versions.map((v) => (
            <li key={v.version} className="py-3 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink-900">
                  {tr("Phiên bản", "Version")} {v.version}
                </span>
                <span className={`pill ${versionStyle[v.status]}`}>{statusText(v.status, tr)}</span>
              </div>
              <p className="mt-1 text-sm text-ink-500">{[v.date, v.note].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ol>
      </Modal>

      <Modal
        open={edit !== null}
        onClose={() => setEdit(null)}
        title={tr("Sửa nhiệm vụ", "Edit task")}
        description={tr("Sau khi lưu, bộ kiểm tra quy tắc sẽ chạy lại.", "The rule checks run again after saving.")}
        icon={<Pencil className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="submit" form="edit-form" className="btn-primary">
              {tr("Lưu và kiểm tra lại", "Save and recheck")}
            </button>
          </>
        }
      >
        {edit && (
          <form id="edit-form" onSubmit={saveEdit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ed-title" className="text-sm font-semibold text-ink-700">
                {tr("Tên nhiệm vụ", "Task name")}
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
                {tr("Ngày", "Day")}
              </label>
              <select
                id="ed-day"
                value={edit.day}
                onChange={(e) => setEdit({ ...edit, day: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              >
                {days.map((d) => (
                  <option key={d.key} value={d.key}>
                    {dayText(d.full, lang)} {d.date}
                    {d.busy.some((b) => b.allDay) ? tr(" (bận cả ngày)", " (busy all day)") : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ed-time" className="text-sm font-semibold text-ink-700">
                {tr("Giờ bắt đầu", "Start time")}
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
                {tr("Số phút", "Minutes")}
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
        title={tr("Soạn lại kế hoạch tuần", "Redraft the weekly plan")}
        description={meta.title}
        icon={<CalendarPlus className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setRegenOpen(false)} disabled={regenBusy}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={() => void once(regenerate)} disabled={regenBusy}>
              {regenBusy ? tr("Đang soạn…", "Drafting…") : tr("Soạn bản nháp mới", "Draft a new version")}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-700">
          <p>
            <span className="text-ink-500">{tr("Mục tiêu: ", "Goal: ")}</span>
            <span className="font-semibold text-ink-900">{meta.goal}</span>
          </p>
          <p>{tr("PersoAI soạn lại nhiệm vụ từ cột mốc tuần này của lộ trình, tránh giờ bận và vừa quỹ giờ trong hồ sơ. Nhiệm vụ bạn đã làm, đang làm, đã bỏ lỡ hoặc đã hẹn làm bù được giữ lại. Bản hiện tại được giữ nguyên trong lịch sử; bản mới chỉ có hiệu lực khi bạn bấm Xác nhận.", "PersoAI redrafts the tasks from this week's roadmap milestone, avoiding busy hours and fitting your weekly hours. Tasks you have started, finished or missed, and your make-up sessions, are kept. The current version stays in history; the new one takes effect only when you confirm.")}</p>
          {regenBusy && <p className="text-xs text-ink-500">{tr("Mất khoảng 10–20 giây.", "Takes about 10–20 seconds.")}</p>}
          {regenError && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 font-medium text-rose-700 ring-1 ring-rose-200">
              {regenError}
            </p>
          )}
        </div>
      </Modal>

      {budgetDialog}
    </div>
  );
}
