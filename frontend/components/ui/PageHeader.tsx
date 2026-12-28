"use client";

import { useLang, type Pair } from "@/lib/i18n";

// Page title in Coursera style: large text, one-line description, action on the right.
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string | Pair;
  description?: string | Pair;
  actions?: React.ReactNode;
}) {
  const { tr } = useLang();
  const text = (v: string | Pair) => (typeof v === "string" ? v : tr(...v));
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="page-title">{text(title)}</h1>
        {description && <p className="mt-1 max-w-3xl text-[15px] text-ink-500">{text(description)}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
