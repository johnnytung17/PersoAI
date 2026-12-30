"use client";

import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "persoai-theme";
const CHANGE = "persoai-theme-change";

/** Inline in <head>: puts the saved theme on <html> before anything is drawn. Light unless dark was chosen. */
export const themeScript = `try{if(localStorage.getItem("${KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

const read = (): Theme => (document.documentElement.classList.contains("dark") ? "dark" : "light");

function apply(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(onChange: () => void) {
  // Another tab changed the theme: follow it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) apply(e.newValue === "dark" ? "dark" : "light");
  };
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function setTheme(theme: Theme) {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage blocked: the theme still applies until the page is closed.
  }
  apply(theme);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, read, (): Theme => "light");
  return { theme, setTheme };
}
