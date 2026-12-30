"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useLang } from "@/lib/i18n";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

// A screen that covers the whole window, app menus included, for work that needs room and attention.
// The children stay mounted while it is closed, so what was typed in it is still there next time.
export function FocusScreen({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const { tr } = useLang();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const lastFocused = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const nodes = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.getClientRects().length);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!first) return;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      lastFocused?.focus?.();
    };
  }, [open]);

  if (typeof document === "undefined") return null;
  // Above the header, the bottom menu and the assistant button; below dialogs.
  return createPortal(
    <div ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`fixed inset-0 z-[45] flex-col bg-white outline-none ${open ? "flex" : "hidden"}`}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
        <h2 className="truncate text-base font-semibold text-ink-900">{title}</h2>
        <button type="button" className="btn-secondary shrink-0 px-3 py-1.5" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden />
          {tr("Thoát", "Close")}
        </button>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>,
    document.body,
  );
}
