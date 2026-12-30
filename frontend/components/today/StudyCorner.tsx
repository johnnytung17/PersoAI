"use client";

import { ChevronLeft, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, API_URL } from "@/lib/api";
import { onGotoPage, reportViewing } from "@/lib/assistant";
import { keyPoints, slideDeck } from "@/lib/mock";
import { FocusScreen } from "@/components/ui/FocusScreen";
import { LessonView, type Lesson } from "./LessonView";
import { TaskBrief, type Task } from "./TaskCard";
import { WrittenPanel } from "./WrittenPanel";
import { useLang } from "@/lib/i18n";

// Study Corner: read slides right on the page (no new tab). The only entry point to Q&A is the floating "Ask Assistant" button;
// the Assistant still knows the page being viewed via reportViewing.

type ViewerProps = {
  file: string;
  total: number;
  startPage: number;
  /** false: a slide drawn from sample content (16:10 card); true: a page image from the real PDF. */
  image?: boolean;
  slide: (page: number, full: boolean) => React.ReactNode;
  aside: React.ReactNode;
};

function SlideViewer({ file, total, startPage, image = false, slide, aside }: ViewerProps) {
  const { tr } = useLang();
  const [page, setPage] = useState(startPage);
  const [draft, setDraft] = useState(String(startPage));
  // Full screen uses the browser Fullscreen API on the viewer; Esc leaves it, ← → turn pages while it is on.
  const box = useRef<HTMLElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return; // typing a question or a page number
      if (e.key === "ArrowRight" || e.key === "PageDown") setPage((p) => Math.min(total, p + 1));
      if (e.key === "ArrowLeft" || e.key === "PageUp") setPage((p) => Math.max(1, p - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, total]);
  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen?.().catch(() => undefined);
  }

  useEffect(() => {
    setDraft(String(page));
    reportViewing({ file, page });
  }, [page, file]);
  useEffect(() => () => reportViewing(null), []);
  useEffect(() => onGotoPage((p) => setPage(Math.min(Math.max(1, p), total))), [total]);

  function go(p: number) {
    setPage(Math.min(Math.max(1, p), total));
  }

  return (
    <div className="space-y-5">
      <section ref={box} aria-label={tr(`Tài liệu ${file}`, `Document ${file}`)} className={`min-w-0 overflow-hidden rounded-lg border border-line ${full ? "flex h-screen flex-col rounded-none border-0 bg-white" : ""}`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-white px-4 py-3">
          <span className="min-w-0 basis-full break-all text-sm font-semibold text-indigo-600 sm:flex-1 sm:basis-auto">{file}</span>
          <div className="flex items-center gap-1.5 text-sm text-ink-500">
            <button type="button" className="focus-ring grid h-7 w-7 place-items-center rounded border border-line-strong hover:bg-slate-50 disabled:opacity-40" onClick={() => go(page - 1)} disabled={page <= 1} aria-label={tr("Trang trước", "Previous page")}>
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
            <label htmlFor="slide-page">{tr("Trang", "Page")}</label>
            <input
              id="slide-page"
              inputMode="numeric"
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
              onBlur={() => go(Number(draft) || page)}
              onKeyDown={(e) => e.key === "Enter" && go(Number(draft) || page)}
              className="focus-ring h-7 w-9 rounded border border-line-strong text-center text-ink-900"
            />
            <span>/ {total}</span>
            <button type="button" className="focus-ring grid h-7 w-7 place-items-center rounded border border-line-strong hover:bg-slate-50 disabled:opacity-40" onClick={() => go(page + 1)} disabled={page >= total} aria-label={tr("Trang sau", "Next page")}>
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              className="focus-ring ml-1 inline-flex h-7 items-center gap-1.5 rounded border border-line-strong px-2 text-[13px] font-semibold text-indigo-600 hover:bg-slate-50"
              onClick={toggleFull}
              aria-label={full ? tr("Thoát toàn màn hình", "Exit full screen") : tr("Xem toàn màn hình", "Full screen")}
              title={full ? tr("Thoát toàn màn hình (Esc)", "Exit full screen (Esc)") : tr("Xem toàn màn hình", "Full screen")}
            >
              {full ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
              <span className="hidden sm:inline">{full ? tr("Thu nhỏ", "Shrink") : tr("Toàn màn hình", "Full screen")}</span>
            </button>
          </div>
        </div>

        <div className={`bg-slate-200/70 p-3 sm:p-6 ${full ? "flex min-h-0 flex-1 items-center justify-center overflow-auto" : ""}`}>
          {/* Narrow screen: slide height follows the content so text isn't cut; from sm up keep the 16:10 ratio (image pages keep their own ratio). */}
          <article
            className={
              full
                ? image
                  ? "relative mx-auto w-fit max-w-full overflow-hidden rounded bg-white shadow-lift"
                  : "relative mx-auto aspect-[16/10] w-[min(1200px,100%,calc((100vh-140px)*1.6))] overflow-hidden rounded bg-white p-[5%] shadow-lift"
                : image
                  ? "relative mx-auto min-h-[160px] w-full max-w-[760px] overflow-hidden rounded bg-white shadow-lift"
                  : "relative mx-auto min-h-[200px] w-full max-w-[680px] overflow-hidden rounded bg-white p-4 pb-7 shadow-lift sm:aspect-[16/10] sm:min-h-0 sm:p-[5%]"
            }
            aria-label={tr(`Trang ${page}`, `Page ${page}`)}
          >
            {slide(page, full)}
            {!image && <span className="absolute bottom-[3%] right-[3%] text-[10px] text-ink-400">{page}</span>}
          </article>
        </div>
      </section>

      <aside>{aside}</aside>
    </div>
  );
}

/** Sample content (offline / demo data): one hand-written slide deck about GROUP BY. */
export function StudyCorner() {
  const { tr } = useLang();
  return (
    <SlideViewer
      file={slideDeck.file}
      total={slideDeck.total}
      startPage={slideDeck.startPage}
      slide={(page) => {
        const slide = slideDeck.pages[page];
        return slide ? (
          <>
            <h3 className="text-[clamp(15px,3.6vw,26px)] font-bold text-indigo-700">{slide.title}</h3>
            {slide.bullets && (
              <ul className="mt-[3%] list-disc space-y-1 pl-5 text-[clamp(11px,2.2vw,16px)] text-ink-900">
                {slide.bullets.map((b) => (
                  <li key={b.text}>
                    <span className={b.cite ? "bg-amber-100 px-0.5" : ""}>{b.text}</span>
                    {b.cite && <span className="ml-1.5 inline-block rounded bg-indigo-600 px-1 text-[0.7em] font-bold leading-snug text-white">{b.cite}</span>}
                  </li>
                ))}
              </ul>
            )}
            {slide.code && (
              <pre className="mt-[3%] overflow-hidden rounded bg-slate-50 px-[3%] py-[2%] font-mono text-[clamp(9px,1.8vw,13px)] leading-relaxed text-ink-900">
                {slide.code.map((line, i) => (
                  <span key={i} className={`block ${slide.highlight?.includes(i) ? "bg-amber-100" : ""}`}>
                    {line}
                  </span>
                ))}
              </pre>
            )}
          </>
        ) : (
          <div className="grid h-full place-items-center text-center text-[clamp(11px,2.2vw,15px)] text-ink-400">{tr(`Trang ${page} của tài liệu`, `Page ${page} of the document`)}</div>
        );
      }}
      aside={
        <section aria-labelledby="key-points" className="rounded-lg border border-line p-4 sm:p-5">
          <h3 id="key-points" className="text-base font-semibold text-ink-900">
            {tr("Ý chính cần nắm", "Key points")}
          </h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-ink-700">
            {keyPoints.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </section>
      }
    />
  );
}

type DocItem = { id: string; name: string };
type Mode = "slide" | "lesson";
const MODE_KEY = "persoai.studyMode";

function storedMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "lesson" ? "lesson" : "slide";
  } catch {
    return "slide";
  }
}

