"use client";

import { ArrowLeft, CheckCircle2, Flag, Lightbulb, XCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { SourceModal, type SourceRef } from "@/components/ui/SourceModal";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";
import type { Pair, Tr } from "@/lib/i18n";
import type { QuizItem } from "@/lib/mock";
import { useLang } from "@/lib/i18n";

export type QuizResult = {
  id: string;
  topic: string;
  correct: boolean;
  flagged: boolean;
  choice: number;
  hintUsed: boolean;
  /** What the summary needs to show the question again; missing in results saved by an earlier version. */
  review?: { stem: string; options: string[]; feedback: Feedback; evidence?: Evidence };
};
type Feedback = { choice: number; correct: boolean; key: number; whyCorrect: string; whyWrong: string | null; locked?: boolean; source?: SourceRef | null };

type Evidence = { id: string; loading: boolean; verdict?: "supports" | "contradicts" | "none" | "no_documents"; explanation?: string; source?: SourceRef | null; error?: string };

const where = (s: SourceRef & { pages?: string }, tr: Tr) => [s.doc, s.page ? `${tr("trang", "page")} ${s.page}` : s.pages?.replace(/^tr\./, tr("trang ", "pages "))].filter(Boolean).join(" · ");

/** Sample items carry their key and are graded here; real items are graded by the server, which locks the first answer. */
async function grade(item: QuizItem, choice: number): Promise<{ data: Feedback | null; error: string | null }> {
  if (item.key !== undefined) {
    const wrongIdx = choice === item.key ? -1 : choice < item.key ? choice : choice - 1;
    return { data: { choice, correct: choice === item.key, key: item.key, whyCorrect: item.whyCorrect ?? "", whyWrong: wrongIdx >= 0 ? item.whyWrong?.[wrongIdx] ?? null : null }, error: null };
  }
  const { data, error } = await apiOrError<Feedback>("/quiz/check", { method: "POST", body: { itemId: Number(item.id), choice } });
  return { data, error };
}

type Progress = { index: number; answers: Record<string, Feedback>; hints: Record<string, boolean>; flags: Record<string, boolean>; evidence: Record<string, Evidence> };

/** What was already answered under this key, so leaving the quiz step (or reloading) does not start it over. */
function readProgress(key: string | undefined, ids: string[]): Progress {
  const empty: Progress = { index: 0, answers: {}, hints: {}, flags: {}, evidence: {} };
  if (!key || typeof window === "undefined") return empty;
  try {
    const p = { ...empty, ...(JSON.parse(window.localStorage.getItem(key) ?? "{}") as Partial<Progress>) };
    // Only answers of questions that are still in the set; open no further than the first unanswered one.
    const open = ids.findIndex((id) => !p.answers[id]);
    return { ...p, index: Math.max(0, Math.min(p.index, open === -1 ? ids.length - 1 : open)) };
  } catch {
    return empty;
  }
}

// One question at a time; hint before answering; graded by the stored key; explanation ≤ 80 words with a source (SES-05, SES-10).
// Answered questions can be opened again, read only: the first answer of the day is the one that counts.
export function QuizRunner({
  items,
  onFinish,
  finishLabel,
  saveKey,
  onStart,
  extra,
}: {
  items: (QuizItem & { wrongCount?: number })[];
  onFinish: (results: QuizResult[]) => void;
  finishLabel?: string;
  /** Where to keep the progress in this browser; use a key that changes each day (the server locks answers per day). */
  saveKey?: string;
  /** Called once the quiz has at least one answer, including answers restored from earlier today. */
  onStart?: () => void;
  /** A quiet action at the end of the button row, shown while a question is open. */
  extra?: ReactNode;
}) {
  const { tr } = useLang();
  const toast = useToast();
  const [saved] = useState(() => readProgress(saveKey, items.map((i) => i.id)));
  const [index, setIndex] = useState(saved.index);
  const [draft, setDraft] = useState<number | null>(null);
  const [answers, setAnswers] = useState(saved.answers);
  const [hints, setHints] = useState(saved.hints);
  const [flags, setFlags] = useState(saved.flags);
  const [evidence, setEvidence] = useState(() => Object.fromEntries(Object.entries(saved.evidence).filter(([, e]) => !e.loading)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  const item = items[index];
  const feedback = answers[item.id] ?? null;
  const answered = feedback !== null;
  const choice = feedback ? feedback.choice : draft;
  // The furthest question that can be opened: the first one not answered yet.
  const open = items.findIndex((i) => !answers[i.id]);
  const reach = open === -1 ? items.length - 1 : open;

  useEffect(() => {
    if (!saveKey) return;
    try {
      window.localStorage.setItem(saveKey, JSON.stringify({ index, answers, hints, flags, evidence } satisfies Progress));
    } catch {
      /* storage blocked: progress is kept only while the step stays open */
    }
  }, [saveKey, index, answers, hints, flags, evidence]);

  const started = Object.keys(answers).length > 0;
  useEffect(() => {
    if (started) onStart?.();
    // Only the change of `started` matters; onStart is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started]);

  function go(to: number) {
    setIndex(to);
    setDraft(null);
    setError(null);
  }

  async function submit() {
    if (draft === null || busy) return;
    const id = item.id;
    setBusy(true);
    setError(null);
    const { data, error: err } = await grade(item, draft);
    setBusy(false);
    if (!data) return setError(err ?? tr("Chưa chấm được câu này. Bạn thử lại nhé.", "Could not grade this question. Please try again."));
    // The server keeps the first answer of the day; that one is shown if it differs from the current pick.
    setAnswers((a) => ({ ...a, [id]: data }));
    if (!data.source && item.key === undefined) void findEvidence(id);
  }

  /** Questions without a source (uploaded, reviewed): look the answer up in the course documents, without holding up the student. */
  async function findEvidence(id: string) {
    setEvidence((e) => ({ ...e, [id]: { id, loading: true } }));
    const { data, error: err } = await apiOrError<Omit<Evidence, "id" | "loading">>("/study/evidence", { method: "POST", body: { itemId: Number(id) } });
    setEvidence((e) => ({ ...e, [id]: { id, loading: false, ...(data ?? { error: err ?? tr("Chưa tìm được dẫn chứng lúc này.", "No evidence found right now.") }) } }));
  }

  async function report(ids: string[]) {
    const sent = await Promise.all(ids.map((id) => apiOrError("/study/flag", { method: "POST", body: { itemId: Number(id) } })));
    const lost = sent.filter((r) => !r.data).length;
    if (lost) toast.fail(tr(`Chưa gửi được ${lost} câu báo lỗi, nên các câu này có thể xuất hiện lại.`, `Could not send ${lost} report(s), so these questions may come up again.`));
  }

  function next() {
    if (index < items.length - 1) return go(index + 1);
    // A reported question is not asked again. Sample items have no server row.
    void report(items.filter((i) => flags[i.id] && i.key === undefined).map((i) => i.id));
    if (saveKey) window.localStorage.removeItem(saveKey);
    onFinish(
      items.map((i) => {
        const f = answers[i.id];
        return { id: i.id, topic: i.topic, correct: f.correct, flagged: !!flags[i.id], choice: f.choice, hintUsed: !!hints[i.id], review: { stem: i.stem, options: i.options, feedback: f, evidence: evidence[i.id] } };
      }),
    );
  }

  return (
    <div>
      {/* Nothing to go back to before the first answer. */}
      {(reach > 0 || answered) && items.length > 1 && (
      <Dots
        states={items.map((i) => (answers[i.id] ? (flags[i.id] ? "flagged" : answers[i.id].correct ? "right" : "wrong") : "todo"))}
        current={index}
        reach={reach}
        onPick={go}
      />
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 first:mt-0">
        <p className="text-sm text-ink-500">
          {tr("Câu", "Question")} {index + 1}/{items.length} · {item.topic}
          {item.wrongCount ? <span className="text-rose-700"> · {tr(`sai ${item.wrongCount} lần`, `wrong ${item.wrongCount}×`)}</span> : null}
        </p>
        {item.generated && <span className="text-sm text-ink-500">{tr("AI tạo, chưa duyệt", "AI-made, not reviewed")}</span>}
        {item.reviewed && <span className="text-sm text-ink-500">{tr("AI soạn, đã duyệt", "AI-written, reviewed")}</span>}
      </div>

      <fieldset className="mt-2" disabled={answered}>
        <legend className="whitespace-pre-line text-lg sm:text-xl font-semibold text-ink-900">{item.stem}</legend>
        <Options name={`q-${item.id}`} options={item.options} choice={choice} answerKey={feedback?.key} onPick={setDraft} />
      </fieldset>

      {!answered && hints[item.id] && (
        <p className="mt-4 flex gap-2 rounded-lg bg-indigo-50 px-4 py-3 text-sm text-ink-900">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
          {item.hint}
        </p>
      )}

      {feedback && <Explanation item={item} feedback={feedback} evidence={evidence[item.id]} onOpen={setSource} />}

      {error && (
        <p className="mt-4 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {!answered ? (
          <>
            <button type="button" className="btn-primary order-1 min-h-[44px] flex-1 sm:order-none sm:flex-none" disabled={draft === null || busy} onClick={submit}>
              {busy ? tr("Đang chấm…", "Grading…") : tr("Trả lời", "Answer")}
            </button>
            <button type="button" className="btn-secondary min-h-[44px] sm:border-transparent" onClick={() => setHints((h) => ({ ...h, [item.id]: true }))} disabled={hints[item.id]}>
              <Lightbulb className="h-4 w-4" aria-hidden />
              {tr("Gợi ý", "Hint")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-primary min-h-[44px] flex-1 sm:flex-none" onClick={next} data-autofocus>
              {index === items.length - 1 ? finishLabel ?? tr("Xem kết quả", "See results") : tr("Câu tiếp", "Next question")}
            </button>
            {(item.generated || item.reviewed) && (
              <button type="button" className="btn-ghost text-ink-500" aria-pressed={!!flags[item.id]} onClick={() => setFlags((f) => ({ ...f, [item.id]: !f[item.id] }))}>
                <Flag className="h-4 w-4" aria-hidden />
                {flags[item.id] ? tr("Đã báo lỗi · không tính điểm", "Reported · not scored") : tr("Báo lỗi câu này", "Report this question")}
              </button>
            )}
          </>
        )}
        {index > 0 && (
          <button type="button" className="btn-ghost order-2 text-ink-500 sm:order-none sm:ml-auto" disabled={busy} onClick={() => go(index - 1)}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {tr("Câu trước", "Previous")}
          </button>
        )}
        {extra && !answered && <div className="order-3 flex basis-full justify-center sm:order-none sm:ml-auto sm:basis-auto">{extra}</div>}
      </div>
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}

type DotState = "todo" | "right" | "wrong" | "flagged";
const DOT: Record<DotState, { cls: string; label: Pair }> = {
  todo: { cls: "border-line bg-white text-ink-700", label: ["chưa làm", "not answered"] },
  right: { cls: "border-emerald-600 bg-emerald-50 text-emerald-800", label: ["đúng", "correct"] },
  wrong: { cls: "border-rose-600 bg-rose-50 text-rose-800", label: ["sai", "wrong"] },
  flagged: { cls: "border-line bg-slate-100 text-ink-500", label: ["đã báo lỗi", "reported"] },
};

/** One number per question; those after `reach` cannot be opened yet. */
function Dots({ states, current, reach, onPick }: { states: DotState[]; current: number | null; reach: number; onPick: (i: number) => void }) {
  const { tr } = useLang();
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label={tr("Các câu hỏi", "Questions")}>
      {states.map((st, i) => (
        <li key={i}>
          <button
            type="button"
            disabled={i > reach}
            aria-current={i === current ? "step" : undefined}
            aria-label={`${tr("Câu", "Question")} ${i + 1}: ${tr(...DOT[st].label)}`}
            onClick={() => onPick(i)}
            className={`focus-ring grid h-8 w-8 place-items-center rounded-lg border text-xs font-semibold disabled:cursor-default disabled:opacity-50 ${DOT[st].cls} ${i === current ? "ring-2 ring-indigo-600 ring-offset-1" : ""}`}
          >
            {i + 1}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The choices; `answerKey` set means the question is answered and the right and wrong ones are marked. */
function Options({ name, options, choice, answerKey, onPick }: { name: string; options: string[]; choice: number | null; answerKey?: number; onPick?: (i: number) => void }) {
  const { tr } = useLang();
  const answered = answerKey !== undefined;
  return (
    <div className="mt-4 space-y-2">
      {options.map((o, i) => {
        const isKey = answered && i === answerKey;
        const isWrongPick = answered && i === choice && i !== answerKey;
        return (
          <label
            key={i}
            className={`flex items-start gap-3 rounded-lg border px-4 py-2.5 text-[15px] transition-colors focus-within:ring-2 focus-within:ring-indigo-600 ${
              isKey
                ? "border-emerald-600 bg-emerald-50"
                : isWrongPick
                  ? "border-rose-600 bg-rose-50"
                  : choice === i
                    ? "border-indigo-600 bg-indigo-50"
                    : "border-line-strong hover:border-ink-500"
            } ${answered ? "cursor-default" : "cursor-pointer"}`}
          >
            <input type="radio" name={name} checked={choice === i} onChange={() => onPick?.(i)} className="mt-1 h-4 w-4 accent-indigo-600" />
            <span className="flex-1 text-ink-900">{o}</span>
            {isKey && <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label={tr("Đáp án đúng", "Correct answer")} />}
            {isWrongPick && <XCircle className="h-5 w-5 shrink-0 text-rose-600" aria-label={tr("Lựa chọn sai", "Wrong choice")} />}
          </label>
        );
      })}
    </div>
  );
}

/** Right or wrong, why, and the passage it comes from. */
function Explanation({ item, feedback, evidence, onOpen }: { item: { source: string; key?: number }; feedback: Feedback; evidence?: Evidence; onOpen: (s: SourceRef) => void }) {
  const { tr } = useLang();
  const correct = feedback.correct;
  return (
    <div className={`mt-4 rounded-lg border-l-4 px-4 py-3 text-sm ${correct ? "border-emerald-600 bg-emerald-50" : "border-rose-600 bg-rose-50"}`} role="status">
      <p className="font-semibold text-ink-900">{correct ? tr("Đúng", "Correct") : tr("Chưa đúng", "Not quite")}</p>
      {feedback.whyCorrect && (
        <p className="mt-1 text-ink-700">
          <span className="font-semibold">{tr("Vì sao đúng: ", "Why it is right: ")}</span>
          {feedback.whyCorrect}
        </p>
      )}
      {!correct && feedback.whyWrong && (
        <p className="mt-1 text-ink-700">
          <span className="font-semibold">{tr("Vì sao lựa chọn của bạn sai: ", "Why your choice is wrong: ")}</span>
          {feedback.whyWrong}
        </p>
      )}
      {feedback.locked && <p className="mt-1 text-xs text-ink-500">{tr("Câu này đã được trả lời trước đó hôm nay; hệ thống giữ câu trả lời đầu tiên.", "You already answered this today; the first answer counts.")}</p>}
      {feedback.source ? (
        <Citation source={feedback.source} onOpen={onOpen} />
      ) : evidence ? (
        <div className="mt-2 border-t border-line pt-2">
          {evidence.loading ? (
            <p className="text-xs text-ink-500">{tr("Đang tìm dẫn chứng trong tài liệu môn…", "Looking for evidence in the course materials…")}</p>
          ) : evidence.source ? (
            <>
              {evidence.verdict === "contradicts" && (
                <p className="rounded bg-amber-50 px-2 py-1 font-semibold text-amber-800">{tr("Tài liệu có vẻ không khớp với đáp án của câu hỏi. Bạn nên kiểm tra lại đáp án.", "The material does not seem to match the answer key. Please double-check it.")}</p>
              )}
              {evidence.explanation && (
                <p className="mt-1 text-ink-700">
                  <span className="font-semibold">{tr("AI giải thích theo đoạn trích: ", "AI explanation from the passage: ")}</span>
                  {evidence.explanation}
                </p>
              )}
              <Citation source={evidence.source} onOpen={onOpen} />
            </>
          ) : (
            <p className="text-xs text-ink-500">
              {evidence.error ?? (evidence.verdict === "no_documents" ? tr("Môn này chưa có tài liệu để trích dẫn. Hãy tải tài liệu môn lên.", "This course has no material to cite. Upload the course materials.") : tr("Chưa tìm được đoạn nào trong tài liệu môn chứng minh đáp án này.", "No passage in the course materials supports this answer."))}
            </p>
          )}
        </div>
      ) : item.key !== undefined ? (
        <p className="mt-2 text-xs text-ink-500">
          {tr("Đọc lại:", "Read again:")} <span className="font-semibold text-indigo-700">{item.source}</span>
        </p>
      ) : null}
    </div>
  );
}

/** The quoted passage with its document and page; the button opens the page itself. */
function Citation({ source, onOpen }: { source: SourceRef; onOpen: (s: SourceRef) => void }) {
  const { tr } = useLang();
  return (
    <div className="mt-2 border-t border-line pt-2">
      <p className="text-xs text-ink-500">{tr("Trích từ tài liệu", "Quoted from the material")}</p>
      <p className="mt-0.5 italic text-ink-700">“{source.quote}”</p>
      <button type="button" className="focus-ring mt-1 rounded text-left text-xs font-semibold text-indigo-700 hover:underline" onClick={() => onOpen(source)}>
        {tr("Xem", "View")} {where(source, tr)}
      </button>
    </div>
  );
}

/** Score, one number per question (press to read it again) and "correct X/Y" by topic; reported questions are not counted (SES-04, SES-09). */
/** A score the task asks for ("16/20 câu"); the server reads it from the task's done criterion. */
export type QuizGoal = { need: number; total: number };

/** Whether the answers reach the task's score. "short": fewer questions count (reported ones do not) than it asks about, so no verdict. */
export function goalState(results: QuizResult[], goal: QuizGoal): "met" | "missed" | "short" {
  const counted = results.filter((r) => !r.flagged);
  if (counted.filter((r) => r.correct).length >= goal.need) return "met";
  return counted.length < goal.total ? "short" : "missed";
}

export function QuizSummary({
  results,
  wrongNote,
  unsaved,
  goal,
  onReread,
}: {
  results: QuizResult[];
  wrongNote?: string;
  /** The server does not have these results yet, so the wrong answers are in no queue. */
  unsaved?: boolean;
  goal?: QuizGoal | null;
  /** Back to the lesson, offered when the goal was missed. */
  onReread?: () => void;
}) {
  const { tr } = useLang();
  const [shown, setShown] = useState<number | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  const counted = results.filter((r) => !r.flagged);
  const topics = Array.from(new Set(counted.map((r) => r.topic)));
  const wrong = counted.filter((r) => !r.correct).length;
  const picked = shown === null ? null : results[shown];
  const reviewable = results.every((r) => r.review);
  const state = goal ? goalState(results, goal) : null;
  const correct = counted.length - wrong;
  const firstWrong = results.findIndex((r) => !r.flagged && !r.correct);
  return (
    <div>
      <p className="text-ink-900">
        <span className="text-2xl font-semibold">
          {counted.length - wrong}/{counted.length}
        </span>{" "}
        <span className="text-sm text-ink-500">{tr("câu đúng", "correct")}</span>
        {goal && state && (
          <span className={`ml-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 align-middle text-sm font-semibold ${state === "met" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
            {state === "met" ? tr("Đạt mục tiêu", "Goal met") : state === "missed" ? tr(`Chưa đạt, thiếu ${goal.need - correct} câu`, `Not yet, ${goal.need - correct} short`) : tr(`Chưa đủ câu để xét (mới có ${counted.length}/${goal.total})`, `Too few questions to judge (${counted.length}/${goal.total})`)}
          </span>
        )}
      </p>
      {goal && (
        <>
          <div className="relative mt-2 h-2 rounded-full bg-line" role="progressbar" aria-label={tr(`Mục tiêu đúng ${goal.need}/${goal.total} câu`, `Goal: ${goal.need}/${goal.total} correct`)} aria-valuemin={0} aria-valuemax={goal.total} aria-valuenow={correct}>
            <span className={`absolute inset-y-0 left-0 rounded-full ${state === "met" ? "bg-emerald-600" : "bg-amber-500"}`} style={{ width: `${Math.min(100, (correct / goal.total) * 100)}%` }} />
            <span className="absolute -top-1 h-4 w-0.5 bg-ink-900 dark:bg-slate-500" style={{ left: `${Math.min(99.5, (goal.need / goal.total) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-ink-500">{tr(`Vạch đen là mục tiêu ${goal.need} câu, tính theo lần làm đầu.`, `The black mark is the goal of ${goal.need}, counted on the first attempt.`)}</p>
        </>
      )}
      <div className="mt-3">
        <Dots states={results.map((r) => (r.flagged ? "flagged" : r.correct ? "right" : "wrong"))} current={shown} reach={reviewable ? results.length - 1 : -1} onPick={(i) => setShown(i === shown ? null : i)} />
        {reviewable && <p className="mt-1.5 text-xs text-ink-500">{tr("Bấm số để xem lại câu hỏi.", "Press a number to read the question again.")}</p>}
      </div>
      {picked?.review && (
        <div className="mt-3 rounded-lg border border-line p-4">
          <p className="text-sm font-semibold text-ink-500">
            {tr("Câu", "Question")} {shown! + 1} · {picked.topic}
          </p>
          <fieldset className="mt-1" disabled>
            <legend className="whitespace-pre-line font-semibold text-ink-900">{picked.review.stem}</legend>
            <Options name={`review-${picked.id}`} options={picked.review.options} choice={picked.choice} answerKey={picked.review.feedback.key} />
          </fieldset>
          <Explanation item={{ source: "" }} feedback={picked.review.feedback} evidence={picked.review.evidence?.loading ? undefined : picked.review.evidence} onOpen={setSource} />
        </div>
      )}
      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={tr("Kết quả theo chủ đề", "Results by topic")}>
        {topics.map((t) => {
          const rs = counted.filter((r) => r.topic === t);
          return (
            <li key={t} className="rounded-lg bg-slate-50 px-3 py-1.5 text-sm text-ink-700">
              {t}{" "}
              <span className="font-semibold text-ink-900">
                {rs.filter((r) => r.correct).length}/{rs.length}
              </span>
            </li>
          );
        })}
      </ul>
      {wrong > 0 && <p className="mt-3 text-sm text-ink-500">{tr(`${wrong} câu sai`, `${wrong} wrong —`)} {unsaved ? tr("sẽ vào hàng đợi làm lại sau khi lưu được kết quả.", "they join the redo queue once the results are saved.") : wrongNote ?? tr("được đưa vào hàng đợi làm lại, hỏi lại trước buổi học kế tiếp của môn này.", "added to the redo queue and asked again before your next session of this course.")}</p>}
      {state === "missed" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {reviewable && firstWrong >= 0 && (
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setShown(firstWrong)}>
              {tr(`Xem ${wrong} câu sai`, `See ${wrong} wrong`)}
            </button>
          )}
          {onReread && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={onReread}>
              {tr("Đọc lại tài liệu", "Reread the material")}
            </button>
          )}
        </div>
      )}
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}
