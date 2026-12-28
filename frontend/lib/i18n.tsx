"use client";

// Two display languages: "vi" (Vietnamese, subject terms kept in English) and "en" (all English).
// Both texts sit side by side at the call site — tr("Hôm nay", "Today") — so a translation cannot be missing.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type Lang = "vi" | "en";
export type Tr = <T>(vi: T, en: T) => T;
/** A text kept in a constant outside a component: [Vietnamese, English], shown with tr(...pair). */
export type Pair = readonly [vi: string, en: string];

const KEY = "persoai.lang";
let current: Lang = "vi";

/** For code that runs outside React (API helpers, formatters) and at event time; components use useLang so they re-render. */
export const translate: Tr = (vi, en) => (current === "en" ? en : vi);
export const currentLang = () => current;
/** Whether this browser already holds a language choice (what the login page is showing was then chosen, not a default). */
export function hasStoredLang() {
  try {
    return window.localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}
export const localeOf = (lang: Lang) => (lang === "en" ? "en-GB" : "vi-VN");

type Ctx = { lang: Lang; tr: Tr; setLang: (lang: Lang) => void };
const LangCtx = createContext<Ctx>({ lang: "vi", tr: (vi) => vi, setLang: () => {} });

export function LangProvider({ children }: { children: React.ReactNode }) {
  // The server renders Vietnamese; the stored choice is applied after mounting.
  const [lang, setState] = useState<Lang>("vi");

  const setLang = useCallback((next: Lang) => {
    current = next;
    setState(next);
    document.documentElement.lang = next;
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      /* browser blocks storage: the choice lasts until the page is reloaded */
    }
  }, []);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(KEY) === "en") setLang("en");
    } catch {
      /* keep Vietnamese */
    }
  }, [setLang]);

  const value = useMemo<Ctx>(() => ({ lang, setLang, tr: (vi, en) => (lang === "en" ? en : vi) }), [lang, setLang]);
  return <LangCtx.Provider value={value}>{children}</LangCtx.Provider>;
}

export const useLang = () => useContext(LangCtx);

const DAY_NAMES: Record<string, string> = {
  "Thứ Hai": "Monday", "Thứ Ba": "Tuesday", "Thứ Tư": "Wednesday", "Thứ Năm": "Thursday", "Thứ Sáu": "Friday", "Thứ Bảy": "Saturday", "Chủ Nhật": "Sunday", "Chủ nhật": "Sunday",
  T2: "Mon", T3: "Tue", T4: "Wed", T5: "Thu", T6: "Fri", T7: "Sat", CN: "Sun",
};
/** Day names inside a label the server wrote in Vietnamese ("T4", "Thứ Năm, 05/11"), translated for display only. */
export const dayText = (label: string, lang: Lang) => (lang === "en" ? label.replace(/Thứ (Hai|Ba|Tư|Năm|Sáu|Bảy)|Chủ [Nn]hật|\bT[2-7]\b|\bCN\b/g, (d) => DAY_NAMES[d] ?? d) : label);

/** A person's name as shown: without Vietnamese marks in English ("Nguyễn Tấn Tài" → "Nguyen Tan Tai"). Display only. */
export const personName = (name: string, lang: Lang) => (lang === "en" ? name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D") : name);
