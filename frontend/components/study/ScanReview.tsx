"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";

export type ScannedQuestion = { stem: string; options: string[]; key: number; hint: string | null; whyCorrect: string | null; topic: string | null; duplicate: boolean };

const LETTERS = ["A", "B", "C", "D", "E"];

/**
 * Questions the AI read from photos or a scanned PDF, shown for checking before they are saved. The model can misread a
 * word, so every field is editable and a question can be dropped. Questions already in the bank start unticked.
 */
export function ScanReview({ initial, errors, warnings, busy, onSave, onCancel }: { initial: ScannedQuestion[]; errors: string[]; warnings: string[]; busy: boolean; onSave: (q: ScannedQuestion[]) => void; onCancel: () => void }) {
  const [items, setItems] = useState(() => initial.map((q) => ({ ...q, keep: !q.duplicate })));
  const kept = items.filter((q) => q.keep);
  const patch = (i: number, p: Partial<(typeof items)[number]>) => setItems((all) => all.map((q, j) => (j === i ? { ...q, ...p } : q)));

  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-ink-900">AI đọc được {initial.length} câu. Hãy kiểm tra trước khi lưu.</p>
      <p className="mt-1 text-xs text-ink-500">AI có thể đọc nhầm chữ hoặc công thức. Sửa trực tiếp, chọn lại đáp án đúng nếu cần, hoặc bỏ câu bạn không muốn lưu. Đáp án chỉ lấy từ chữ ghi trong ảnh hoặc dấu khoanh/tích của bạn, AI không tự giải; nếu dấu đó là câu bạn tự chọn chứ chưa phải đáp án đúng thì hãy sửa lại.</p>
      {warnings.map((w) => (
        <p key={w} className="mt-1 text-xs text-ink-500">
          {w}
        </p>
      ))}
      {errors.length > 0 && (
        <details className="mt-2 text-xs text-rose-700">
          <summary className="cursor-pointer">{errors.length} câu không đọc được (thiếu đáp án hoặc sai định dạng)</summary>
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
              <input type="checkbox" className="mt-1.5 h-4 w-4 accent-indigo-600" checked={q.keep} onChange={(e) => patch(i, { keep: e.target.checked })} aria-label={`Lưu câu ${i + 1}`} />
              <div className="min-w-0 flex-1">
                <label className="sr-only" htmlFor={`scan-stem-${i}`}>
                  Câu {i + 1}
                </label>
                <textarea id={`scan-stem-${i}`} rows={Math.min(8, Math.max(2, q.stem.split("\n").length))} maxLength={600} className="w-full resize-y rounded-lg border border-slate-300 p-2 text-sm" value={q.stem} onChange={(e) => patch(i, { stem: e.target.value })} />
                {q.duplicate && <p className="mt-1 text-xs text-amber-700">Câu này đã có trong bộ câu hỏi của bạn.</p>}
                <div className="mt-2 space-y-1.5">
                  {q.options.map((o, k) => (
                    <div key={k} className="flex items-center gap-2">
                      <input type="radio" name={`scan-key-${i}`} className="h-4 w-4 accent-indigo-600" checked={q.key === k} onChange={() => patch(i, { key: k })} aria-label={`Đáp án đúng của câu ${i + 1} là ${LETTERS[k]}`} />
                      <span className="w-4 text-xs font-semibold text-ink-700">{LETTERS[k]}</span>
                      <input
                        type="text"
                        maxLength={300}
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm"
                        value={o}
                        aria-label={`Lựa chọn ${LETTERS[k]} của câu ${i + 1}`}
                        onChange={(e) => patch(i, { options: q.options.map((x, j) => (j === k ? e.target.value : x)) })}
                      />
                    </div>
                  ))}
                </div>
              </div>
              <button type="button" className="shrink-0 rounded-lg p-1.5 text-ink-500 hover:bg-slate-100" aria-label={`Bỏ câu ${i + 1}`} onClick={() => setItems((all) => all.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={busy || kept.length === 0} onClick={() => onSave(kept)}>
          {busy ? "Đang lưu…" : `Lưu ${kept.length} câu`}
        </button>
        <button type="button" className="btn-ghost px-3 py-1.5 text-sm" disabled={busy} onClick={onCancel}>
          Huỷ
        </button>
      </div>
    </div>
  );
}
