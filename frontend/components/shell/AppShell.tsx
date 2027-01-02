"use client";

import { AnimatePresence, motion } from "framer-motion";
import { BookOpen, CalendarDays, Camera, ChevronDown, House, LogOut, Menu, Moon, PencilLine, Sparkles, Sun, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChatWidget } from "@/components/chat/ChatWidget";
import { AvatarDialog } from "@/components/profile/AvatarDialog";
import { Avatar } from "@/components/ui/Avatar";
import { OfflineState } from "@/components/ui/OfflineState";
import { openAssistant } from "@/lib/assistant";
import { useCourseChoice } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { useLang, type Pair } from "@/lib/i18n";
import { accountItems, navItems, pageTitles, type NavItem } from "@/lib/mock";
import { useTheme } from "@/lib/theme";
import { Footer } from "./Footer";
import { LangToggle } from "./LangToggle";
import { NotificationBell } from "./NotificationBell";

// A mentor only reads the students who accepted (advisor request #1): one page plus privacy.
const mentorNav: NavItem[] = [{ href: "/mentor", label: ["Học viên của tôi", "My students"], short: ["Học viên", "Students"] }];
const mentorAccount: NavItem[] = [{ href: "/quyen-rieng-tu", label: ["Quyền riêng tư", "Privacy"], short: ["Riêng tư", "Privacy"] }];
const MENTOR_ROUTES = ["/mentor", "/quyen-rieng-tu"];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

import { LogoMark } from "./LogoMark";

function Logo() {
  const { tr } = useLang();
  return (
    <Link href="/" className="focus-ring shrink-0 rounded" aria-label={tr("PersoAI — về trang Hôm nay", "PersoAI — go to Today")}>
      <span className="flex items-center gap-2 text-[22px] font-bold tracking-tight text-indigo-600">
        <LogoMark className="h-8 w-8" />
        <span>perso<span className="text-ink-900">AI</span></span>
      </span>
    </Link>
  );
}

/** Light / dark, picked inside the account menu. The choice belongs to this browser, not to the account. */
function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  const { tr } = useLang();
  const options = [
    { value: "light", icon: Sun, label: tr("Sáng", "Light") },
    { value: "dark", icon: Moon, label: tr("Tối", "Dark") },
  ] as const;
  return (
    <div role="group" aria-label={tr("Giao diện", "Theme")} className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
      <span className="text-sm text-ink-700" aria-hidden>
        {tr("Giao diện", "Theme")}
      </span>
      <div className="flex gap-0.5 rounded-lg border border-line-strong p-0.5">
        {options.map(({ value, icon: Icon, label }) => (
          <button
            key={value}
            type="button"
            role="menuitemradio"
            aria-checked={theme === value}
            onClick={() => setTheme(value)}
            className={`focus-ring flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${theme === value ? "bg-indigo-50 text-indigo-700" : "text-ink-500 hover:text-ink-900"}`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Avatar menu: theme, change avatar, profile, redo survey, privacy, log out.
function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const { user, logout, role } = useDemo();
  const items = role === "mentor" ? mentorAccount : accountItems;
  const { tr } = useLang();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="focus-ring flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 hover:bg-slate-50"
      >
        <Avatar key={user.email} value={user.avatar} initials={user.initials} className="h-8 w-8 text-sm" />
        <span className="sr-only">{tr("Tài khoản", "Account")} {user.name}</span>
        <ChevronDown className="h-4 w-4 text-ink-500" aria-hidden />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-9rem)] w-60 overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-lift lg:max-h-[calc(100dvh-5rem)]">
          <div className="border-b border-line px-4 py-3">
            <p className="text-sm font-semibold text-ink-900">
              {user.name}
              {user.className && ` · ${user.className}`}
            </p>
            {/* Role only: an account may belong to a working person or a lecturer, so never assume "Sinh viên". */}
            <p className="text-xs text-ink-500">{role === "mentor" ? "Mentor" : tr("Học viên", "Student")}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              // Focus the trigger first: the menu item disappears, and the dialog gives focus back to the last focused element.
              triggerRef.current?.focus();
              setOpen(false);
              setAvatarOpen(true);
            }}
            className="focus-ring flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-ink-700 hover:bg-indigo-50 hover:text-indigo-700"
          >
            <Camera className="h-4 w-4" aria-hidden />
            {tr("Đổi ảnh đại diện", "Change avatar")}
          </button>
          {items.map((item) => (
            <Link key={item.href} role="menuitem" href={item.href} className="focus-ring block px-4 py-2.5 text-sm text-ink-700 hover:bg-indigo-50 hover:text-indigo-700">
              {tr(...item.label)}
            </Link>
          ))}
          <ThemeChoice />
          <Link role="menuitem" href="/dang-nhap" onClick={logout} className="focus-ring flex items-center gap-2 border-t border-line px-4 py-2.5 text-sm text-ink-700 hover:bg-rose-50 hover:text-rose-700">
            <LogOut className="h-4 w-4" aria-hidden />
            {tr("Đăng xuất", "Log out")}
          </Link>
        </div>
      )}
      <AvatarDialog open={avatarOpen} onClose={() => setAvatarOpen(false)} />
    </div>
  );
}

