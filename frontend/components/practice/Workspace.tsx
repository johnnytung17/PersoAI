"use client";

import type { ReactNode } from "react";
import { useLang } from "@/lib/i18n";

export type WorkView = "problem" | "code" | "result";

// Wide screens: the problem on the left, the editor with its results on the right. Narrower: one of three tabs at a time.
// The right side is a dark code window (.code-dark in globals.css).
export function Workspace({ view, onView, problem, code, result }: { view: WorkView; onView: (v: WorkView) => void; problem: ReactNode; code: ReactNode; result: ReactNode }) {
  const { tr } = useLang();
  const tabs: [WorkView, string][] = [
    ["problem", tr("Đề", "Problem")],
    ["code", "Code"],
    ["result", tr("Kết quả", "Result")],
  ];
  const shown = (v: WorkView) => (view === v ? "" : "hidden lg:block");
  return (
    <div>
      <div className="mb-3 flex gap-5 border-b border-line lg:hidden">
        {tabs.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)} className={`focus-ring -mb-px border-b-2 px-1 py-2 text-sm font-semibold ${view === v ? "border-indigo-600 text-ink-900" : "border-transparent text-ink-500"}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)] lg:gap-5">
        <div className={`min-w-0 space-y-3 ${shown("problem")}`}>{problem}</div>
        <div className={`code-dark min-w-0 rounded-lg p-3 ${view === "problem" ? "hidden lg:block" : ""}`}>
          <div className={`space-y-3 ${shown("code")}`}>{code}</div>
          <div className={`mt-3 space-y-3 ${shown("result")}`} aria-live="polite">
            {result}
          </div>
        </div>
      </div>
    </div>
  );
}
