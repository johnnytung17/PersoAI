"use client";

// Real login session (httpOnly cookie issued by NestJS) + setup state of the new user.
// "tung" = the in-progress account (full data in PostgreSQL); every other account (Lan, a newly registered user) follows the new-user flow (persona SRS 4.1).
// Progress of the 4 "Get started" steps is still stored in localStorage, separately per user id.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, authApi, UNAUTHORIZED_EVENT, type AuthUser, type Role } from "./api";
import { currentLang, hasStoredLang, translate, useLang, type Lang, type Pair, personName } from "./i18n";

export type AccountId = "tung" | "lan";
export type SetupStep = "survey" | "course" | "roadmap" | "plan";
export type Setup = Record<SetupStep, boolean>;

export const setupSteps: { key: SetupStep; label: Pair; hint: Pair; href: string }[] = [
  { key: "survey", label: ["Khảo sát hồ sơ học tập", "Study profile survey"], hint: ["Kể về thói quen, giờ bận, điểm mạnh/yếu; xác nhận 12 trường", "Describe your habits, busy hours and strengths/weaknesses; confirm 12 fields"], href: "/khao-sat" },
  { key: "course", label: ["Thêm môn học và tài liệu", "Add a course and materials"], hint: ["Mục tiêu, hạn chót và ít nhất một tài liệu đã lập chỉ mục", "A goal, a deadline and at least one indexed document"], href: "/mon-hoc" },
  { key: "roadmap", label: ["Chọn hướng học và xác nhận lộ trình", "Pick a direction and confirm the roadmap"], hint: ["Chọn 1 trong 2–3 hướng, lộ trình qua kiểm tra R1–R6", "Choose 1 of 2–3 directions; the roadmap passes checks R1–R6"], href: "/lo-trinh" },
  { key: "plan", label: ["Xác nhận kế hoạch tuần", "Confirm the weekly plan"], hint: ["Nhiệm vụ theo ngày cho tuần kế tiếp, được kiểm tra tự động trước khi xác nhận", "Daily tasks for next week, checked automatically before you confirm"], href: "/ke-hoach" },
];

/** Sample accounts in seed.sql (password demo1234), used for the prefill buttons on the login page. */
export const demoAccounts: Record<AccountId, { label: string; email: string }> = {
  tung: { label: "Đang học · Tùng", email: "tung@persoai.demo" },
  lan: { label: "Người mới · Lan", email: "lan@persoai.demo" },
};
export const DEMO_PASSWORD = "demo1234";

export type Profile = { name: string; className: string; initials: string; email: string; avatar: string | null; hasPassword: boolean };

const EMPTY: Setup = { survey: false, course: false, roadmap: false, plan: false };
const setupKey = (id: string) => `persoai.setup.${id}`;

/** loading: asking /auth/me · in: valid session · out: not logged in or expired (AUTH-02) · offline: the server did not answer, so unknown. */
export type SessionState = "loading" | "in" | "out" | "offline";

const GUEST: Profile = { name: "", className: "", initials: "?", email: "", avatar: null, hasPassword: true };

type Ctx = {
  session: SessionState;
  /** Kept for compatibility with older screens: wait until the session is known before rendering content. */
  ready: boolean;
  account: AccountId;
  /** student (default) or mentor; a mentor only sees /mentor and the account pages. */
  role: Role;
  setup: Setup;
  /** GET /setup did not answer: the steps are unknown, so no screen may claim they are not done. */
  setupFailed: boolean;
  reloadSetup: () => Promise<void>;
  /** Asks the server again who is signed in (after `offline`). */
  checkSession: () => Promise<void>;
  user: Profile;
  /** The user has finished setup but has not studied any session yet. */
  firstWeek: boolean;
  setupDone: boolean;
  nextStep: (typeof setupSteps)[number] | null;
  /** Receives the user from the backend after a successful login/registration; returns the setup state to choose the destination page. */
  /** fromForm: the user just logged in or registered, as opposed to a session restored on page load. */
  signedIn: (u: AuthUser, fromForm?: boolean) => { setup: Setup };
  logout: () => Promise<void>;
  /** Saves the avatar (null = first letter of the name); returns the error message, or null when saved. */
  changeAvatar: (avatar: string | null) => Promise<string | null>;
  /** Switches the display language and, when signed in, stores it on the account. */
  changeLang: (lang: Lang) => void;
  complete: (step: SetupStep) => void;
};

const DemoCtx = createContext<Ctx | null>(null);