/** The course select on its own row: the header has no room for it. No empty row when there is nothing to show. */
function CourseRow() {
  const { courses } = useCourseChoice();
  if (!courses || courses.length === 1) return null;
  return (
    <div className="hidden border-t border-line bg-white lg:block">
      <div className="mx-auto max-w-page px-4 py-2 sm:px-6 lg:px-8">
        <CourseAndStatus id="course-select" />
      </div>
    </div>
  );
}

function CourseAndStatus({ id }: { id: string }) {
  // The student's own courses; picking one is remembered and the Roadmap / Plan / Courses pages follow it.
  // Nothing to choose between with 0 or 1 course: no select (0 courses shows a link to add one; loading shows nothing).
  const { courses, courseId, setCourseId } = useCourseChoice();
  const { tr } = useLang();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {courses && courses.length === 0 && (
        <Link href="/mon-hoc" className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line-strong px-3 py-1.5 text-sm font-semibold text-indigo-600 hover:border-indigo-600">
          <BookOpen className="h-4 w-4" aria-hidden />
          {tr("Chưa có môn · Thêm môn học", "No course yet · Add one")}
        </Link>
      )}
      {courses && courses.length >= 2 && (
      <>
      <label htmlFor={id} className="sr-only">
        {tr("Chọn môn học", "Choose a course")}
      </label>
      <div className="relative">
        <BookOpen className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-indigo-600" aria-hidden />
        <select
          id={id}
          value={courseId}
          onChange={(e) => setCourseId(e.target.value)}
          className="focus-ring max-w-[260px] cursor-pointer appearance-none truncate rounded-lg border border-line-strong bg-white py-1.5 pl-8 pr-8 text-sm font-semibold text-ink-900 hover:border-ink-500"
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden />
      </div>
      </>
      )}
    </div>
  );
}

