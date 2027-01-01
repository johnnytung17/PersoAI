"use client";

import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useLang } from "@/lib/i18n";

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  tone?: "default" | "danger";
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /** Shown above the title. */
  top?: React.ReactNode;
  /** Takes the whole screen on phones. */
  fill?: boolean;
};

const sizes = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-5xl" };

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  description,
  icon,
  tone = "default",
  children,
  footer,
  size = "md",
  top,
  fill,
}: ModalProps) {
  const { tr } = useLang();
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const lastFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const t = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const preferred =
        panel.querySelector<HTMLElement>("[data-autofocus]") ??
        panel.querySelector<HTMLElement>("input, select, textarea") ??
        panel;
      preferred.focus();
    }, 40);

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const nodes = panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      lastFocused?.focus?.();
    };
  }, [open]);

  if (typeof document === "undefined") return null;
  // In the body, not where it is written: the spacing of a surrounding list (space-y) would push the overlay down.
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
          <motion.div
            className="absolute inset-0 bg-ink-900/40 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className={`relative w-full ${fill ? "flex h-[100dvh] flex-col sm:block sm:h-auto sm:max-h-[90vh]" : "max-h-[90vh] rounded-t-xl"} ${sizes[size]} overflow-y-auto bg-white shadow-2xl outline-none sm:rounded-lg`}
          >
            <div className="flex items-start gap-3 px-5 pb-2 pt-5 sm:px-6">
              {icon && (
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${
                    tone === "danger" ? "bg-rose-50 text-rose-600" : "bg-brand-soft text-indigo-600"
                  }`}
                  aria-hidden
                >
                  {icon}
                </span>
              )}
              <div className="min-w-0 flex-1">
                {top && <div className="mb-6 flex min-h-[36px] flex-col justify-center">{top}</div>}
                <h2 id={titleId} className="text-xl font-semibold text-ink-900 [overflow-wrap:anywhere]">
                  {title}
                </h2>
                {description && (
                  <p id={descId} className="mt-0.5 text-sm text-ink-500 [overflow-wrap:anywhere]">
                    {description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="focus-ring -mr-1 rounded-xl p-2 text-ink-400 transition hover:bg-slate-100 hover:text-ink-700"
                aria-label={tr("Đóng hộp thoại", "Close dialog")}
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className={`px-5 py-3 sm:px-6 ${fill ? "flex-1 sm:flex-none" : ""}`}>{children}</div>
            {footer && (
              <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
