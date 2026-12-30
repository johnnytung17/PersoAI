"use client";

import { CheckCircle2, Circle, XCircle } from "lucide-react";
import { useLang } from "@/lib/i18n";

export type ExerciseStatus = "Đạt" | "Chưa đạt" | "Chưa làm";

export function ExercisePills({ list, currentId, onPick, label }: { list: { id: number; status: ExerciseStatus }[]; currentId: number | null; onPick: (id: number) => void; label: string }) {
  const { tr } = useLang();
  return (
    <ol className="flex flex-wrap gap-2" aria-label={label}>
      {list.map((e, i) => (
        <li key={e.id}>
          <button
            type="button"
            onClick={() => onPick(e.id)}
            aria-current={e.id === currentId ? "step" : undefined}
            className={`focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors ${
              e.id === currentId ? "border-indigo-600 bg-indigo-600 text-white" : "border-line-strong bg-white text-ink-700 hover:border-ink-500"
            }`}
          >
            {e.status === "Đạt" ? (
              <CheckCircle2 className={`h-4 w-4 ${e.id === currentId ? "text-white" : "text-emerald-600"}`} aria-label={tr("Đạt", "Passed")} />
            ) : e.status === "Chưa đạt" ? (
              <XCircle className={`h-4 w-4 ${e.id === currentId ? "text-white" : "text-rose-600"}`} aria-label={tr("Chưa đạt", "Not passed")} />
            ) : (
              <Circle className="h-4 w-4" aria-label={tr("Chưa làm", "Not started")} />
            )}
            {tr(`Bài ${i + 1}`, `Exercise ${i + 1}`)}
          </button>
        </li>
      ))}
    </ol>
  );
}
