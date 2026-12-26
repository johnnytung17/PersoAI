"use client";

import { Loader2, RefreshCw, WifiOff } from "lucide-react";
import { useState } from "react";
import { useLang } from "@/lib/i18n";

/** Shown when the student's data could not be loaded. Never replace it with sample data: it would look like the student's own. */
export function OfflineState({ onRetry, message }: { onRetry: () => unknown; message?: string | null }) {
  const { tr } = useLang();
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    await onRetry();
    setBusy(false);
  }

  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center" role="alert">
      <WifiOff className="h-8 w-8 text-ink-500" aria-hidden />
      <p className="text-lg font-semibold text-ink-900">{tr("Chưa tải được dữ liệu của bạn", "Your data could not be loaded")}</p>
      <p className="max-w-md text-[15px] text-ink-500">{message ?? tr("Không kết nối được máy chủ PersoAI. Dữ liệu của bạn không bị ảnh hưởng, hãy thử lại sau ít phút.", "Cannot reach the PersoAI server. Your data is not affected; try again in a few minutes.")}</p>
      <button type="button" className="btn-primary mt-2" onClick={() => void retry()} disabled={busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
        {tr("Thử lại", "Try again")}
      </button>
    </div>
  );
}
