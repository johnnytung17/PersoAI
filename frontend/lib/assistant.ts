// Small event channel between Study Corner (slide viewer) and Study Assistant (floating chat).
export type Viewing = { file: string; page: number };

const VIEWING = "persoai:viewing";
const GOTO = "persoai:goto-page";
const OPEN = "persoai:open-assistant";

/** The phone menu and the page header open the assistant (on very wide screens it has its own floating button). */
export function openAssistant() {
  window.dispatchEvent(new CustomEvent(OPEN));
}

/** The slide viewer reports the page being viewed. */
export function reportViewing(viewing: Viewing | null) {
  window.dispatchEvent(new CustomEvent(VIEWING, { detail: viewing }));
}

/** The assistant asks the viewer to open the source page. */
export function gotoPage(page: number) {
  window.dispatchEvent(new CustomEvent(GOTO, { detail: page }));
}

function listen<T>(name: string, fn: (v: T) => void) {
  const h = (e: Event) => fn((e as CustomEvent<T>).detail);
  window.addEventListener(name, h);
  return () => window.removeEventListener(name, h);
}

/** The task open on the Today page, so a question asked in the floating chat is searched in that task's course (the backend resolves the course from the task id). */
let currentTask: { id: string; title: string } | null = null;
export const setCurrentTask = (t: { id: string; title: string } | null) => {
  currentTask = t;
};
export const getCurrentTask = () => currentTask;

export const onOpenAssistant = (fn: () => void) => listen<void>(OPEN, fn);
export const onViewing = (fn: (v: Viewing | null) => void) => listen(VIEWING, fn);
export const onGotoPage = (fn: (page: number) => void) => listen(GOTO, fn);
