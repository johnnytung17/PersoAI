"use client";

import { CalendarPlus, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";

type Reason = { id: string; label: string };
type Slot = { date: string; label: string; load: number; cap: number };

/**
 * Missed task → reason → make-up day (advisor request #4).
 * Step 1 marks the task as missed with a reason (the mentor sees it). Step 2 offers up to 3 days that still fit the daily load.
 */
export function MakeupDialog({ task, onClose, onDone }: { task: { id: string; title: string; minutes: number } | null; onClose: () => void; onDone: () => void }) {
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
    void api<Reason[]>("/miss-reasons").then((r) => r && setReasons(r));
  }, [task]);

  async function markMissed() {
    if (!task) return;
    setBusy(true);
    const { data, error } = await apiOrError<{ slots: Slot[] }>(`/tasks/${task.id}/miss`, { method: "POST", body: { reason, note } });
    setBusy(false);
    if (error || !data) return toast.show(error ?? "Không lưu được.");
    setSlots(data.slots);
    setDate(data.slots[0]?.date ?? null);
    onDone(); // the task is now "skipped" in the list
  }

  async function book() {
    if (!task || !date) return;
    setBusy(true);
    const { data, error } = await apiOrError<{ label: string }>(`/tasks/${task.id}/makeup`, { method: "POST", body: { date } });
    setBusy(false);
    if (error || !data) return toast.show(error ?? "Không xếp được buổi làm bù.");
    toast.show(`Đã xếp làm bù vào ${data.label}.`);
    onDone();
    onClose();
  }

  const step2 = slots !== null;
  return (
    <Modal
      open={task !== null}
      onClose={onClose}
      title={step2 ? "Chọn ngày làm bù" : "Bỏ lỡ nhiệm vụ"}
      description={task ? `${task.title} · ${task.minutes} phút` : undefined}
      icon={<CalendarPlus className="h-5 w-5" />}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {step2 ? "Để sau" : "Huỷ"}
          </button>
          {!step2 ? (
            <button type="button" className="btn-primary" onClick={markMissed} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Lưu lý do và tìm ngày làm bù
            </button>
          ) : (
            slots.length > 0 && (
              <button type="button" className="btn-primary" onClick={book} disabled={busy || !date}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Xếp làm bù
              </button>
            )
          )}
        </>
      }
    >
      {!step2 ? (
        <div className="space-y-3">
          <fieldset>
            <legend className="text-sm font-semibold text-ink-900">Vì sao bạn chưa làm được?</legend>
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
              Ghi chú (không bắt buộc)
            </label>
            <input id="miss-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="focus-ring mt-1 w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
          </div>
          <p className="text-xs text-ink-500">Lý do được lưu cùng nhiệm vụ; mentor (nếu bạn đã đồng ý) sẽ thấy lý do này.</p>
        </div>
      ) : slots.length === 0 ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
          7 ngày tới không còn ngày nào đủ chỗ trong kế hoạch đang áp dụng. Việc này đã được ghi là bỏ lỡ; bạn có thể đưa vào kế hoạch tuần sau.
        </p>
      ) : (
        <fieldset>
          <legend className="text-sm text-ink-700">Các ngày còn chỗ (ít việc nhất trước):</legend>
          <div className="mt-2 space-y-1.5">
            {slots.map((s) => (
              <label key={s.date} className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-sm ${date === s.date ? "border-indigo-600 bg-indigo-50" : "border-line-strong"}`}>
                <span className="flex items-center gap-2.5">
                  <input type="radio" name="makeup-day" value={s.date} checked={date === s.date} onChange={() => setDate(s.date)} className="accent-indigo-600" />
                  <span className="font-semibold text-ink-900">{s.label}</span>
                </span>
                <span className="text-xs text-ink-500">
                  đã có {s.load} phút · trần {s.cap} phút/ngày
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </Modal>
  );
}
