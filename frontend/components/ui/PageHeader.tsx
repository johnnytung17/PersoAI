"use client";

import { useLang, type Pair } from "@/lib/i18n";

// Page title in Coursera style: large text, one-line description, action on the right.
export function PageHeader({
  title,
  description,
  actions,
  hideTitle,
}: {
  title: string | Pair;
  description?: string | Pair;
  actions?: React.ReactNode;
  /** The highlighted menu item already names the page: keep the h1 for screen readers only.
      "desktop" keeps it visible below lg, where the page sits under "More" in the bottom menu. */
  hideTitle?: "always" | "desktop";
}) {
  const { tr } = useLang();
  const text = (v: string | Pair) => (typeof v === "string" ? v : tr(...v));
  const hidden = hideTitle === "always" ? "sr-only" : hideTitle === "desktop" ? "lg:sr-only" : "";
  // Nothing left to show: drop the spacing too.
  const bare = !description && !actions;
  const gap = bare && hideTitle === "always" ? "" : bare && hideTitle === "desktop" ? "mb-6 lg:mb-0" : "mb-6";
  return (
    <div className={`${gap} flex flex-wrap items-end justify-between gap-4`}>
      <div className="min-w-0">
        <h1 className={`page-title ${hidden}`}>{text(title)}</h1>
        {description && <p className="mt-1 max-w-3xl text-[15px] text-ink-500">{text(description)}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
