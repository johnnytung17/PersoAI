"use client";

import { Loader2, RefreshCw, WifiOff } from "lucide-react";
import { useState } from "react";

/** Shown when the student's data could not be loaded. Never replace it with sample data: it would look like the student's own. */
export function OfflineState({ onRetry, message }: { onRetry: () => unknown; message?: string | null }) {
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    await onRetry();
    setBusy(false);
  }

  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center" role="alert">
      <WifiOff className="h-8 w-8 text-ink-500" aria-hidden />
      <p className="text-lg font-semibold text-ink-900">Chưa tải được dữ liệu của bạn</p>
      <p className="max-w-md text-[15px] text-ink-500">{message ?? "Không kết nối được máy chủ PersoAI. Dữ liệu của bạn không bị ảnh hưởng, hãy thử lại sau ít phút."}</p>
      <button type="button" className="btn-primary mt-2" onClick={() => void retry()} disabled={busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />}
        Thử lại
      </button>
    </div>
  );
}