function Header({ pathname }: { pathname: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { logout, role } = useDemo();
  const isMentor = role === "mentor";
  const nav = isMentor ? mentorNav : navItems;
  const account = isMentor ? mentorAccount : accountItems;
  const { tr } = useLang();

  useEffect(() => setMobileOpen(false), [pathname]);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-white">
      <div className="mx-auto flex h-16 max-w-page items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:gap-3 lg:px-8 xl:gap-6">
        {/* Students have the bottom menu on narrow screens (BottomNav); a mentor has two pages and keeps this one. */}
        {isMentor && (
        <button
          type="button"
          className="focus-ring -ml-1 rounded-lg p-2 text-ink-700 hover:bg-slate-50 lg:hidden"
          aria-label={mobileOpen ? tr("Đóng menu", "Close menu") : tr("Mở menu", "Open menu")}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
        >
          {mobileOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
        </button>
        )}
        <Logo />
        <nav aria-label={tr("Điều hướng chính", "Main navigation")} className="scrollbar-none hidden h-full min-w-0 overflow-x-auto overflow-y-hidden lg:block">
          <ul className="flex h-full items-stretch gap-1">
            {nav.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href} className="relative flex">
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`focus-ring flex items-center whitespace-nowrap px-2 xl:px-3 text-sm font-semibold transition-colors ${
                      active ? "text-indigo-600" : "text-ink-700 hover:text-indigo-600"
                    }`}
                  >
                    {tr(...item.label)}
                  </Link>
                  {active && (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-2 xl:inset-x-3 bottom-0 h-[3px] rounded-t bg-indigo-600"
                      transition={{ type: "spring", stiffness: 500, damping: 40 }}
                      aria-hidden
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4 lg:gap-2 xl:gap-4">
          {/* From 2xl on the page has an empty margin for the assistant's floating button; below that it would cover the content. */}
          {!isMentor && (
            <button type="button" onClick={openAssistant} aria-label={tr("Mở Trợ lý học tập", "Open the study assistant")} className="focus-ring hidden h-9 min-w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-indigo-600 text-sm font-semibold text-white hover:bg-indigo-700 lg:inline-flex xl:px-3.5 2xl:hidden">
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
              <span className="hidden xl:inline">{tr("Hỏi AI", "Ask AI")}</span>
            </button>
          )}
          {!isMentor && <NotificationBell />}
          <div className={isMentor ? "contents" : "hidden lg:block"}>
            <LangToggle />
          </div>
          <AccountMenu />
        </div>
      </div>

      {!isMentor && <CourseRow />}

      <AnimatePresence>
        {mobileOpen && (
          <motion.nav
            aria-label={tr("Điều hướng chính", "Main navigation")}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-t border-line bg-white lg:hidden"
          >
            <div className="space-y-4 px-4 py-4 sm:px-6">
              <ul className="space-y-1">
                {[...nav, ...account].map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`focus-ring block rounded-lg px-3 py-2.5 text-[15px] font-semibold ${
                          active ? "bg-indigo-50 text-indigo-700" : "text-ink-700 hover:bg-slate-50"
                        }`}
                      >
                        {tr(...item.label)}
                      </Link>
                    </li>
                  );
                })}
                <li>
                  <Link href="/dang-nhap" onClick={logout} className="focus-ring flex items-center gap-2 rounded-lg px-3 py-2.5 text-[15px] font-semibold text-ink-700 hover:bg-rose-50 hover:text-rose-700">
                    <LogOut className="h-4 w-4" aria-hidden />
                    {tr("Đăng xuất", "Log out")}
                  </Link>
                </li>
              </ul>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}

const BOTTOM: { href: string; icon: LucideIcon }[] = [
  { href: "/", icon: House },
  { href: "/ke-hoach", icon: CalendarDays },
  { href: "/luyen-tap", icon: PencilLine },
];

/** Narrow screens: the pages used every day plus the assistant, within reach of the thumb; "Thêm" opens the rest. */
function BottomNav({ pathname }: { pathname: string }) {
  const { tr } = useLang();
  const { logout } = useDemo();
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  useEffect(() => setMore(false), [pathname]);
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMore(false);
      moreRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [more]);

  const main = BOTTOM.map((b) => ({ ...b, item: navItems.find((n) => n.href === b.href)! }));
  const rest = [...navItems.filter((n) => !BOTTOM.some((b) => b.href === n.href)), ...accountItems];
  const restActive = rest.some((i) => isActive(pathname, i.href));
  const cell = (on: boolean) => `focus-ring flex h-16 w-full flex-col items-center justify-center gap-1 text-xs font-semibold ${on ? "text-indigo-600" : "text-ink-500 hover:text-ink-900"}`;
  const page = ({ href, icon: Icon, item }: (typeof main)[number]) => (
    <li key={href}>
      <Link href={href} aria-current={isActive(pathname, href) ? "page" : undefined} className={cell(isActive(pathname, href) && !more)}>
        <Icon className="h-[22px] w-[22px]" aria-hidden />
        {tr(...item.short)}
      </Link>
    </li>
  );

  return (
    <div className="lg:hidden">
      {more && (
        <>
          <div className="fixed inset-0 z-30 bg-ink-900/30" aria-hidden onClick={() => setMore(false)} />
          <div id="more-menu" className="fixed inset-x-0 bottom-0 z-30 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white px-4 pb-20 pt-4 shadow-lift sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
              <LangToggle full />
              <CourseAndStatus id="course-select-more" />
            </div>
            <ul>
              {rest.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link href={item.href} aria-current={active ? "page" : undefined} className={`focus-ring block rounded-lg px-3 py-2.5 text-[15px] font-semibold ${active ? "bg-indigo-50 text-indigo-700" : "text-ink-700 hover:bg-slate-50"}`}>
                      {tr(...item.label)}
                    </Link>
                  </li>
                );
              })}
              <li className="mt-1 border-t border-line pt-1">
                <Link href="/dang-nhap" onClick={logout} className="focus-ring flex items-center gap-2 rounded-lg px-3 py-2.5 text-[15px] font-semibold text-ink-700 hover:bg-rose-50 hover:text-rose-700">
                  <LogOut className="h-4 w-4" aria-hidden />
                  {tr("Đăng xuất", "Log out")}
                </Link>
              </li>
            </ul>
          </div>
        </>
      )}
      <nav aria-label={tr("Điều hướng chính", "Main navigation")} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {main.slice(0, 2).map(page)}
          <li>
            <button
              type="button"
              className={cell(false)}
              onClick={() => {
                setMore(false);
                openAssistant();
              }}
            >
              <Sparkles className="h-[22px] w-[22px]" aria-hidden />
              {tr("Hỏi AI", "Ask AI")}
            </button>
          </li>
          {main.slice(2).map(page)}
          <li>
            <button ref={moreRef} type="button" className={cell(more || restActive)} aria-expanded={more} aria-controls="more-menu" onClick={() => setMore((v) => !v)}>
              {more ? <X className="h-[22px] w-[22px]" aria-hidden /> : <Menu className="h-[22px] w-[22px]" aria-hidden />}
              {tr("Thêm", "More")}
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}

