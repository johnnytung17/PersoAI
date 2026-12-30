"use client";

import { FileText, Loader2, MessageSquare, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";

// Condensed lesson of a document (GET /lessons). The content is written in Vietnamese; only the interface is bilingual.

export type Lesson = {
  id: string;
  doc: string;
  title: string;
  summary: string;
  objectives: string[];
  sections: {
    id: string;
    title: string;
    pages: [number, number];
    points: string[];
    examples: { title: string; text?: string; code?: string; table?: { columns: string[]; rows: string[][] } }[];
    pitfalls: string[];
    checks: { q: string; a: string }[];
  }[];
  exercises: { ref: string; section: string; level: string; prompt: string; conceptHint: string; criteria: string[] }[];
};

const MIN_ANSWER = 20;
const MAX_ANSWER = 4000;

/** Plain text with `code` between backticks. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em]">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

const anchor = (id: string) => `lesson-${id}`;
const jumpTo = (id: string) => document.getElementById(anchor(id))?.scrollIntoView({ behavior: "smooth", block: "start" });

/** `onSlide` is absent when the document has no page images. */
export function LessonView({ lessons, onSlide }: { lessons: Lesson[]; onSlide?: (page: number) => void }) {
  const { tr } = useLang();
  return (
    <div className="space-y-8">
      {lessons.map((lesson) => (
        <article key={lesson.id} className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
          <header className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="text-lg font-semibold text-ink-900">{lesson.title}</h3>
              <span className="pill bg-amber-100 text-amber-800">{tr("AI soạn – chưa duyệt", "AI-written – not reviewed")}</span>
            </div>
            {lesson.summary && <p className="text-sm text-ink-700"><Rich text={lesson.summary} /></p>}
            {lesson.objectives.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">
                {lesson.objectives.map((o, i) => (
                  <li key={i}><Rich text={o} /></li>
                ))}
              </ul>
            )}
          </header>

          <nav aria-label={tr("Mục lục", "Contents")} className="rounded-lg border border-line p-4">
            <p className="label-eyebrow">{tr("Mục lục", "Contents")}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-500">
              {lesson.sections.map((s) => (
                <li key={s.id}>
                  <button type="button" className="focus-ring rounded text-left font-semibold text-indigo-600 hover:underline" onClick={() => jumpTo(s.id)}>
                    {s.title}
                  </button>
                </li>
              ))}
              {lesson.exercises.length > 0 && (
                <li>
                  <button type="button" className="focus-ring rounded text-left font-semibold text-indigo-600 hover:underline" onClick={() => jumpTo(`${lesson.id}-written`)}>
                    {tr("Bài tập viết", "Written exercises")}
                  </button>
                </li>
              )}
            </ol>
          </nav>

          {lesson.sections.map((s, n) => (
            <section key={s.id} id={anchor(s.id)} aria-labelledby={`${anchor(s.id)}-title`} className="scroll-mt-24 space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 id={`${anchor(s.id)}-title`} className="text-base font-semibold text-ink-900">
                  {n + 1}. {s.title}
                </h4>
                {onSlide && (
                  <button type="button" className="btn-ghost px-2 py-1 text-[13px]" onClick={() => onSlide(s.pages[0])}>
                    <FileText className="h-4 w-4" aria-hidden />
                    {s.pages[0] === s.pages[1]
                      ? tr(`Xem slide trang ${s.pages[0]}`, `See slide page ${s.pages[0]}`)
                      : tr(`Xem slide trang ${s.pages[0]}–${s.pages[1]}`, `See slide pages ${s.pages[0]}–${s.pages[1]}`)}
                  </button>
                )}
              </div>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-900">
                {s.points.map((p, i) => (
                  <li key={i}><Rich text={p} /></li>
                ))}
              </ul>

              {s.examples.map((e, i) => (
                <div key={i} className="min-w-0 rounded-lg border border-line p-3 text-sm">
                  <p className="font-semibold text-ink-900">
                    {!/^(ví dụ|example)/i.test(e.title) && `${tr("Ví dụ", "Example")}: `}
                    <Rich text={e.title} />
                  </p>
                  {e.text && <p className="mt-1 whitespace-pre-line text-ink-700"><Rich text={e.text} /></p>}
                  {e.code && <pre className="scrollbar-thin mt-2 overflow-x-auto rounded bg-slate-50 p-3 font-mono text-[13px] leading-relaxed text-ink-900">{e.code}</pre>}
                  {e.table && (
                    <div className="scrollbar-thin mt-2 overflow-x-auto">
                      <table className="min-w-full border-collapse text-left text-[13px] [overflow-wrap:normal]">
                        <thead>
                          <tr>
                            {e.table.columns.map((c, j) => (
                              <th key={j} scope="col" className="border border-line bg-slate-50 px-2 py-1 font-semibold text-ink-900">{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {e.table.rows.map((row, r) => (
                            <tr key={r}>
                              {row.map((c, j) => (
                                <td key={j} className="border border-line px-2 py-1 text-ink-900"><Rich text={c} /></td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}

              {s.pitfalls.length > 0 && (
                <div className="rounded-lg bg-amber-50 p-3 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold text-amber-800">
                    <TriangleAlert className="h-4 w-4" aria-hidden />
                    {tr("Lỗi hay gặp", "Common mistakes")}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-900">
                    {s.pitfalls.map((p, i) => (
                      <li key={i}><Rich text={p} /></li>
                    ))}
                  </ul>
                </div>
              )}

              {s.checks.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-ink-900">{tr("Tự kiểm (bấm để xem đáp án)", "Check yourself (click for the answer)")}</p>
                  {s.checks.map((c, i) => (
                    <details key={i} className="rounded-lg border border-line text-sm">
                      <summary className="focus-ring cursor-pointer rounded-lg px-3 py-2 text-ink-900"><Rich text={c.q} /></summary>
                      <p className="whitespace-pre-line border-t border-line px-3 py-2 text-ink-700"><Rich text={c.a} /></p>
                    </details>
                  ))}
                </div>
              )}
            </section>
          ))}

          {lesson.exercises.length > 0 && (
            <section id={anchor(`${lesson.id}-written`)} className="scroll-mt-24 space-y-4 border-t border-line pt-4">
              <h4 className="text-base font-semibold text-ink-900">{tr("Bài tập viết", "Written exercises")}</h4>
              {lesson.exercises.map((x, i) => (
                <WrittenBox key={x.ref} number={i + 1} exercise={x} />
              ))}
            </section>
          )}
        </article>
      ))}
    </div>
  );
}

type Feedback = { summary: string; criteria: { criterion: string; met: "yes" | "partly" | "no"; comment: string }[]; modelAnswer: string; left: number };

const MET = {
  yes: { vi: "Đạt", en: "Met", style: "bg-emerald-100 text-emerald-800" },
  partly: { vi: "Một phần", en: "Partly", style: "bg-amber-100 text-amber-800" },
  no: { vi: "Chưa đạt", en: "Not yet", style: "bg-rose-100 text-rose-800" },
};

function WrittenBox({ number, exercise }: { number: number; exercise: Lesson["exercises"][number] }) {
  const { tr } = useLang();
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Feedback | null>(null);
  const length = answer.trim().length;

  async function send() {
    setBusy(true);
    setError(null);
    const res = await apiOrError<Feedback>("/lessons/feedback", { method: "POST", body: { ref: exercise.ref, answer } });
    setBusy(false);
    if (res.data) setResult(res.data);
    else setError(res.error);
  }

  return (
    <div className="space-y-2 rounded-lg border border-line p-3 sm:p-4">
      <p id={`${exercise.ref}-prompt`} className="whitespace-pre-line text-sm font-semibold text-ink-900">
        {tr(`Câu ${number}.`, `Question ${number}.`)} <Rich text={exercise.prompt} />
      </p>
      {exercise.conceptHint && <p className="text-xs text-ink-500">{tr("Gợi ý", "Hint")}: <Rich text={exercise.conceptHint} /></p>}
      <textarea
        className="field min-h-[120px]"
        aria-labelledby={`${exercise.ref}-prompt`}
        placeholder={tr("Viết câu trả lời của bạn…", "Write your answer…")}
        maxLength={MAX_ANSWER}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className="btn-primary" onClick={() => void send()} disabled={busy || length < MIN_ANSWER}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MessageSquare className="h-4 w-4" aria-hidden />}
          {busy ? tr("AI đang đọc…", "AI is reading…") : tr("Gửi để AI nhận xét", "Get AI comments")}
        </button>
        <span className="text-xs text-ink-500">
          {length < MIN_ANSWER ? tr(`Viết ít nhất ${MIN_ANSWER} ký tự.`, `Write at least ${MIN_ANSWER} characters.`) : `${answer.length}/${MAX_ANSWER}`}
          {result && ` · ${tr(`Còn ${result.left} lượt trong 24 giờ`, `${result.left} left in 24 hours`)}`}
        </span>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      {result && (
        <div className="space-y-3 border-t border-line pt-3 text-sm" aria-live="polite">
          <div>
            <p className="font-semibold text-ink-900">{tr("AI nhận xét (không chấm điểm)", "AI comments (not a grade)")}</p>
            {result.summary && <p className="mt-1 text-ink-700"><Rich text={result.summary} /></p>}
          </div>
          <ul className="space-y-2">
            {result.criteria.map((c, i) => (
              <li key={i}>
                <span className={`pill mr-2 ${MET[c.met].style}`}>{tr(MET[c.met].vi, MET[c.met].en)}</span>
                <span className="font-semibold text-ink-900"><Rich text={c.criterion} /></span>
                {c.comment && <p className="mt-0.5 text-ink-700"><Rich text={c.comment} /></p>}
              </li>
            ))}
          </ul>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="font-semibold text-ink-900">{tr("Lời giải mẫu", "Model answer")}</p>
            <p className="mt-1 whitespace-pre-line text-ink-700"><Rich text={result.modelAnswer} /></p>
          </div>
        </div>
      )}
    </div>
  );
}
