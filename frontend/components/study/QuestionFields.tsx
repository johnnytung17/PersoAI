"use client";

import { useLang } from "@/lib/i18n";
const LETTERS = ["A", "B", "C", "D", "E"];

export type QuestionDraft = { stem: string; options: string[]; key: number };

/** Editable question: stem, 4 or 5 options and a radio for the correct one. Shared by the scan review and the bank list. */
export function QuestionFields({ id, label, value, onChange }: { id: string; label: string; value: QuestionDraft; onChange: (v: QuestionDraft) => void }) {
  const { tr } = useLang();
  return (
    <>
      <label className="sr-only" htmlFor={`${id}-stem`}>
        {label}
      </label>
      <textarea
        id={`${id}-stem`}
        rows={Math.min(8, Math.max(2, value.stem.split("\n").length))}
        maxLength={600}
        className="w-full resize-y rounded-lg border border-slate-300 p-2 text-sm"
        value={value.stem}
        onChange={(e) => onChange({ ...value, stem: e.target.value })}
      />
      <div className="mt-2 space-y-1.5">
        {value.options.map((o, k) => (
          <div key={k} className="flex items-center gap-2">
            <input type="radio" name={`${id}-key`} className="h-4 w-4 accent-indigo-600" checked={value.key === k} onChange={() => onChange({ ...value, key: k })} aria-label={tr(`Đáp án đúng của ${label} là ${LETTERS[k]}`, `The correct answer of ${label} is ${LETTERS[k]}`)} />
            <span className="w-4 text-xs font-semibold text-ink-700">{LETTERS[k]}</span>
            <input
              type="text"
              maxLength={300}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm"
              value={o}
              aria-label={tr(`Lựa chọn ${LETTERS[k]} của ${label}`, `Option ${LETTERS[k]} of ${label}`)}
              onChange={(e) => onChange({ ...value, options: value.options.map((x, j) => (j === k ? e.target.value : x)) })}
            />
          </div>
        ))}
      </div>
    </>
  );
}
