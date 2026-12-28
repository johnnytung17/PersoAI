"use client";

/** A few views of the same content, one shown at a time. */
export function Segmented<K extends string>({ label, options, value, onChange, className = "flex" }: { label: string; options: readonly (readonly [key: K, text: string])[]; value: K; onChange: (key: K) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`rounded-lg bg-slate-100 p-1 ${className}`}>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`focus-ring min-h-[36px] whitespace-nowrap rounded px-3.5 text-sm font-semibold transition-colors ${value === key ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-900"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
