"use client";

import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, Sparkles, User } from "lucide-react";
import { LangPicker } from "@/components/shell/LangToggle";
import { LogoMark } from "@/components/shell/LogoMark";
import Link from "next/link";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authApi, type BetaInfo, type Role } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";

function Field({
  id,
  label,
  type,
  value,
  onChange,
  icon,
  autoComplete,
  hint,
  readOnly,
}: {
  id: string;
  label: string;
  type: string;
  value: string;
  onChange: (v: string) => void;
  icon: React.ReactNode;
  autoComplete: string;
  hint?: string;
  readOnly?: boolean;
}) {
  const { tr } = useLang();
  const [show, setShow] = useState(false);
  const isPassword = type === "password";
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-ink-700">
        {label}
      </label>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" aria-hidden>
          {icon}
        </span>
        <input
          id={id}
          type={isPassword && show ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          required
          readOnly={readOnly}
          className={`field pl-10 pr-11 ${readOnly ? "bg-slate-100" : ""}`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="focus-ring absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-400 hover:text-ink-700"
            aria-label={show ? tr("Ẩn mật khẩu", "Hide password") : tr("Hiện mật khẩu", "Show password")}
          >
            {show ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
          </button>
        )}
      </div>
      {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
    </div>
  );
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { tr } = useLang();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [consent, setConsent] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isLogin = mode === "login";
  const demo = useDemo();

  // Invite-only beta: who may register, and where to ask for an invite. The link is /dang-ky?moi=<token>.
  const [beta, setBeta] = useState<BetaInfo | null | undefined>(undefined);
  const [invite, setInvite] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("moi") ?? "";
    setInvite(token);
    void authApi.beta(token).then((info) => {
      setBeta(info);
      if (info?.email) setEmail(info.email);
    });
  }, []);
  const closed = beta?.inviteOnly === true;
  const invited = !isLogin && closed && !!beta.email;
  // Nothing of the registration form is shown until it is known whether this visitor may use it.
  const showForm = isLogin || (beta !== undefined && (!closed || invited));

  // With a valid session there is no need to stay on the login/registration page.
  useEffect(() => {
    if (demo.session === "in" && !busy) router.replace("/");
  }, [demo.session, busy, router]);

  // The server comes back here with ?google=<code> when signing in with Google did not work.
  const [googleError, setGoogleError] = useState<string | null>(null);
  useEffect(() => {
    setGoogleError(new URLSearchParams(window.location.search).get("google"));
  }, []);
  const googleMessage =
    googleError === null
      ? null
      : googleError === "cancelled"
        ? tr("Bạn đã huỷ đăng nhập bằng Google.", "You cancelled the Google sign-in.")
        : googleError === "unverified"
          ? tr("Google chưa xác minh email của tài khoản này.", "Google has not verified this account's email.")
          : googleError === "other_google"
            ? tr("Email này đã liên kết với một tài khoản Google khác.", "This email is already linked to another Google account.")
            : googleError === "not_invited"
              ? tr("PersoAI đang dùng thử theo lời mời. Email này chưa được mời.", "PersoAI is in an invite-only trial. This email has not been invited.")
              : tr("Không đăng nhập được bằng Google. Bạn thử lại nhé.", "Could not sign in with Google. Please try again.");
  const shownError = error ?? googleMessage;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!isLogin && !displayName.trim()) {
      setError(tr("Hãy nhập tên hiển thị.", "Enter your display name."));
      return;
    }
    if (!email.trim() || !password) {
      setError(tr("Hãy nhập email và mật khẩu.", "Enter your email and password."));
      return;
    }
    if (!isLogin && password.length < 8) {
      setError(tr("Mật khẩu cần ít nhất 8 ký tự.", "The password needs at least 8 characters."));
      return;
    }
    if (!isLogin && password !== confirm) {
      setError(tr("Mật khẩu nhập lại không khớp.", "The passwords do not match."));
      return;
    }
    if (!isLogin && !consent) {
      setError(tr("Bạn cần đồng ý với điều khoản dữ liệu để tiếp tục.", "You need to accept the data terms to continue."));
      return;
    }
    setError(null);
    setBusy(true);
    const r = isLogin ? await authApi.login(email.trim(), password) : await authApi.register(email.trim(), password, displayName.trim(), consent, role, invite);
    if (!r.user) {
      setBusy(false);
      setError(r.error ?? tr("Không đăng nhập được.", "Could not log in."));
      return;
    }
    // Registration = new user (starts empty). Login: if the profile is not confirmed, go to Survey (activity 4.2).
    const { setup } = demo.signedIn(r.user, true);
    // A mentor has no study profile: go straight to the student list.
    router.push(r.user.role === "mentor" ? "/mentor" : setup.survey ? "/" : "/khao-sat");
  }

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="hidden flex-col justify-between bg-indigo-50 p-12 lg:flex">
        <span className="flex items-center gap-3 text-[26px] font-bold tracking-tight text-indigo-600">
          <LogoMark className="h-10 w-10" />
          <span>perso<span className="text-ink-900">AI</span></span>
        </span>
        <div className="max-w-md">
          <h2 className="text-[34px] font-semibold leading-tight text-ink-900">{tr("Học bất kỳ môn nào, theo kế hoạch vừa sức với quỹ giờ của bạn.", "Learn any course, with a plan that fits the time you have.")}</h2>
          <ul className="mt-8 space-y-3 text-[15px] text-ink-700">
            {[
              tr("Tự thêm môn học và tải tài liệu của chính bạn", "Add your own courses and upload your own materials"),
              tr("Lộ trình và kế hoạch tuần theo giờ rảnh và hạn chót thật", "Roadmaps and weekly plans built on your real free hours and deadlines"),
              tr("Hỏi đáp trích nguồn từ tài liệu bạn đã tải lên", "Answers that cite the materials you uploaded"),
              tr("Báo cáo tuần từ nhật ký bạn đã ghi", "Weekly reports from the study log you keep"),
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-ink-500">{tr("PersoAI · Trợ lý học tập cá nhân hóa", "PersoAI · Personalized study assistant")}</p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <span className="mb-8 flex items-center gap-2.5 text-[24px] font-bold tracking-tight text-indigo-600 lg:hidden">
            <LogoMark className="h-9 w-9" />
            <span>perso<span className="text-ink-900">AI</span></span>
          </span>
          <LangPicker />
          <h1 className="text-[28px] font-semibold tracking-tight text-ink-900">{isLogin ? tr("Đăng nhập", "Log in") : tr("Tạo tài khoản", "Create account")}</h1>
          <p className="mt-1 text-sm text-ink-500">
            {isLogin ? tr("Chào mừng bạn quay lại. Đăng nhập để tiếp tục kế hoạch tuần.", "Welcome back. Log in to continue your weekly plan.") : tr("Chỉ cần email và mật khẩu. Hồ sơ học tập sẽ tạo ở bước sau.", "Just an email and a password. Your study profile comes next.")}
          </p>

          {invited && (
            <p className="mt-4 break-words rounded-xl bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
              <strong className="block">{tr("Bạn được mời dùng thử PersoAI.", "You are invited to try PersoAI.")}</strong>
              {tr(`Link mời dành riêng cho ${beta.email}.`, `This invite link is for ${beta.email} only.`)}
            </p>
          )}
          {!isLogin && closed && !invited && (
            <p role="alert" className="mt-4 rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
              <strong className="block">{tr("PersoAI đang dùng thử theo lời mời.", "PersoAI is in an invite-only trial.")}</strong>
              {invite
                ? tr("Link mời này không còn dùng được. Bạn hãy xin link mới.", "This invite link no longer works. Please ask for a new one.")
                : tr("Bạn cần link mời để tạo tài khoản.", "You need an invite link to create an account.")}{" "}
              {beta.surveyUrl && (
                <a href={beta.surveyUrl} target="_blank" rel="noopener noreferrer" className="focus-ring rounded font-semibold underline">
                  {tr("Điền khảo sát đăng ký", "Fill in the sign-up survey")}
                </a>
              )}
            </p>
          )}

          {showForm && (
          <form onSubmit={submit} className="card mt-6 space-y-4 p-6" noValidate>
            {shownError && (
              <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {shownError}
              </p>
            )}
            {!isLogin && (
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
            )}
            {!isLogin && (
              <Field id="name" label={tr("Tên hiển thị", "Display name")} type="text" value={displayName} onChange={setDisplayName} icon={<User className="h-4 w-4" />} autoComplete="name" />
            )}
            <Field id="email" label="Email" type="email" value={email} onChange={setEmail} readOnly={invited} icon={<Mail className="h-4 w-4" />} autoComplete="email" />
            <Field
              id="password"
              label={tr("Mật khẩu", "Password")}
              type="password"
              value={password}
              onChange={setPassword}
              icon={<Lock className="h-4 w-4" />}
              autoComplete={isLogin ? "current-password" : "new-password"}
              hint={isLogin ? undefined : tr("Ít nhất 8 ký tự, tránh mật khẩu phổ biến như 12345678. Mật khẩu được lưu dạng băm, không lưu bản gốc.", "At least 8 characters, not a common one like 12345678. Only a hash is stored, never the password itself.")}
            />
            {!isLogin && (
              <>
                <Field
                  id="confirm"
                  label={tr("Nhập lại mật khẩu", "Confirm password")}
                  type="password"
                  value={confirm}
                  onChange={setConfirm}
                  icon={<Lock className="h-4 w-4" />}
                  autoComplete="new-password"
                />
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-slate-50 p-3 text-sm text-ink-700">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600"
                  />
                  <span>
                    {tr("Tôi từ 18 tuổi trở lên và đồng ý để PersoAI gửi các đoạn cần thiết tới dịch vụ LLM bên ngoài (gói không dùng dữ liệu để huấn luyện).", "I am 18 or older and agree that PersoAI may send the necessary passages to an external LLM service (on a plan that does not train on the data).")}
                  </span>
                </label>
              </>
            )}
            {isLogin && (
              <p className="-mt-1 text-right text-sm">
                <Link href="/quen-mat-khau" className="focus-ring rounded font-semibold text-indigo-600 hover:underline">
                  {tr("Quên mật khẩu?", "Forgot your password?")}
                </Link>
              </p>
            )}
            <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
              {busy ? tr("Đang xử lý…", "Working…") : isLogin ? tr("Đăng nhập", "Log in") : tr("Tạo tài khoản", "Create account")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
            <GoogleButton />
            {isLogin && (
              <p className="flex items-center justify-center gap-1.5 text-xs text-ink-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                {tr("Phiên đăng nhập tự hết hạn sau 8 giờ không hoạt động.", "You are logged out after 8 hours of inactivity.")}
              </p>
            )}
          </form>
          )}

          <p className="mt-5 text-center text-sm text-ink-500">
            {isLogin ? tr("Chưa có tài khoản? ", "No account yet? ") : tr("Đã có tài khoản? ", "Already have an account? ")}
            <Link href={isLogin ? "/dang-ky" : "/dang-nhap"} className="focus-ring rounded font-semibold text-indigo-600 hover:underline">
              {isLogin ? tr("Đăng ký", "Sign up") : tr("Đăng nhập", "Log in")}
            </Link>
          </p>
          {isLogin && closed && beta.surveyUrl && (
            <aside className="card mt-4 p-4 text-sm text-ink-700 shadow-lg lg:fixed lg:bottom-6 lg:right-6 lg:mt-0 lg:w-72">
              <strong className="block text-ink-900">{tr("Chưa đăng ký dùng thử?", "Not in the trial yet?")}</strong>
              <p className="mt-1">{tr("Điền khảo sát ngắn, bạn sẽ nhận link mời qua email.", "Fill in a short survey and you will get an invite link by email.")}</p>
              <a href={beta.surveyUrl} target="_blank" rel="noopener noreferrer" className="focus-ring mt-2 inline-block rounded font-semibold text-indigo-600 hover:underline">
                {tr("Điền khảo sát đăng ký →", "Fill in the survey →")}
              </a>
            </aside>
          )}
        </div>
      </section>
    </div>
  );
}
