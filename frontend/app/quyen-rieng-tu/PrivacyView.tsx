"use client";

import { AlertOctagon, CheckCircle2, Download, Loader2, Send, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { FadeUp } from "@/components/ui/FadeUp";
import { Modal } from "@/components/ui/Modal";
import { apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { privacyNotSent, privacySent } from "@/lib/mock";

export function PrivacyView() {
  const { logout } = useDemo();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function download() {
    setDownloading(true);
    setDownloadError(null);
    const { data, error } = await apiOrError<Record<string, unknown>>("/account/export");
    setDownloading(false);
    if (!data) return setDownloadError(error ?? "Chưa tải được dữ liệu. Bạn thử lại nhé.");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `persoai-du-lieu-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function closeConfirm() {
    if (deleting) return;
    setConfirmOpen(false);
    setPassword("");
    setDeleteError(null);
  }

  async function removeAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!password || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const { data, error } = await apiOrError<{ ok: boolean }>("/account/delete", { method: "POST", body: { password } });
    setDeleting(false);
    if (!data) {
      setPassword("");
      passwordRef.current?.focus();
      return setDeleteError(error ?? "Chưa xoá được tài khoản. Bạn thử lại nhé.");
    }
    // Study progress and quiz answers are also remembered in this browser.
    try {
      for (const k of Object.keys(window.localStorage)) if (k.startsWith("persoai.")) window.localStorage.removeItem(k);
    } catch {
      /* storage blocked: nothing was remembered */
    }
    await logout(); // the shell then goes to the login page
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <FadeUp>
        <div className="rounded-lg bg-indigo-50 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <ShieldCheck className="mt-0.5 h-7 w-7 shrink-0 text-indigo-600" aria-hidden />
            <div>
              <h2 className="text-xl font-semibold text-ink-900">Dữ liệu nào được gửi tới mô hình ngôn ngữ (LLM)?</h2>
              <p className="mt-1 text-sm leading-6 text-ink-700">
                PersoAI dùng mô hình Claude của Anthropic để trả lời câu hỏi, soạn lộ trình, kế hoạch và viết nhận xét. Mỗi tính
                năng chỉ gửi phần dữ liệu nêu dưới đây. Số liệu báo cáo được tính bằng SQL, không do mô hình tính.
              </p>
            </div>
          </div>
        </div>
      </FadeUp>

      <div className="grid gap-4 md:grid-cols-2">
        <FadeUp delay={0.05}>
          <section aria-labelledby="sent-heading" className="card h-full p-5">
            <h3 id="sent-heading" className="flex items-center gap-2 text-sm font-bold text-ink-900">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-50 text-indigo-600" aria-hidden>
                <Send className="h-3.5 w-3.5" />
              </span>
              Được gửi
            </h3>
            <ul className="mt-3 space-y-2.5">
              {privacySent.map((t) => (
                <li key={t} className="flex gap-2.5 text-sm text-ink-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </section>
        </FadeUp>
        <FadeUp delay={0.1}>
          <section aria-labelledby="notsent-heading" className="card h-full p-5">
            <h3 id="notsent-heading" className="flex items-center gap-2 text-sm font-bold text-ink-900">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-50 text-emerald-600" aria-hidden>
                <ShieldCheck className="h-3.5 w-3.5" />
              </span>
              Không bao giờ gửi
            </h3>
            <ul className="mt-3 space-y-2.5">
              {privacyNotSent.map((t) => (
                <li key={t} className="flex gap-2.5 text-sm text-ink-700">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
          </section>
        </FadeUp>
      </div>

      <FadeUp delay={0.15}>
        <section aria-labelledby="data-heading" className="card p-5 sm:p-6">
          <h3 id="data-heading" className="text-base font-bold text-ink-900">
            Dữ liệu của bạn
          </h3>
          <div className="mt-4 flex flex-col gap-4 rounded-2xl bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-ink-900">Tải bản sao dữ liệu</p>
              <p className="text-sm text-ink-500">Hồ sơ, kế hoạch, nhật ký, kết quả làm bài, lịch sử hỏi đáp và tin nhắn (file JSON). Không gồm file tài liệu gốc và ảnh.</p>
              {downloadError && (
                <p className="mt-1 text-sm font-medium text-rose-700" role="alert">
                  {downloadError}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn-secondary shrink-0"
              onClick={() => void download()}
              disabled={downloading}
            >
              {downloading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
              {downloading ? "Đang chuẩn bị…" : "Tải dữ liệu của tôi"}
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-4 rounded-2xl border border-rose-200 bg-rose-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-rose-800">Vùng nguy hiểm</p>
              <p className="text-sm text-rose-700/80">Xoá vĩnh viễn tài khoản, tài liệu, kế hoạch và nhật ký.</p>
            </div>
            <button type="button" className="btn-danger shrink-0" onClick={() => setConfirmOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden />
              Xoá tài khoản và toàn bộ dữ liệu
            </button>
          </div>
        </section>
      </FadeUp>

      <Modal
        open={confirmOpen}
        onClose={closeConfirm}
        title="Xoá tài khoản và toàn bộ dữ liệu?"
        description="Hành động này không thể hoàn tác."
        tone="danger"
        size="sm"
        icon={<AlertOctagon className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeConfirm} disabled={deleting}>
              Huỷ
            </button>
            <button type="submit" form="delete-account" className="btn-danger" disabled={!password || deleting}>
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
              {deleting ? "Đang xoá…" : "Xoá vĩnh viễn"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-ink-700">
          Toàn bộ tài liệu đã tải lên, hồ sơ, các phiên bản kế hoạch, nhật ký học, lịch sử hỏi đáp và tin nhắn với mentor hoặc học viên (cả hai phía) sẽ bị xoá khỏi PersoAI. Chỉ còn lại số liệu chi phí AI, không gắn với bạn.
        </p>
        <form id="delete-account" onSubmit={(e) => void removeAccount(e)} className="mt-4">
          <label htmlFor="delete-password" className="text-sm font-semibold text-ink-700">
            Nhập mật khẩu để xác nhận
          </label>
          <input
            id="delete-password"
            ref={passwordRef}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="field mt-1.5 w-full"
            data-autofocus
          />
          {deleteError && (
            <p className="mt-2 text-sm font-medium text-rose-700" role="alert">
              {deleteError}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
