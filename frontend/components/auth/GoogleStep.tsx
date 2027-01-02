"use client";

import { AlertCircle, ArrowRight, Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LangPicker } from "@/components/shell/LangToggle";
import { LogoMark } from "@/components/shell/LogoMark";
import { apiOrError, authApi, type AuthUser, type Role } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";

type Pending = { kind: "new" | "link"; email: string; name: string };

/** The one question left after Google: accept the terms (new account) or type the password (existing account). */
export function GoogleStep({ kind }: { kind: Pending["kind"] }) {
  const { tr, lang } = useLang();
  const router = useRouter();
  const demo = useDemo();
  const [pending, setPending] = useState<Pending | null>(null);
  const [expired, setExpired] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [consent, setConsent] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void apiOrError<Pending>("/auth/google/pending").then(({ data, error }) => {
      if (data?.kind === kind) {
        setPending(data);
        setDisplayName(data.name);
      } else setExpired(error ?? "");
    });
  }, [kind]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (kind === "new" && !displayName.trim()) return setError(tr("Hãy nhập tên hiển thị.", "Enter your display name."));
    if (kind === "new" && !consent) return setError(tr("Bạn cần đồng ý với điều khoản dữ liệu để tiếp tục.", "You need to accept the data terms to continue."));
    if (kind === "link" && !password) return setError(tr("Hãy nhập mật khẩu.", "Enter your password."));
    setError(null);
    setBusy(true);
    const r = await apiOrError<{ user: AuthUser }>(kind === "new" ? "/auth/google/complete" : "/auth/google/link", {
      method: "POST",
      body: kind === "new" ? { displayName: displayName.trim(), role, consent, lang } : { password },
    });
    if (!r.data) {
      setBusy(false);
      return setError(r.error);
    }
    // Read the account again so the page state matches the new session.
    const me = await authApi.me();
    const user = me.user ?? r.data.user;
    const { setup } = demo.signedIn(user, true);
    router.push(user.role === "mentor" ? "/mentor" : setup.survey ? "/" : "/khao-sat");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-10">
      <div className="w-full max-w-md">
        <span className="mb-8 flex items-center gap-2.5 text-[24px] font-bold tracking-tight text-indigo-600">
          <LogoMark className="h-9 w-9" />
          <span>perso<span className="text-ink-900">AI</span></span>
        </span>
        <LangPicker />
        <h1 className="text-[28px] font-semibold tracking-tight text-ink-900">
          {kind === "new" ? tr("Hoàn tất tạo tài khoản", "Finish creating your account") : tr("Liên kết với Google", "Link with Google")}
        </h1>

        {expired !== null ? (
          <div className="card mt-6 space-y-4 p-6">
            <p role="alert" className="text-sm font-medium text-rose-700">
              {expired || tr("Phiên đăng nhập Google đã hết hạn.", "The Google sign-in has expired.")}
            </p>
            <Link href="/dang-nhap" className="btn-primary w-full">
              {tr("Quay lại đăng nhập", "Back to log in")}
            </Link>
          </div>
        ) : !pending ? (
          <p role="status" className="mt-6 flex items-center gap-2 text-sm text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {tr("Đang tải…", "Loading…")}
          </p>
        ) : (
          <>
            <p className="mt-1 break-words text-sm text-ink-500">
              {kind === "new"
                ? tr(`Đăng nhập Google: ${pending.email}. Tài khoản này không cần mật khẩu.`, `Google account: ${pending.email}. No password is needed.`)
                : tr(
                    `${pending.email} đã có tài khoản PersoAI. Nhập mật khẩu của tài khoản đó một lần để liên kết.`,
                    `${pending.email} already has a PersoAI account. Enter its password once to link them.`,
                  )}
            </p>
            <form onSubmit={submit} className="card mt-6 space-y-4 p-6" noValidate>
              {error && (
                <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {error}
                </p>
              )}
              {kind === "new" ? (
                <>
                  <fieldset>
                    <legend className="mb-1.5 text-sm font-semibold text-ink-900">{tr("Bạn là", "You are a")}</legend>
                    <div className="grid grid-cols-2 gap-2" role="radiogroup">
                      {([
                        ["student", tr("Học viên", "Student"), tr("Lập kế hoạch và tự học", "Plan and study on your own")],
                        ["mentor", "Mentor", tr("Theo dõi học viên đã đồng ý", "Follow students who accepted you")],
                      ] as const).map(([v, label, hint]) => (
                        <label
                          key={v}
                          className={`cursor-pointer rounded-lg border p-3 text-sm ${role === v ? "border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600" : "border-line-strong hover:border-ink-500"}`}
                        >
                          <input type="radio" name="role" value={v} checked={role === v} onChange={() => setRole(v)} className="sr-only" />
                          <span className="block font-semibold text-ink-900">{label}</span>
                          <span className="block text-xs text-ink-500">{hint}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    <label htmlFor="g-name" className="text-sm font-semibold text-ink-700">{tr("Tên hiển thị", "Display name")}</label>
                    <input id="g-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} autoComplete="name" className="field mt-1.5 w-full" />
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-slate-50 p-3 text-sm text-ink-700">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600" />
                    <span>
                      {tr("Tôi từ 18 tuổi trở lên và đồng ý để PersoAI gửi các đoạn cần thiết tới dịch vụ LLM bên ngoài (gói không dùng dữ liệu để huấn luyện).", "I am 18 or older and agree that PersoAI may send the necessary passages to an external LLM service (on a plan that does not train on the data).")}
                    </span>
                  </label>
                </>
              ) : (
                <div>
                  <label htmlFor="g-password" className="text-sm font-semibold text-ink-700">{tr("Mật khẩu PersoAI", "PersoAI password")}</label>
                  <div className="relative mt-1.5">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" aria-hidden />
                    <input id="g-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="field w-full pl-10" />
                  </div>
                  <p className="mt-2 text-right text-sm">
                    <Link href="/quen-mat-khau" className="focus-ring rounded font-semibold text-indigo-600 hover:underline">{tr("Quên mật khẩu?", "Forgot your password?")}</Link>
                  </p>
                </div>
              )}
              <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
                {busy ? tr("Đang xử lý…", "Working…") : kind === "new" ? tr("Tạo tài khoản", "Create account") : tr("Liên kết và đăng nhập", "Link and log in")}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            </form>
            <p className="mt-5 text-center text-sm text-ink-500">
              <Link href="/dang-nhap" className="focus-ring rounded font-semibold text-indigo-600 hover:underline">{tr("Quay lại đăng nhập", "Back to log in")}</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
