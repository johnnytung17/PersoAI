"use client";

import { CalendarPlus, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";

type Reason = { id: string; label: string };
type Slot = { date: string; label: string; load: number; cap: number };

/**
 * Missed task → reason → make-up day (advisor request #4).
 * A task already reported as missed (`canMakeup`) opens at the second step.
 * Step 1 marks the task as missed with a reason (the mentor sees it). Step 2 offers up to 3 days that still fit the daily load.
 */
export function MakeupDialog({ task, onClose, onDone }: { task: { id: string; title: string; minutes: number; canMakeup?: boolean } | null; onClose: () => void; onDone: () => void }) {
  const { tr } = useLang();
  const toast = useToast();
  const [reasons, setReasons] = useState<Reason[]>([]);
  const [reason, setReason] = useState("busy");
  const [note, setNote] = useState("");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!task) return;
    setSlots(null);
    setDate(null);
    setNote("");
    setReason("busy");
    if (task.canMakeup) {
      // The reason is known: only the day is left to choose.
      let open = true;
      setBusy(true);
      void apiOrError<Slot[]>(`/tasks/${task.id}/makeup-slots`).then(({ data, error }) => {
        if (!open) return;
        setBusy(false);
        if (!data) {
          toast.show(error ?? tr("Chưa tìm được ngày làm bù. Bạn thử lại nhé.", "Could not look for a day. Please try again."));
          return onClose();
        }
        setSlots(data);
        setDate(data[0]?.date ?? null);
      });
      return () => {
        open = false;
        setBusy(false);
      };
    }
    void api<Reason[]>("/miss-reasons").then((r) => r && setReasons(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per task, not when the parent renders again
  }, [task]);

  async function markMissed() {
    if (!task) return;
    setBusy(true);
    const { data, error } = await apiOrError<{ slots: Slot[] }>(`/tasks/${task.id}/miss`, { method: "POST", body: { reason, note } });
    setBusy(false);
    if (error || !data) return toast.show(error ?? tr("Không lưu được.", "Could not save."));
    setSlots(data.slots);
    setDate(data.slots[0]?.date ?? null);
    onDone(); // the task is now "skipped" in the list
  }

  async function book() {
    if (!task || !date) return;
    setBusy(true);
    const { data, error } = await apiOrError<{ label: string }>(`/tasks/${task.id}/makeup`, { method: "POST", body: { date } });
    setBusy(false);
    if (error || !data) return toast.show(error ?? tr("Không xếp được buổi làm bù.", "Could not schedule the make-up session."));
    toast.show(tr(`Đã xếp làm bù vào ${data.label}.`, `Make-up scheduled on ${data.label}.`));
    onDone();
    onClose();
  }

  const step2 = slots !== null || !!task?.canMakeup;
  return (
    <Modal
      open={task !== null}
      onClose={onClose}
      title={step2 ? tr("Chọn ngày làm bù", "Choose a make-up day") : tr("Bỏ lỡ nhiệm vụ", "Missed task")}
      description={task ? `${task.title} · ${task.minutes} ${tr("phút", "min")}` : undefined}
      icon={<CalendarPlus className="h-5 w-5" />}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {step2 ? tr("Để sau", "Later") : tr("Huỷ", "Cancel")}
          </button>
          {!step2 ? (
            <button type="button" className="btn-primary" onClick={markMissed} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {tr("Lưu lý do và tìm ngày làm bù", "Save reason and find a day")}
            </button>
          ) : (
            !!slots?.length && (
              <button type="button" className="btn-primary" onClick={book} disabled={busy || !date}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {tr("Xếp làm bù", "Schedule make-up")}
              </button>
            )
          )}
        </>
      }
    >
      {!step2 ? (
        <div className="space-y-3">
          <fieldset>
            <legend className="text-sm font-semibold text-ink-900">{tr("Vì sao bạn chưa làm được?", "Why could you not do it?")}</legend>
            <div className="mt-2 space-y-1.5">
              {reasons.map((r) => (
                <label key={r.id} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm ${reason === r.id ? "border-indigo-600 bg-indigo-50" : "border-line-strong"}`}>
                  <input type="radio" name="miss-reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} className="accent-indigo-600" />
                  {r.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="miss-note" className="text-sm font-semibold text-ink-900">
              {tr("Ghi chú (không bắt buộc)", "Note (optional)")}
            </label>
            <input id="miss-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="focus-ring mt-1 w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
          </div>
          <p className="text-xs text-ink-500">{tr("Lý do được lưu cùng nhiệm vụ; mentor (nếu bạn đã đồng ý) sẽ thấy lý do này.", "The reason is saved with the task; your mentor (if you accepted one) can see it.")}</p>
        </div>
      ) : !slots ? (
        <p className="flex items-center gap-2 text-sm text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {tr("Đang tìm ngày còn chỗ…", "Looking for days with room…")}
        </p>
      ) : slots.length === 0 ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
          {tr("7 ngày tới không còn ngày nào đủ chỗ trong kế hoạch đang áp dụng. Việc này đã được ghi là bỏ lỡ; bạn có thể đưa vào kế hoạch tuần sau.", "None of the next 7 days has room in the active plan. The task is recorded as missed; you can add it to next week's plan.")}
        </p>
      ) : (
        <fieldset>
          <legend className="text-sm text-ink-700">{tr("Các ngày còn chỗ (ít việc nhất trước):", "Days with room (lightest first):")}</legend>
          <div className="mt-2 space-y-1.5">
            {slots.map((s) => (
              <label key={s.date} className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-sm ${date === s.date ? "border-indigo-600 bg-indigo-50" : "border-line-strong"}`}>
                <span className="flex items-center gap-2.5">
                  <input type="radio" name="makeup-day" value={s.date} checked={date === s.date} onChange={() => setDate(s.date)} className="accent-indigo-600" />
                  <span className="font-semibold text-ink-900">{s.label}</span>
                </span>
                <span className="text-xs text-ink-500">
                  {tr(`đã có ${s.load} phút · trần ${s.cap} phút/ngày`, `${s.load} min booked · cap ${s.cap} min/day`)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </Modal>
  );
}
