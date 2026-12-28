"use client";

// The student's courses and which one the screens are showing. The choice is remembered in the browser (per-viewer convenience only):
// the course is always validated by the backend against the logged-in user, so a stale id from another account just falls back to the first course.
// Every change goes through storeCourse(), which tells the other components on the page (header select, Courses, Roadmap, Plan) to follow.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { useLang } from "./i18n";
import { serverText } from "./serverText";

export type CourseInfo = { id: string; code: string; name: string; label: string; builtIn: boolean; goals: number; documents: number };

export const DEFAULT_COURSE = "csdl";
const KEY = "persoai.course";
const CHANGED = "persoai:course-changed";

export function readStoredCourse(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function storeCourse(id: string) {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    /* storage blocked: the choice just is not remembered */
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: id }));
}

/** Calls fn whenever the chosen course changes anywhere on the page (also when a course was just added). */
export function onCourseChange(fn: (id: string | null) => void) {
  const h = () => fn(readStoredCourse());
  window.addEventListener(CHANGED, h);
  return () => window.removeEventListener(CHANGED, h);
}

/** Picks the stored course if the user still has it, otherwise the first course that has a goal, otherwise the first course. */
export function pickCourse(courses: CourseInfo[], stored: string | null): string {
  return courses.find((c) => c.id === stored)?.id ?? courses.find((c) => c.goals > 0)?.id ?? courses[0]?.id ?? DEFAULT_COURSE;
}

/** courses: undefined while loading, null if the API did not answer. */
export function useCourseChoice() {
  const [courses, setCourses] = useState<CourseInfo[] | null | undefined>(undefined);
  const [courseId, setCourseIdState] = useState<string>(DEFAULT_COURSE);

  const alive = useRef(true);
  const reload = useCallback(
    () =>
      api<CourseInfo[]>("/courses").then((c) => {
        if (!alive.current) return;
        setCourses((old) => c ?? old ?? null); // a failed refresh keeps the list already shown
        if (c) setCourseIdState(pickCourse(c, readStoredCourse()));
      }),
    [],
  );

  useEffect(() => {
    alive.current = true;
    void reload();
    const off = onCourseChange(() => void reload()); // a course was picked or added elsewhere: reload the list and follow it
    return () => {
      alive.current = false;
      off();
    };
  }, [reload]);

  const setCourseId = useCallback((id: string) => {
    storeCourse(id);
    setCourseIdState(id);
  }, []);

  const { lang } = useLang();
  const shown = useMemo(() => courses && courses.map((c) => ({ ...c, name: serverText(c.name, lang), label: serverText(c.label, lang) })), [courses, lang]);

  return { courses: shown, courseId, setCourseId, reload };
}
