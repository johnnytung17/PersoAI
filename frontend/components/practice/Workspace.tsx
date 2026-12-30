"use client";

import type { ReactNode } from "react";
import { useLang } from "@/lib/i18n";

export type WorkView = "problem" | "code" | "result";

// One framed window: a bar with the exercises, the problem beside the dark code window, and a bar with the actions.
// Wide screens show both columns; narrower ones show one of three tabs at a time.
export function Workspace({ view, onView, header, problem, code, result, actions, names }: { view: WorkView; onView: (v: WorkView) => void; header: ReactNode; problem: ReactNode; code: ReactNode; result: ReactNode; actions: ReactNode; names?: { code: string; result: string } }) {
  const { tr } = useLang();
  const tabs: [WorkView, string][] = [
    ["problem", tr("Đề", "Problem")],
    ["code", names?.code ?? "Code"],
    ["result", names?.result ?? tr("Kết quả", "Result")],
  ];
  const shown = (v: WorkView) => (view === v ? "" : "hidden lg:block");
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white shadow-lift">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-indigo-50 px-4 py-3">{header}</div>
      <div className="flex gap-5 border-b border-line px-4 lg:hidden">
        {tabs.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)} className={`focus-ring -mb-px border-b-2 px-1 py-2 text-sm font-semibold ${view === v ? "border-indigo-600 text-ink-900" : "border-transparent text-ink-500"}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
        <div className={`min-w-0 space-y-3 p-4 ${shown("problem")}`}>{problem}</div>
        <div className={`code-dark min-w-0 p-3 ${view === "problem" ? "hidden lg:block" : ""}`}>
          <div className={`space-y-3 ${shown("code")}`}>{code}</div>
          <div className={`mt-3 space-y-3 ${shown("result")}`} aria-live="polite">
            {result}
          </div>
        </div>
      </div>
      <div className={`flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 ${view === "problem" ? "hidden lg:flex" : "flex"}`}>{actions}</div>
    </div>
  );
}
