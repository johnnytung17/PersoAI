"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { QuestionFields } from "@/components/study/QuestionFields";
import { useLang } from "@/lib/i18n";

export type ScannedQuestion = { stem: string; options: string[]; key: number; hint: string | null; whyCorrect: string | null; topic: string | null; label?: string; duplicate: boolean };

/**
 * Questions the AI read from photos or a scanned PDF, shown for checking before they are saved. The model can misread a
 * word, so every field is editable and a question can be dropped. Questions already in the bank start unticked.
 */
export function ScanReview({ initial, errors, warnings, busy, onSave, onCancel }: { initial: ScannedQuestion[]; errors: string[]; warnings: string[]; busy: boolean; onSave: (q: ScannedQuestion[]) => void; onCancel: () => void }) {
  const { tr } = useLang();
  const [items, setItems] = useState(() => initial.map((q) => ({ ...q, keep: !q.duplicate })));
  const kept = items.filter((q) => q.keep);
  const patch = (i: number, p: Partial<(typeof items)[number]>) => setItems((all) => all.map((q, j) => (j === i ? { ...q, ...p } : q)));

  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-ink-900">{tr(`AI đọc được ${initial.length} câu. Hãy kiểm tra trước khi lưu.`, `AI read ${initial.length} questions. Check them before saving.`)}</p>
      <p className="mt-1 text-xs text-ink-500">{tr("AI có thể đọc nhầm chữ hoặc công thức. Sửa trực tiếp, chọn lại đáp án đúng nếu cần, hoặc bỏ câu bạn không muốn lưu. Đáp án chỉ lấy từ chữ ghi trong ảnh hoặc dấu khoanh/tích của bạn, AI không tự giải; nếu dấu đó là câu bạn tự chọn chứ chưa phải đáp án đúng thì hãy sửa lại.", "AI may misread text or formulas. Edit directly, fix the correct answer if needed, or drop questions you do not want. Answers come only from the text in the image or your circles/ticks; AI does not solve them. If a mark is your own guess rather than the correct answer, change it.")}</p>
      {warnings.map((w) => (
        <p key={w} className="mt-1 text-xs text-ink-500">
          {w}
        </p>
      ))}
      {errors.length > 0 && (
        <details className="mt-2 text-xs text-rose-700">
          <summary className="cursor-pointer">{tr(`${errors.length} câu không đọc được (thiếu đáp án hoặc sai định dạng)`, `${errors.length} questions unreadable (no answer or bad format)`)}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </details>
      )}
      <ol className="mt-3 space-y-3">
        {items.map((q, i) => (
          <li key={i} className={`rounded-lg border p-3 ${q.keep ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50 opacity-70"}`}>
            <div className="flex items-start gap-2">
              <input type="checkbox" className="mt-1.5 h-4 w-4 accent-indigo-600" checked={q.keep} onChange={(e) => patch(i, { keep: e.target.checked })} aria-label={tr(`Lưu câu ${i + 1}`, `Save question ${i + 1}`)} />
              <div className="min-w-0 flex-1">
                <QuestionFields id={`scan-${i}`} label={tr(`câu ${i + 1}`, `question ${i + 1}`)} value={q} onChange={(v) => patch(i, v)} />
                {q.duplicate && <p className="mt-1 text-xs text-amber-700">{tr("Câu này đã có trong bộ câu hỏi của bạn.", "This question is already in your bank.")}</p>}
              </div>
              <button type="button" className="shrink-0 rounded-lg p-1.5 text-ink-500 hover:bg-slate-100" aria-label={tr(`Bỏ câu ${i + 1}`, `Remove question ${i + 1}`)} onClick={() => setItems((all) => all.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || kept.length === 0} onClick={() => onSave(kept)}>
          {busy ? tr("Đang lưu…", "Saving…") : tr(`Lưu ${kept.length} câu`, `Save ${kept.length} questions`)}
        </button>
        <button type="button" className="btn-ghost px-3 py-1.5 text-sm" disabled={busy} onClick={onCancel}>
          {tr("Huỷ", "Cancel")}
        </button>
      </div>
    </div>
  );
}
