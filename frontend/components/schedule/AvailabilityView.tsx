"use client";

import { Save } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OfflineState } from "@/components/ui/OfflineState";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";

import type { Pair, Tr } from "@/lib/i18n";
import { dayText, useLang } from "@/lib/i18n";

type Slot = { weekday: number; start: string; end: string };
type Availability = {
  slots: Slot[];
  busy: { weekday: number; label: string; allDay: boolean; start: string | null; end: string | null }[];
  freeMinutes: number;
  restDays: number[];
  budget: number;
  budgetFromProfile?: boolean;
};

const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const FULL = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
const FIRST = 6 * 60;
const LAST = 23 * 60;
const STEP = 30;
const ROWS = Array.from({ length: (LAST - FIRST) / STEP }, (_, i) => FIRST + i * STEP);

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const cell = (day: number, min: number) => `${day}-${min}`;
const hours = (min: number, tr: Tr) => tr(`${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60} phút` : ""}`, `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);

function cellsOf(slots: Slot[]): Set<string> {
  return new Set(slots.flatMap((s) => ROWS.filter((m) => m >= toMin(s.start) && m + STEP <= toMin(s.end)).map((m) => cell(s.weekday, m))));
}

function slotsOf(cells: Set<string>): Slot[] {
  const out: Slot[] = [];
  for (let d = 1; d <= 7; d++) {
    let from: number | null = null;
    for (const m of [...ROWS, LAST]) {
      const on = m < LAST && cells.has(cell(d, m));
      if (on && from === null) from = m;
      if (!on && from !== null) {
        out.push({ weekday: d, start: toTime(from), end: toTime(m) });
        from = null;
      }
    }
  }
  return out;
}

const PRESETS: { label: Pair; days: number[]; from: number; to: number }[] = [
  { label: ["Tối T2–T6, 19:00–21:00", "Mon–Fri evenings, 19:00–21:00"], days: [1, 2, 3, 4, 5], from: 19 * 60, to: 21 * 60 },
  { label: ["Sáng cuối tuần, 8:00–11:00", "Weekend mornings, 8:00–11:00"], days: [6, 7], from: 8 * 60, to: 11 * 60 },
  { label: ["Chiều cuối tuần, 14:00–17:00", "Weekend afternoons, 14:00–17:00"], days: [6, 7], from: 14 * 60, to: 17 * 60 },
];

