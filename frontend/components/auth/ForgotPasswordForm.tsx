"use client";

import { LangPicker } from "@/components/shell/LangToggle";
import { LogoMark } from "@/components/shell/LogoMark";
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { authApi } from "@/lib/api";
import { useLang } from "@/lib/i18n";

/** Two steps: ask for a code by email, then type the code with the new password. The code step looks the same for any email. */
export function ForgotPasswordForm() {
  const { tr } = useLang();
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const r = await authApi.forgot(email.trim());
    setBusy(false);
    if (r.error) return setError(r.error);
    setNotice(tr(`Nếu ${email.trim()} đã đăng ký, PersoAI vừa gửi mã 6 số tới email đó. Mã có hiệu lực 10 phút.`, `If ${email.trim()} is registered, PersoAI has just sent a 6-digit code to it. The code is valid for 10 minutes.`));
    setStep("code");
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code.trim())) return setError(tr("Mã gồm 6 chữ số.", "The code has 6 digits."));
    if (password.length < 8) return setError(tr("Mật khẩu cần ít nhất 8 ký tự.", "The password needs at least 8 characters."));
    if (password !== confirm) return setError(tr("Mật khẩu nhập lại không khớp.", "The passwords do not match."));
    setError(null);
    setBusy(true);
    const r = await authApi.resetPassword(email.trim(), code.trim(), password);
    setBusy(false);
    if (r.error) return setError(r.error);
    setStep("done");
  }

  const input = "field";
  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-10 sm:px-8">
      <div className="w-full max-w-md">
        <span className="mb-8 flex items-center gap-2.5 text-[24px] font-bold tracking-tight text-indigo-600">
          <LogoMark className="h-9 w-9" />
          <span>perso<span className="text-ink-900">AI</span></span>
        </span>
        <LangPicker />
        <h1 className="text-[28px] font-semibold tracking-tight text-ink-900">{tr("Quên mật khẩu", "Forgot password")}</h1>
        <p className="mt-1 text-sm text-ink-500">
          {step === "email" && tr("Nhập email đã đăng ký. PersoAI sẽ gửi mã 6 số để bạn đặt mật khẩu mới.", "Enter your registered email. PersoAI will send a 6-digit code to set a new password.")}
          {step === "code" && tr("Nhập mã trong email và chọn mật khẩu mới.", "Enter the code from the email and choose a new password.")}
          {step === "done" && tr("Mật khẩu đã được đổi.", "Your password has been changed.")}
        </p>

        {step === "done" ? (
          <div className="card mt-6 space-y-4 p-6">
            <p role="status" className="flex items-start gap-2 text-sm font-medium text-emerald-700">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {tr("Bạn có thể đăng nhập bằng mật khẩu mới.", "You can now log in with the new password.")}
            </p>
            <Link href="/dang-nhap" className="btn-primary w-full">
              {tr("Đăng nhập", "Log in")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        ) : (
          <form onSubmit={step === "email" ? sendCode : submitReset} className="card mt-6 space-y-4 p-6" noValidate>
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {error}
              </p>
            )}
            {notice && step === "code" && (
              <p role="status" className="rounded-xl bg-indigo-50 px-3 py-2.5 text-sm text-indigo-700">
                {notice}
              </p>
            )}
            <div>
              <label htmlFor="fp-email" className="text-sm font-semibold text-ink-700">Email</label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
                <input id="fp-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={step === "code"} className={`${input} pl-10`} />
              </div>
            </div>
            {step === "code" && (
              <>
                <div>
                  <label htmlFor="fp-code" className="text-sm font-semibold text-ink-700">{tr("Mã 6 số", "6-digit code")}</label>
                  <div className="relative mt-1.5">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
                    <input id="fp-code" inputMode="numeric" maxLength={6} autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className={`${input} pl-10 tracking-[0.4em]`} />
                  </div>
                </div>
                <div>
                  <label htmlFor="fp-pass" className="text-sm font-semibold text-ink-700">{tr("Mật khẩu mới", "New password")}</label>
                  <div className="relative mt-1.5">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
                    <input id="fp-pass" type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} pl-10`} />
                  </div>
                  <p className="mt-1 text-xs text-ink-400">{tr("Ít nhất 8 ký tự, tránh mật khẩu phổ biến như 12345678.", "At least 8 characters, not a common one like 12345678.")}</p>
                </div>
                <div>
                  <label htmlFor="fp-confirm" className="text-sm font-semibold text-ink-700">{tr("Nhập lại mật khẩu mới", "Confirm new password")}</label>
                  <div className="relative mt-1.5">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
                    <input id="fp-confirm" type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`${input} pl-10`} />
                  </div>
                </div>
              </>
            )}
            <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
              {busy ? tr("Đang xử lý…", "Working…") : step === "email" ? tr("Gửi mã", "Send code") : tr("Đổi mật khẩu", "Change password")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
            {step === "code" && (
              <button type="button" disabled={busy} onClick={() => sendCode()} className="focus-ring w-full rounded text-center text-sm font-semibold text-indigo-600 hover:underline disabled:opacity-60">
                {tr("Gửi lại mã (cách nhau ít nhất 1 phút)", "Resend code (at least 1 minute apart)")}
              </button>
            )}
          </form>
        )}

        <p className="mt-5 text-center text-sm text-ink-500">
          <Link href="/dang-nhap" className="focus-ring rounded font-semibold text-indigo-600 hover:underline">{tr("Quay lại đăng nhập", "Back to log in")}</Link>
        </p>
      </div>
    </div>
  );
}
