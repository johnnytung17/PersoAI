"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type DropItem = { text: string; note?: string; href?: string; onClick?: () => void; disabled?: boolean; className?: string };

/** One button that holds the less used actions of a page. */
export function DropMenu({ label, items, className = "" }: { label: string; items: DropItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const cls = "focus-ring block w-full px-4 py-2.5 text-left text-sm font-semibold text-ink-900 hover:bg-indigo-50 disabled:opacity-50";
  return (
    <div ref={box} className={`relative ${className}`}>
      <button ref={trigger} type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="btn min-h-[44px] border border-line-strong bg-white text-ink-700 hover:border-ink-500">
        {label}
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul className="absolute left-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-line bg-white py-1 shadow-lift sm:left-auto sm:right-0">
          {items.map((i) => {
            const body = (
              <>
                {i.text}
                {i.note && <span className="block text-[13px] font-normal text-ink-500">{i.note}</span>}
              </>
            );
            return (
              <li key={i.text} className={i.className}>
                {i.href ? (
                  <Link href={i.href} className={cls}>
                    {body}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={cls}
                    disabled={i.disabled}
                    onClick={() => {
                      trigger.current?.focus(); // a dialog opened from here gives the focus back to the button
                      setOpen(false);
                      i.onClick?.();
                    }}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
