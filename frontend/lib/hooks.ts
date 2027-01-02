"use client";

import { useCallback, useEffect, useRef } from "react";

/** Runs one call at a time: a second click in the same instant, before the button is redrawn as disabled, is dropped. */
export function useOnce() {
  const running = useRef(false);
  return useCallback(async (fn: () => unknown) => {
    if (running.current) return;
    running.current = true;
    try {
      await fn();
    } finally {
      running.current = false;
    }
  }, []);
}

/** For a row of buttons that scrolls sideways: brings the pressed one into sight when `chosen` changes, without moving the page. */
export function useChosenInSight(chosen: unknown) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!el || !on) return;
    const [box, item] = [el.getBoundingClientRect(), on.getBoundingClientRect()];
    if (item.left < box.left || item.right > box.right) el.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
  }, [chosen]);
  return row;
}
