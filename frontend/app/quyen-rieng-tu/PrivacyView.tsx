"use client";

import { AlertOctagon, CheckCircle2, Download, Loader2, Send, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GoogleMark } from "@/components/auth/GoogleButton";
import { FadeUp } from "@/components/ui/FadeUp";
import { Modal } from "@/components/ui/Modal";
import { apiOrError, googleStartUrl } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { privacyNotSent, privacySent } from "@/lib/mock";
import { useLang } from "@/lib/i18n";

export function PrivacyView() {
  const { tr, lang } = useLang();
  const { logout, user } = useDemo();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // Back from Google (?google=confirmed|wrong|…): an account without a password is confirmed there before deleting.
  const [google, setGoogle] = useState<string | null>(null);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("google");
    if (!code) return;
    setGoogle(code);
    setConfirmOpen(true);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const needsGoogle = !user.hasPassword && google !== "confirmed";
  const googleProblem =
    google === "wrong"
      ? tr("Đó không phải tài khoản Google của tài khoản PersoAI này.", "That is not the Google account of this PersoAI account.")
      : google && google !== "confirmed"
        ? tr("Chưa xác nhận được bằng Google. Bạn thử lại nhé.", "Could not confirm with Google. Please try again.")
        : null;

  async function download() {
    setDownloading(true);
    setDownloadError(null);
    const { data, error } = await apiOrError<Record<string, unknown>>("/account/export");
    setDownloading(false);
    if (!data) return setDownloadError(error ?? tr("Chưa tải được dữ liệu. Bạn thử lại nhé.", "Could not download your data. Please try again."));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${tr("persoai-du-lieu", "persoai-data")}-${new Date().toISOString().slice(0, 10)}.json`;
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
    if ((user.hasPassword && !password) || needsGoogle || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const { data, error } = await apiOrError<{ ok: boolean }>("/account/delete", { method: "POST", body: { password } });
    setDeleting(false);
    if (!data) {
      setGoogle(null); // the Google confirmation may have expired
      setPassword("");
      passwordRef.current?.focus();
      return setDeleteError(error ?? tr("Chưa xoá được tài khoản. Bạn thử lại nhé.", "Could not delete the account. Please try again."));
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
              <h2 className="text-xl font-semibold text-ink-900">{tr("Dữ liệu nào được gửi tới mô hình ngôn ngữ (LLM)?", "What data is sent to the language model (LLM)?")}</h2>
              <p className="mt-1 text-sm leading-6 text-ink-700">
                {tr("PersoAI dùng mô hình Claude của Anthropic để trả lời câu hỏi, soạn lộ trình, kế hoạch và viết nhận xét. Mỗi tính năng chỉ gửi phần dữ liệu nêu dưới đây. Số liệu báo cáo được tính bằng SQL, không do mô hình tính.", "PersoAI uses Anthropic's Claude model to answer questions, draft roadmaps and plans and write comments. Each feature sends only the data listed below. Report figures are computed with SQL, not by the model.")}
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
              {tr("Được gửi", "Sent")}
            </h3>
            <ul className="mt-3 space-y-2.5">
              {privacySent.map((p) => tr(...p)).map((t) => (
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
              {tr("Không bao giờ gửi", "Never sent")}
            </h3>
            <ul className="mt-3 space-y-2.5">
              {privacyNotSent.map((p) => tr(...p)).map((t) => (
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
            {tr("Dữ liệu của bạn", "Your data")}
          </h3>
          <p className="mt-1 text-sm text-ink-500">
            {tr("Nếu dùng nút Google: PersoAI nhận email và tên từ Google, và lưu mã định danh tài khoản Google của bạn.", "If you use the Google button: PersoAI receives your email and name from Google and stores your Google account identifier.")}
          </p>
          <p className="mt-2 text-sm text-ink-500">
            {tr("Dữ liệu được lưu trên máy tính cá nhân của người làm đồ án PersoAI. Khi bạn dùng qua Internet, dữ liệu đi qua Cloudflare. Email nhắc việc và mã xác nhận được gửi qua Gmail của Google.", "Your data is stored on the personal computer of the student who runs PersoAI as a thesis project. When you use it over the Internet, the data passes through Cloudflare. Reminder emails and codes are sent through Google's Gmail.")}
          </p>
          <div className="mt-4 flex flex-col gap-4 rounded-2xl bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-ink-900">{tr("Tải bản sao dữ liệu", "Download a copy of your data")}</p>
              <p className="text-sm text-ink-500">{tr("Hồ sơ, kế hoạch, nhật ký, kết quả làm bài, lịch sử hỏi đáp và tin nhắn (file JSON). Không gồm file tài liệu gốc và ảnh.", "Profile, plans, logs, quiz results, Q&A history and messages (a JSON file). Original documents and images are not included.")}</p>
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
              {downloading ? tr("Đang chuẩn bị…", "Preparing…") : tr("Tải dữ liệu của tôi", "Download my data")}
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-4 rounded-2xl border border-rose-200 bg-rose-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-rose-800">{tr("Vùng nguy hiểm", "Danger zone")}</p>
              <p className="text-sm text-rose-700/80">{tr("Xoá vĩnh viễn tài khoản, tài liệu, kế hoạch và nhật ký. Bản sao lưu hằng ngày của máy chủ còn giữ dữ liệu tối đa 14 ngày.", "Permanently delete your account, documents, plans and logs. The server's daily backups keep the data for up to 14 more days.")}</p>
            </div>
            <button type="button" className="btn-danger shrink-0" onClick={() => setConfirmOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden />
              {tr("Xoá tài khoản và toàn bộ dữ liệu", "Delete account and all data")}
            </button>
          </div>
        </section>
      </FadeUp>

      <Modal
        open={confirmOpen}
        onClose={closeConfirm}
        title={tr("Xoá tài khoản và toàn bộ dữ liệu?", "Delete your account and all data?")}
        description={tr("Hành động này không thể hoàn tác.", "This cannot be undone.")}
        tone="danger"
        size="sm"
        icon={<AlertOctagon className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeConfirm} disabled={deleting}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="submit" form="delete-account" className="btn-danger" disabled={(user.hasPassword ? !password : needsGoogle) || deleting}>
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
              {deleting ? tr("Đang xoá…", "Deleting…") : tr("Xoá vĩnh viễn", "Delete forever")}
            </button>
          </>
        }
      >
        <p className="text-sm leading-6 text-ink-700">
          {tr("Toàn bộ tài liệu đã tải lên, hồ sơ, các phiên bản kế hoạch, nhật ký học, lịch sử hỏi đáp và tin nhắn với mentor hoặc học viên (cả hai phía) sẽ bị xoá khỏi PersoAI. Chỉ còn lại số liệu chi phí AI, không gắn với bạn.", "All uploaded documents, your profile, plan versions, study logs, Q&A history and messages with your mentor or students (both sides) are deleted from PersoAI. Only AI cost figures remain, not linked to you.")}
        </p>
        <form id="delete-account" onSubmit={(e) => void removeAccount(e)} className="mt-4">
          {!user.hasPassword && (
            <div className="space-y-2">
              {needsGoogle ? (
                <>
                  <p className="text-sm text-ink-700">{tr("Tài khoản này đăng nhập bằng Google. Xác nhận lại bằng Google để xoá.", "This account signs in with Google. Confirm with Google again to delete it.")}</p>
                  <a href={googleStartUrl("delete", lang)} className="btn-secondary w-full">
                    <GoogleMark className="h-4 w-4" />
                    {tr("Xác nhận bằng Google", "Confirm with Google")}
                  </a>
                </>
              ) : (
                <p className="text-sm font-medium text-emerald-700" role="status">{tr("Đã xác nhận bằng Google. Nút xoá dùng được trong 5 phút.", "Confirmed with Google. The delete button works for 5 minutes.")}</p>
              )}
              {googleProblem && <p className="text-sm font-medium text-rose-700" role="alert">{googleProblem}</p>}
            </div>
          )}
          {user.hasPassword && (
            <>
            <label htmlFor="delete-password" className="text-sm font-semibold text-ink-700">
              {tr("Nhập mật khẩu để xác nhận", "Enter your password to confirm")}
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
            </>
          )}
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