/**
 * Study Corner of a real task: shows the pages of the task's PDF as slides (rendered by ai-service from the student's own file).
 * When the task has no document, or the original PDF is not available (an older upload, or a .docx/.txt), it falls back to the task summary.
 * A document with a condensed lesson also offers it (Slides | Condensed); the last choice is remembered in this browser.
 * The written exercises of that lesson open on their own full screen, over whichever of the two is shown.
 */
export function TaskStudyCorner({ task, courseId }: { task: Task; courseId?: string | null }) {
  const { tr } = useLang();
  const [doc, setDoc] = useState<{ id: string; name: string; total: number } | null | "loading">("loading");

  const [lessons, setLessons] = useState<{ doc: string; list: Lesson[] } | null>(null);
  const [mode, setMode] = useState<Mode>("slide");
  const [practising, setPractising] = useState(false);
  const [startPage, setStartPage] = useState(1);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => setMode(storedMode()), []);

  function choose(next: Mode) {
    setMode(next);
    setStartPage(1);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      /* browser blocks storage: the choice lasts until the page is left */
    }
  }
  /** "See slide page X" in a lesson: a look at the slides, the remembered choice stays. */
  function openSlide(page: number) {
    setStartPage(page);
    setMode("slide");
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  }

  useEffect(() => {
    let alive = true;
    const material = task.material;
    setLessons(null);
    if (!material) return;
    const query = `doc=${encodeURIComponent(material)}${courseId ? `&course=${encodeURIComponent(courseId)}` : ""}`;
    void api<{ lessons: Lesson[] }>(`/lessons?${query}`).then((r) => alive && setLessons({ doc: material, list: r?.lessons ?? [] }));
    return () => {
      alive = false;
    };
  }, [task.material, courseId]);

  useEffect(() => {
    let alive = true;
    setStartPage(1);
    setDoc("loading");
    (async () => {
      if (!task.material) return alive && setDoc(null);
      const docs = await api<DocItem[]>(`/documents${courseId ? `?course=${encodeURIComponent(courseId)}` : ""}`);
      const found = docs?.find((d) => d.name === task.material);
      if (!found) return alive && setDoc(null);
      const info = await api<{ pages: number }>(`/documents/${found.id}/pages`);
      if (alive) setDoc(info && info.pages > 0 ? { id: found.id, name: found.name, total: info.pages } : null);
    })();
    return () => {
      alive = false;
    };
  }, [task.material, courseId]);

  const list = lessons && lessons.doc === task.material ? lessons.list : [];
  if (doc === "loading" || (task.material && lessons?.doc !== task.material)) return <p className="text-sm text-ink-500">{tr("Đang tải tài liệu…", "Loading the document…")}</p>;
  if (!doc && !list.length) return <TaskBrief task={task} />;
  const showLesson = list.length > 0 && (!doc || mode === "lesson");
  const exercises = list.flatMap((l) => l.exercises);
  const formats: Mode[] = doc ? ["slide", "lesson"] : ["lesson"];
  const tab = (on: boolean) => `focus-ring rounded-md px-4 py-1.5 text-sm font-semibold ${on ? "bg-indigo-600 text-white" : "text-indigo-600 hover:bg-indigo-50"}`;
  return (
    <div ref={top} className="scroll-mt-24 space-y-5">
      {list.length > 0 && (doc || exercises.length > 0) && (
        <div role="group" aria-label={tr("Cách học", "Study format")} className="inline-flex rounded-lg border border-line-strong p-0.5">
          {formats.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={!practising && (showLesson ? "lesson" : "slide") === m}
              onClick={() => choose(m)}
              className={tab(!practising && (showLesson ? "lesson" : "slide") === m)}
            >
              {m === "slide" ? "Slide" : tr("Tinh gọn", "Condensed")}
            </button>
          ))}
          {exercises.length > 0 && (
            <button type="button" aria-haspopup="dialog" onClick={() => setPractising(true)} className={tab(practising)}>
              {tr("Bài tập", "Exercises")}
            </button>
          )}
        </div>
      )}
      {doc && !showLesson && (
        <SlideViewer
          key={`${doc.id}:${startPage}`}
          file={doc.name}
          total={doc.total}
          startPage={Math.min(startPage, doc.total)}
          image
          slide={(page, full) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={page}
              src={`${API_URL}/api/documents/${doc.id}/page/${page}?width=${full ? 1600 : 1100}`}
              alt={tr(`Trang ${page} của ${doc.name}`, `Page ${page} of ${doc.name}`)}
              className={full ? "block h-auto max-h-[calc(100vh-140px)] w-auto max-w-full object-contain" : "block h-auto w-full"}
            />
          )}
          aside={<TaskBrief task={task} />}
        />
      )}
      {/* Kept mounted while the slides are shown, so a half-written answer is not lost. */}
      {list.length > 0 && (
        <div className={showLesson ? "space-y-5" : "hidden"}>
          <LessonView key={task.material} lessons={list} onSlide={doc ? openSlide : undefined} onPractise={() => setPractising(true)} />
          <TaskBrief task={task} />
        </div>
      )}
      {exercises.length > 0 && (
        <FocusScreen key={task.material} open={practising} onClose={() => setPractising(false)} title={list.length === 1 ? `${tr("Bài tập", "Exercises")} · ${list[0].title}` : tr("Bài tập", "Exercises")}>
          <WrittenPanel exercises={exercises} sections={list.flatMap((l) => l.sections)} />
        </FocusScreen>
      )}
    </div>
  );
}