// Only until the server answers: the real state comes from GET /api/setup (computed from the database) as soon as the user is known.
function readSetup(id: string): Setup {
  try {
    const raw = window.localStorage.getItem(setupKey(id));
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Setup>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function writeSetup(id: string, s: Setup) {
  try {
    window.localStorage.setItem(setupKey(id), JSON.stringify(s));
  } catch {
    /* browser blocks storage: still runs with in-memory state */
  }
}

function toProfile(u: AuthUser, lang: Lang): Profile {
  const name = personName(u.displayName, lang);
  return { name, className: u.className ?? "", initials: (name.trim()[0] ?? "?").toUpperCase(), email: u.email, avatar: u.avatar ?? null, hasPassword: u.hasPassword !== false };
}

export function DemoProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionState>("loading");
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [setup, setSetup] = useState<Setup>(EMPTY);
  // Screens wait for the server's answer so a step never flashes as done/undone from stale browser data.
  const [setupLoaded, setSetupLoaded] = useState(false);
  const [setupFailed, setSetupFailed] = useState(false);
  const { lang, setLang } = useLang();
  const signedInRef = useRef(false);

  const reloadSetup = useCallback(async () => {
    const server = await api<Setup>("/setup");
    if (server) setSetup(server);
    setSetupFailed(!server);
    setSetupLoaded(true);
  }, []);

  const signedIn = useCallback((u: AuthUser, fromForm = false) => {
    const s: Setup = { ...readSetup(u.id), survey: u.hasProfile };
    setAuthUser(u);
    setSetup(s);
    setSetupLoaded(false);
    setSession("in");
    signedInRef.current = true;
    // At the login form, the language the page was showing wins and is saved to the account. A new browser (nothing
    // chosen yet) and a restored session follow the account.
    if (fromForm && hasStoredLang() && currentLang() !== u.lang) void authApi.setLang(currentLang()).then((r) => r.user && window.location.reload());
    else if (u.lang) setLang(u.lang);
    void reloadSetup();
    return { setup: s };
  }, [reloadSetup, setLang]);

  const signedOut = useCallback(() => {
    setAuthUser(null);
    setSetup(EMPTY);
    setSetupFailed(false);
    setSetupLoaded(true);
    setSession("out");
    signedInRef.current = false;
  }, []);

  // Restore the session when the page is opened/reloaded: if the cookie is still valid go straight in, otherwise go to /dang-nhap.
  // No answer from the server says nothing about the cookie, so the user is not sent to login for that.
  const checkSession = useCallback(async () => {
    const r = await authApi.me();
    if (r.user) signedIn(r.user);
    else if (r.offline) setSession("offline");
    else signedOut();
  }, [signedIn, signedOut]);
  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  // Any API returning 401 (session expired after 8 hours of inactivity, NFR-08) sends the user to login.
  useEffect(() => {
    window.addEventListener(UNAUTHORIZED_EVENT, signedOut);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, signedOut);
  }, [signedOut]);

  const logout = useCallback(async () => {
    // Clear the state first so the UI goes to /dang-nhap right away, then ask the backend to clear the cookie.
    signedOut();
    await authApi.logout();
  }, [signedOut]);

  const changeAvatar = useCallback(async (avatar: string | null) => {
    const r = await authApi.setAvatar(avatar);
    const saved = r.user;
    if (!saved) return r.error ?? translate("Không lưu được ảnh đại diện.", "Could not save the avatar.");
    // Only the avatar changes; ignore the answer if another account signed in meanwhile.
    setAuthUser((u) => (u?.id === saved.id ? { ...u, avatar: saved.avatar } : u));
    return null;
  }, []);

  const changeLang = useCallback(
    (lang: Lang) => {
      if (lang === currentLang()) return;
      setLang(lang);
      // The server translates what it sends into the account language, so the screens are loaded again once it is saved.
      if (signedInRef.current) void authApi.setLang(lang).then((r) => r.user && window.location.reload());
    },
    [setLang],
  );

  const complete = useCallback(
    (step: SetupStep) => {
      if (!authUser) return;
      setSetup((s) => {
        if (s[step]) return s;
        const next: Setup = { ...s, [step]: true };
        writeSetup(authUser.id, next);
        return next;
      });
    },
    [authUser],
  );

  const value = useMemo<Ctx>(() => {
    const nextStep = setupSteps.find((s) => !setup[s.key]) ?? null;
    const account: AccountId = authUser?.id === "u-tung" ? "tung" : "lan";
    return {
      session,
      ready: session !== "loading" && session !== "offline" && (session === "out" || setupLoaded),
      account,
      role: authUser?.role ?? "student",
      setup,
      setupFailed,
      reloadSetup,
      checkSession,
      user: authUser ? toProfile(authUser, lang) : GUEST,
      setupDone: nextStep === null,
      firstWeek: account === "lan" && nextStep === null,
      nextStep,
      signedIn,
      logout,
      changeAvatar,
      changeLang,
      complete,
    };
  }, [session, authUser, setup, setupLoaded, setupFailed, reloadSetup, checkSession, signedIn, logout, changeAvatar, changeLang, complete, lang]);

  return <DemoCtx.Provider value={value}>{children}</DemoCtx.Provider>;
}

export function useDemo() {
  const c = useContext(DemoCtx);
  if (!c) throw new Error("useDemo must be used inside DemoProvider");
  return c;
}
