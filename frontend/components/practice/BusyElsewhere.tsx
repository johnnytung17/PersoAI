"use client";

import { Loader2 } from "lucide-react";
import { useLang } from "@/lib/i18n";

/** Why the buttons of this exercise are off: another one is still being run or graded. */
export function BusyElsewhere({ number }: { number: number }) {
  const { tr } = useLang();
  return (
    <span className="flex items-center gap-1.5 text-xs text-ink-500" role="status">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      {tr(`Đang chờ Bài ${number}`, `Waiting for Exercise ${number}`)}
    </span>
  );
}
