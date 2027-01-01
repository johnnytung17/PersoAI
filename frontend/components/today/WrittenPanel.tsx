"use client";

import { ArrowRight, ChevronDown, Circle, Lightbulb, Loader2, MessageSquare, MessageSquareText, Pencil } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";
import { keepWritten, readWritten } from "@/lib/kept";
import { Workspace, type WorkView } from "@/components/practice/Workspace";
import type { Lesson } from "./LessonView";
import { Rich } from "./Rich";

const MIN_ANSWER = 20;
const MAX_ANSWER = 4000;

type Feedback = { summary: string; criteria: { criterion: string; met: "yes" | "partly" | "no"; comment: string }[]; modelAnswer: string; left: number };
type Entry = { answer: string; result?: Feedback; error?: string | null };

const MET = {
  yes: { vi: "Đạt", en: "Met", style: "bg-emerald-100 text-emerald-800" },
  partly: { vi: "Một phần", en: "Partly", style: "bg-amber-100 text-amber-800" },
  no: { vi: "Chưa đạt", en: "Not yet", style: "bg-rose-100 text-rose-800" },
};

// The written exercises of one lesson in the same frame as the SQL practice. Nothing is graded: a question is
// untouched, being written, or commented on. Answers and the last comments are kept in this browser; the server stores neither.
export function WrittenPanel({ exercises, sections }: { exercises: Lesson["exercises"]; sections: Lesson["sections"] }) {
  const { tr } = useLang();
  const [index, setIndex] = useState(0);
  const { user } = useDemo();
  const email = user.email;
  // What an earlier visit left, and on top of it what changed since the page opened.
  const earlier = useMemo(() => Object.fromEntries(exercises.map((x) => [x.ref, (email && readWritten<Entry>(email, x.ref)) || { answer: "" }])), [exercises, email]);
  const [changed, setEntries] = useState<Record<string, Entry>>({});
  const entries: Record<string, Entry> = { ...earlier, ...changed };
  useEffect(() => {
    if (!email) return;
    for (const [ref, { answer, result }] of Object.entries(changed)) keepWritten(email, ref, answer.trim() || result ? { answer, result } : null);
  }, [email, changed]);
  const [view, setView] = useState<WorkView>("problem");
  const [hintOpen, setHintOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null); // one at a time: the server refuses a second one
  const [left, setLeft] = useState<number | null>(null);

  const exercise = exercises[index] ?? exercises[0];
  const { answer, result, error }: Entry = entries[exercise.ref] ?? { answer: "" };
  const length = answer.trim().length;
  const busy = sending === exercise.ref;
  const commented = exercises.filter((x) => entries[x.ref]?.result).length;
  const promptId = `${exercise.ref}-prompt`;

  const patch = (ref: string, change: Partial<Entry>) => setEntries((all) => ({ ...all, [ref]: { ...(all[ref] ?? earlier[ref] ?? { answer: "" }), ...change } }));

  function pick(i: number) {
    setIndex(i);
    setView("problem");
    setHintOpen(false);
  }

  async function send() {
    const ref = exercise.ref;
    setSending(ref);
    patch(ref, { error: null });
    const res = await apiOrError<Feedback>("/lessons/feedback", { method: "POST", body: { ref, answer } });
    setSending(null);
    if (!res.data) {
      patch(ref, { error: res.error });
      return;
    }
    if (email) keepWritten(email, ref, { answer, result: res.data }); // also when the page was left while the AI was writing
    patch(ref, { result: res.data });
    setLeft(res.data.left);
    setView("result");
  }

  return (
    <Workspace
      view={view}
      onView={setView}
      names={{ code: tr("Bài viết", "Answer"), result: tr("Nhận xét", "Comments") }}
      header={
        <>
          <ol className="flex flex-wrap gap-1.5 sm:gap-2" aria-label={tr("Câu hỏi viết", "Written questions")}>
            {exercises.map((x, i) => {
              const e = entries[x.ref];
              const current = x.ref === exercise.ref;
              const [Icon, state] = e?.result
                ? [MessageSquareText, tr("Đã có nhận xét", "Commented")]
                : e?.answer.trim()
                  ? [Pencil, tr("Đang viết", "Draft")]
                  : [Circle, tr("Chưa viết", "Not started")];
              return (
                <li key={x.ref}>
                  <button
                    type="button"
                    onClick={() => pick(i)}
                    aria-current={current ? "step" : undefined}
                    className={`focus-ring inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 sm:px-3 text-sm font-semibold transition-colors ${
                      current ? "border-indigo-600 bg-indigo-600 text-white" : "border-line-strong bg-white text-ink-700 hover:border-ink-500"
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${!current && e?.result ? "text-indigo-600" : ""}`} aria-label={state} />
                    <span>
                      <span className="sr-only sm:not-sr-only">{tr("Câu", "Question")} </span>
                      {i + 1}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="text-sm text-ink-500">
            {tr("Đã có nhận xét", "Commented")}{" "}
            <span className="font-semibold text-ink-900">
              {commented}/{exercises.length}
            </span>
          </p>
        </>
      }
      problem={
        <>
          <h5 className="text-lg font-semibold text-ink-900">{sections.find((s) => s.id === exercise.section)?.title ?? tr(`Câu ${index + 1}`, `Question ${index + 1}`)}</h5>
          <p id={promptId} className="whitespace-pre-line text-[15px] text-ink-700">
            <Rich text={exercise.prompt} />
          </p>
          {exercise.conceptHint && (
            <div className="text-sm">
              <button type="button" className="focus-ring inline-flex items-center gap-1.5 rounded font-semibold text-indigo-600" aria-expanded={hintOpen} onClick={() => setHintOpen((v) => !v)}>
                <Lightbulb className="h-4 w-4" aria-hidden />
                {tr("Gợi ý", "Hint")}
                <ChevronDown className={`h-4 w-4 transition-transform ${hintOpen ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {hintOpen && (
                <p className="mt-2 text-ink-500">
                  <Rich text={exercise.conceptHint} />
                </p>
              )}
            </div>
          )}
        </>
      }
      code={
        <>
          <div>
            <div className="mb-1.5 flex justify-between gap-2 text-xs text-ink-500">
              <span>{tr("Bài viết của bạn", "Your answer")}</span>
              <span>
                {answer.length}/{MAX_ANSWER}
              </span>
            </div>
            <textarea
              className="field min-h-[220px]"
              aria-labelledby={promptId}
              placeholder={tr("Viết câu trả lời của bạn…", "Write your answer…")}
              maxLength={MAX_ANSWER}
              value={answer}
              onChange={(e) => patch(exercise.ref, { answer: e.target.value })}
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          )}
        </>
      }
      result={
        result ? (
          <div className="space-y-3 text-sm">
            <div>
              <p className="font-semibold text-ink-900">{tr("AI nhận xét (không chấm điểm)", "AI comments (not a grade)")}</p>
              {result.summary && (
                <p className="mt-1 text-ink-700">
                  <Rich text={result.summary} />
                </p>
              )}
            </div>
            <ul className="space-y-2">
              {result.criteria.map((c, i) => (
                <li key={i}>
                  <span className={`pill mr-2 ${MET[c.met].style}`}>{tr(MET[c.met].vi, MET[c.met].en)}</span>
                  <span className="font-semibold text-ink-900">
                    <Rich text={c.criterion} />
                  </span>
                  {c.comment && (
                    <p className="mt-0.5 text-ink-700">
                      <Rich text={c.comment} />
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="font-semibold text-ink-900">{tr("Lời giải mẫu", "Model answer")}</p>
              <p className="mt-1 whitespace-pre-line text-ink-700">
                <Rich text={result.modelAnswer} />
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-500 lg:hidden">{tr("Chưa có nhận xét. Viết bài rồi bấm gửi.", "No comments yet. Write your answer, then send it.")}</p>
        )
      }
      actions={
        <>
          <span className="mr-auto text-xs text-ink-400">
            {length < MIN_ANSWER
              ? tr(`Viết ít nhất ${MIN_ANSWER} ký tự`, `Write at least ${MIN_ANSWER} characters`)
              : left !== null
                ? tr(`Còn ${left} lượt trong 24 giờ`, `${left} left in 24 hours`)
                : tr("Đủ độ dài để gửi", "Long enough to send")}
          </span>
          {result && exercises.length > 1 && (
            <button type="button" className="btn-ghost hidden lg:inline-flex" onClick={() => pick((index + 1) % exercises.length)}>
              {tr("Câu tiếp theo", "Next question")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          )}
          <button type="button" className="btn-primary" onClick={() => void send()} disabled={sending !== null || length < MIN_ANSWER}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MessageSquare className="h-4 w-4" aria-hidden />}
            {busy ? tr("AI đang đọc…", "AI is reading…") : result ? tr("Gửi lại", "Send again") : tr("Gửi để AI nhận xét", "Get AI comments")}
          </button>
        </>
      }
    />
  );
}