const AUTH_ROUTES = ["/dang-nhap", "/dang-ky", "/quen-mat-khau"];
const AUTH_TITLES: Record<string, Pair> = { "/dang-nhap": ["Đăng nhập", "Log in"], "/dang-ky": ["Đăng ký", "Sign up"], "/quen-mat-khau": ["Quên mật khẩu", "Forgot password"], "/dang-ky/google": ["Hoàn tất tài khoản", "Finish your account"], "/dang-nhap/lien-ket": ["Liên kết Google", "Link Google"] };

const NOT_FOUND: Pair = ["Không tìm thấy trang", "Page not found"];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { session, role, setupFailed, reloadSetup, checkSession } = useDemo();
  const isAuthRoute = AUTH_ROUTES.some((r) => pathname.startsWith(r));
  const mentorAway = role === "mentor" && !MENTOR_ROUTES.some((r) => pathname.startsWith(r));
  const { lang, tr } = useLang();

  // Page titles come from server metadata in Vietnamese, so the tab title is set here for both languages.
  useEffect(() => {
    const title = pathname === "/mentor" ? mentorNav[0].label : (pageTitles[pathname] ?? AUTH_TITLES[pathname] ?? (pathname.startsWith("/mentor/") ? null : NOT_FOUND));
    if (!title) return;
    const text = `${tr(...title)} · PersoAI`;
    const apply = () => {
      if (document.title !== text) document.title = text;
    };
    apply();
    // Next writes the metadata title after this effect on load and navigation, so put ours back when the head changes.
    const watcher = new MutationObserver(apply);
    watcher.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => watcher.disconnect();
  }, [pathname, lang, tr]);

  // AUTH-02: every page except login/registration needs a valid session, otherwise redirect to the login page.
  useEffect(() => {
    if (!isAuthRoute && session === "out") router.replace("/dang-nhap");
    else if (!isAuthRoute && session === "in" && mentorAway) router.replace("/mentor");
  }, [isAuthRoute, session, mentorAway, router]);

  // These pages carry their own language picker above the form.
  if (isAuthRoute) return <>{children}</>;
  if (session === "offline")
    return (
      <main className="mx-auto max-w-page px-4 py-16 sm:px-6 lg:px-8">
        <OfflineState onRetry={checkSession} />
      </main>
    );
  if (session !== "in" || mentorAway) {
    return (
      <div className="grid min-h-screen place-items-center bg-white" role="status" aria-live="polite">
        <p className="text-sm text-ink-500">{session === "loading" ? tr("Đang kiểm tra phiên đăng nhập…", "Checking your session…") : mentorAway ? tr("Đang chuyển tới danh sách học viên…", "Opening your students…") : tr("Đang chuyển về trang đăng nhập…", "Returning to the login page…")}</p>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <a
        href="#main"
        className="sr-only z-[70] rounded-lg bg-white px-4 py-2 font-semibold text-indigo-700 shadow-lift focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {tr("Bỏ qua tới nội dung chính", "Skip to main content")}
      </a>
      <Header pathname={pathname} />
      <motion.main
        id="main"
        key={pathname}
        tabIndex={-1}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
        className="mx-auto w-full max-w-page flex-1 px-4 pb-12 pt-6 outline-none sm:px-6 lg:px-8"
      >
        {setupFailed && role !== "mentor" ? <OfflineState onRetry={reloadSetup} /> : children}
      </motion.main>
      <Footer mentor={role === "mentor"} />
      {role !== "mentor" && <BottomNav pathname={pathname} />}
      {role !== "mentor" && <ChatWidget pathname={pathname} />}
    </div>
  );
}