/** Weekly grid where the student marks the hours they can study. Plans and make-up sessions are placed inside them. */
export function AvailabilityView() {
  const { tr, lang } = useLang();
  const toast = useToast();
  const [data, setData] = useState<Availability | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cells, setCells] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  // Dragging with a mouse paints the whole block from the first cell to the current one (a fast mouse skips cells in between).
  const paint = useRef<{ on: boolean; d: number; m: number } | null>(null);
  // The cell a mouse press has just changed: the click that follows must not change it back. Browsers differ in what they say about
  // the pointer in a click, so the press itself is remembered.
  const pressed = useRef<string | null>(null);

  const load = useCallback(async () => {
    const r = await apiOrError<Availability>("/availability");
    setError(r.error);
    if (!r.data) return;
    setData(r.data);
    setCells(cellsOf(r.data.slots));
  }, []);
  useEffect(() => {
    void load();
    const stop = () => (paint.current = null);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [load]);

  const busy = useMemo(() => {
    const out = new Map<string, string>();
    for (const b of data?.busy ?? [])
      for (const m of ROWS) {
        if (b.allDay) out.set(cell(b.weekday, m), b.label);
        else if (b.start && b.end) {
          const [s, e] = [toMin(b.start), toMin(b.end)];
          if (e > s ? m < e && m + STEP > s : m + STEP > s || m < e) out.set(cell(b.weekday, m), b.label);
        }
      }
    return out;
  }, [data]);

  if (!data) return error ? <OfflineState onRetry={load} message={error} /> : <p className="text-sm text-ink-500">{tr("Đang tải…", "Loading…")}</p>;

  const usable = (d: number, m: number) => !busy.has(cell(d, m)) && !data.restDays.includes(d);
  const total = [...cells].filter((c) => usable(Number(c.split("-")[0]), Number(c.split("-")[1]))).length * STEP;

  function change(fn: (next: Set<string>) => void) {
    setCells((c) => {
      const next = new Set(c);
      fn(next);
      return next;
    });
    setDirty(true);
  }
  const set = (d: number, m: number, on: boolean) => change((n) => (on ? n.add(cell(d, m)) : n.delete(cell(d, m))));

  function fill(d: number, m: number) {
    const from = paint.current;
    if (!from) return;
    change((n) => {
      for (let x = Math.min(d, from.d); x <= Math.max(d, from.d); x++)
        for (const y of ROWS) if (y >= Math.min(m, from.m) && y <= Math.max(m, from.m) && usable(x, y)) from.on ? n.add(cell(x, y)) : n.delete(cell(x, y));
    });
  }

  async function save() {
    setSaving(true);
    const r = await apiOrError<Availability>("/availability", { method: "PUT", body: { slots: slotsOf(cells) } });
    setSaving(false);
    if (!r.data) return toast.fail(r.error ?? tr("Chưa lưu được giờ rảnh.", "Could not save your free hours."));
    setData(r.data);
    setDirty(false);
    toast.show(tr("Đã lưu giờ rảnh. Vào Kế hoạch tuần để xếp lại các nhiệm vụ sắp tới.", "Free hours saved. Go to the weekly plan to reschedule upcoming tasks."));
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <section aria-label={tr("Lưới giờ rảnh trong tuần", "Weekly free-hours grid")} className="card p-3 sm:p-5">
        <div className="grid select-none grid-cols-[40px_repeat(7,minmax(0,1fr))] gap-x-1 sm:grid-cols-[52px_repeat(7,minmax(0,1fr))]">
          <span />
          {DAYS.map((d, i) => (
            <span key={d} className="pb-2 text-center text-xs font-semibold text-ink-900">
              {dayText(d, lang)}
              {data.restDays.includes(i + 1) && <span className="block font-normal text-ink-500">{tr("nghỉ", "rest")}</span>}
            </span>
          ))}
          {ROWS.map((m) => (
            <Row key={m} label={m % 60 === 0 ? toTime(m) : ""}>
              {DAYS.map((_, i) => {
                const d = i + 1;
                const on = cells.has(cell(d, m));
                const why = busy.get(cell(d, m));
                const name = `${dayText(FULL[i], lang)} ${toTime(m)}–${toTime(m + STEP)}`;
                if (!usable(d, m))
                  return <span key={d} title={why ? tr(`${name}: bận (${why})`, `${name}: busy (${dayText(why, "en")})`) : tr(`${name}: ngày nghỉ`, `${name}: rest day`)} className={`h-6 bg-slate-200 ${m % 60 === 0 ? "border-t border-white" : ""}`} />;
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    aria-label={name}
                    title={name}
                    className={`focus-ring h-6 ${m % 60 === 0 ? "border-t border-white" : ""} ${on ? "bg-indigo-600 hover:bg-indigo-700" : "bg-indigo-50 hover:bg-indigo-100"}`}
                    onPointerDown={(e) => {
                      pressed.current = null;
                      if (e.pointerType !== "mouse" || e.button !== 0) return;
                      pressed.current = cell(d, m);
                      paint.current = { on: !on, d, m };
                      set(d, m, !on);
                    }}
                    onPointerEnter={(e) => {
                      if (e.pointerType === "mouse") fill(d, m);
                    }}
                    // Keyboard and touch: one press changes one cell (a mouse press was already handled above).
                    onClick={() => {
                      const handled = pressed.current === cell(d, m);
                      pressed.current = null;
                      if (!handled) set(d, m, !on);
                    }}
                  />
                );
              })}
            </Row>
          ))}
        </div>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
          <Key cls="bg-indigo-600">{tr("Rảnh để học", "Free to study")}</Key>
          <Key cls="bg-indigo-50">{tr("Chưa chọn", "Not selected")}</Key>
          <Key cls="bg-slate-200">{tr("Bận hoặc ngày nghỉ", "Busy or rest day")}</Key>
        </p>
      </section>

      <aside className="card space-y-5 p-5 lg:sticky lg:top-24">
        <div>
          <p className="text-sm text-ink-500">{tr("Giờ rảnh đã chọn", "Selected free hours")}</p>
          <p className="text-2xl font-semibold text-ink-900">{cells.size ? hours(total, tr) : tr("Chưa chọn", "Not selected")}</p>
          <p className="mt-1 text-sm text-ink-500">
            {data.budgetFromProfile === false ? tr(`Quỹ học mặc định: ${hours(data.budget, tr)} mỗi tuần (hồ sơ chưa ghi quỹ giờ).`, `Default study budget: ${hours(data.budget, tr)} a week (your profile has none).`) : tr(`Quỹ học trong hồ sơ: ${hours(data.budget, tr)} mỗi tuần.`, `Study budget in your profile: ${hours(data.budget, tr)} a week.`)}
          </p>
          {cells.size > 0 && total < data.budget && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{tr("Giờ rảnh ít hơn quỹ học, nên kế hoạch có thể không xếp đủ. Hãy chọn thêm giờ hoặc giảm quỹ trong hồ sơ.", "Free hours are fewer than your study budget, so the plan may not fit. Select more hours or lower the budget in your profile.")}</p>
          )}
          {!cells.size && <p className="mt-2 text-sm text-ink-700">{tr("Khi chưa chọn, lịch được xếp trong khung 07:00–22:30, trừ giờ bận.", "With nothing selected, tasks are placed between 07:00 and 22:30, excluding busy hours.")}</p>}
        </div>
        <div>
          <p className="text-sm font-semibold text-ink-900">{tr("Chọn nhanh", "Quick select")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label[0]}
                type="button"
                className="btn-ghost px-3 py-1.5 text-xs"
                onClick={() => change((n) => p.days.forEach((d) => ROWS.forEach((m) => m >= p.from && m < p.to && usable(d, m) && n.add(cell(d, m)))))}
              >
                {tr(...p.label)}
              </button>
            ))}
            {cells.size > 0 && (
              <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => change((n) => n.clear())}>
                {tr("Bỏ chọn hết", "Clear all")}
              </button>
            )}
          </div>
        </div>
        <button type="button" className="btn-primary w-full" disabled={!dirty || saving} onClick={() => void save()}>
          <Save className="h-4 w-4" aria-hidden />
          {saving ? tr("Đang lưu…", "Saving…") : tr("Lưu giờ rảnh", "Save free hours")}
        </button>
        <p className="text-xs text-ink-500">
          {tr("Giờ bận và ngày nghỉ lấy từ", "Busy hours and rest days come from your")}{" "}
          <Link href="/ho-so" className="font-semibold text-indigo-600 hover:underline">
            {tr("hồ sơ học tập", "learning profile")}
          </Link>
          {tr(". Kế hoạch đã xác nhận không tự đổi; hãy bấm “Xếp lại” ở trang", ". A confirmed plan does not change by itself; press “Reschedule” on the")}{" "}
          <Link href="/ke-hoach" className="font-semibold text-indigo-600 hover:underline">
            {tr("Kế hoạch tuần", "Weekly plan page")}
          </Link>
          .
        </p>
      </aside>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="-mt-1.5 pr-1 text-right text-[11px] tabular-nums text-ink-500">{label}</span>
      {children}
    </>
  );
}

function Key({ cls, children }: { cls: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-3 w-3 ${cls}`} aria-hidden />
      {children}
    </span>
  );
}
