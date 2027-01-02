"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useLang } from "@/lib/i18n";

type Tone = "ok" | "error" | "info";
type Toast = { id: number; message: string; tone: Tone };
/** `show` = it worked, `fail` = it did not, `note` = something to know or still running. */
type ToastCtx = { show: (message: string) => void; fail: (message: string) => void; note: (message: string) => void };

const TONES = {
  ok: { Icon: CheckCircle2, className: "bg-emerald-50 text-emerald-600" },
  error: { Icon: AlertCircle, className: "bg-rose-50 text-rose-600" },
  info: { Icon: Info, className: "bg-indigo-50 text-indigo-600" },
} as const;

const Ctx = createContext<ToastCtx>({ show: () => {}, fail: () => {}, note: () => {} });

export function useToast() {
  return useContext(Ctx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { tr } = useLang();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const add = useCallback(
    (message: string, tone: Tone) => {
      const id = nextId.current++;
      setToasts((t) => [...t, { id, message, tone }]);
      window.setTimeout(() => dismiss(id), 3500);
    },
    [dismiss],
  );
  const value = useMemo<ToastCtx>(() => ({ show: (m) => add(m, "ok"), fail: (m) => add(m, "error"), note: (m) => add(m, "info") }), [add]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-0 top-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-24 md:top-auto md:items-end md:pr-6"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const { Icon, className } = TONES[t.tone];
            return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-lg border border-line bg-white px-4 py-3 shadow-lift"
            >
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${className}`}>
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <p className="flex-1 text-sm font-medium text-ink-900">{t.message}</p>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="focus-ring rounded-lg p-1 text-ink-400 hover:bg-slate-100 hover:text-ink-700"
                aria-label={tr("Đóng thông báo", "Dismiss notification")}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
