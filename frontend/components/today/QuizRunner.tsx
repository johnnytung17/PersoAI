"use client";

import { ArrowLeft, CheckCircle2, Flag, Lightbulb, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { SourceModal, type SourceRef } from "@/components/ui/SourceModal";
import { apiOrError } from "@/lib/api";
import type { QuizItem } from "@/lib/mock";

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

const where = (s: SourceRef & { pages?: string }) => [s.doc, s.page ? `trang ${s.page}` : s.pages?.replace(/^tr\./, "trang ")].filter(Boolean).join(" · ");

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
  finishLabel = "Xem kết quả",
  saveKey,
  onStart,
}: {
  items: (QuizItem & { wrongCount?: number })[];
  onFinish: (results: QuizResult[]) => void;
  finishLabel?: string;
  /** Where to keep the progress in this browser; use a key that changes each day (the server locks answers per day). */
  saveKey?: string;
  /** Called once the quiz has at least one answer, including answers restored from earlier today. */
  onStart?: () => void;
}) {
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
    if (!data) return setError(err ?? "Chưa chấm được câu này. Bạn thử lại nhé.");
    // The server keeps the first answer of the day; that one is shown if it differs from the current pick.
    setAnswers((a) => ({ ...a, [id]: data }));
    if (!data.source && item.key === undefined) void findEvidence(id);
  }

  /** Questions without a source (uploaded, reviewed): look the answer up in the course documents, without holding up the student. */
  async function findEvidence(id: string) {
    setEvidence((e) => ({ ...e, [id]: { id, loading: true } }));
    const { data, error: err } = await apiOrError<Omit<Evidence, "id" | "loading">>("/study/evidence", { method: "POST", body: { itemId: Number(id) } });
    setEvidence((e) => ({ ...e, [id]: { id, loading: false, ...(data ?? { error: err ?? "Chưa tìm được dẫn chứng lúc này." }) } }));
  }

  function next() {
    if (index < items.length - 1) return go(index + 1);
    // A reported question is dropped for good (own AI questions only; the server refuses any other). Sample items have no server row.
    for (const i of items) if (flags[i.id] && i.key === undefined) void apiOrError("/study/flag", { method: "POST", body: { itemId: Number(i.id) } });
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
      <Dots
        states={items.map((i) => (answers[i.id] ? (flags[i.id] ? "flagged" : answers[i.id].correct ? "right" : "wrong") : "todo"))}
        current={index}
        reach={reach}
        onPick={go}
      />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink-500">
          Câu {index + 1}/{items.length} · {item.topic}
          {item.wrongCount ? <span className="ml-2 text-rose-700">sai {item.wrongCount} lần</span> : null}
        </p>
        {item.generated && <span className="pill bg-amber-50 text-amber-800">AI tạo – chưa duyệt</span>}
      </div>

      <fieldset className="mt-2" disabled={answered}>
        <legend className="whitespace-pre-line text-lg font-semibold text-ink-900">{item.stem}</legend>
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
        {index > 0 && (
          <button type="button" className="btn-ghost mr-auto" disabled={busy} onClick={() => go(index - 1)}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Câu trước
          </button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!answered ? (
            <>
              <button type="button" className="btn-ghost" onClick={() => setHints((h) => ({ ...h, [item.id]: true }))} disabled={hints[item.id]}>
                <Lightbulb className="h-4 w-4" aria-hidden />
                Gợi ý
              </button>
              <button type="button" className="btn-primary" disabled={draft === null || busy} onClick={submit}>
                {busy ? "Đang chấm…" : "Trả lời"}
              </button>
            </>
          ) : (
            <>
              {item.generated && (
                <button type="button" className="btn-ghost text-ink-500" aria-pressed={!!flags[item.id]} onClick={() => setFlags((f) => ({ ...f, [item.id]: !f[item.id] }))}>
                  <Flag className="h-4 w-4" aria-hidden />
                  {flags[item.id] ? "Đã báo lỗi · không tính điểm" : "Báo lỗi câu này"}
                </button>
              )}
              <button type="button" className="btn-primary" onClick={next} data-autofocus>
                {index === items.length - 1 ? finishLabel : "Câu tiếp"}
              </button>
            </>
          )}
        </div>
      </div>
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}

type DotState = "todo" | "right" | "wrong" | "flagged";
const DOT: Record<DotState, { cls: string; label: string }> = {
  todo: { cls: "border-line bg-white text-ink-700", label: "chưa làm" },
  right: { cls: "border-emerald-600 bg-emerald-50 text-emerald-800", label: "đúng" },
  wrong: { cls: "border-rose-600 bg-rose-50 text-rose-800", label: "sai" },
  flagged: { cls: "border-line bg-slate-100 text-ink-500", label: "đã báo lỗi" },
};

/** One number per question; those after `reach` cannot be opened yet. */
function Dots({ states, current, reach, onPick }: { states: DotState[]; current: number | null; reach: number; onPick: (i: number) => void }) {
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Các câu hỏi">
      {states.map((st, i) => (
        <li key={i}>
          <button
            type="button"
            disabled={i > reach}
            aria-current={i === current ? "step" : undefined}
            aria-label={`Câu ${i + 1}: ${DOT[st].label}`}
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
            {isKey && <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label="Đáp án đúng" />}
            {isWrongPick && <XCircle className="h-5 w-5 shrink-0 text-rose-600" aria-label="Lựa chọn sai" />}
          </label>
        );
      })}
    </div>
  );
}

/** Right or wrong, why, and the passage it comes from. */
function Explanation({ item, feedback, evidence, onOpen }: { item: { source: string; key?: number }; feedback: Feedback; evidence?: Evidence; onOpen: (s: SourceRef) => void }) {
  const correct = feedback.correct;
  return (
    <div className={`mt-4 rounded-lg border-l-4 px-4 py-3 text-sm ${correct ? "border-emerald-600 bg-emerald-50" : "border-rose-600 bg-rose-50"}`} role="status">
      <p className="font-semibold text-ink-900">{correct ? "Đúng" : "Chưa đúng"}</p>
      {feedback.whyCorrect && (
        <p className="mt-1 text-ink-700">
          <span className="font-semibold">Vì sao đúng: </span>
          {feedback.whyCorrect}
        </p>
      )}
      {!correct && feedback.whyWrong && (
        <p className="mt-1 text-ink-700">
          <span className="font-semibold">Vì sao lựa chọn của bạn sai: </span>
          {feedback.whyWrong}
        </p>
      )}
      {feedback.locked && <p className="mt-1 text-xs text-ink-500">Câu này đã được trả lời trước đó hôm nay; hệ thống giữ câu trả lời đầu tiên.</p>}
      {feedback.source ? (
        <Citation source={feedback.source} onOpen={onOpen} />
      ) : evidence ? (
        <div className="mt-2 border-t border-line pt-2">
          {evidence.loading ? (
            <p className="text-xs text-ink-500">Đang tìm dẫn chứng trong tài liệu môn…</p>
          ) : evidence.source ? (
            <>
              {evidence.verdict === "contradicts" && (
                <p className="rounded bg-amber-50 px-2 py-1 font-semibold text-amber-800">Tài liệu có vẻ không khớp với đáp án của câu hỏi. Bạn nên kiểm tra lại đáp án.</p>
              )}
              {evidence.explanation && (
                <p className="mt-1 text-ink-700">
                  <span className="font-semibold">AI giải thích theo đoạn trích: </span>
                  {evidence.explanation}
                </p>
              )}
              <Citation source={evidence.source} onOpen={onOpen} />
            </>
          ) : (
            <p className="text-xs text-ink-500">
              {evidence.error ?? (evidence.verdict === "no_documents" ? "Môn này chưa có tài liệu để trích dẫn. Hãy tải tài liệu môn lên." : "Chưa tìm được đoạn nào trong tài liệu môn chứng minh đáp án này.")}
            </p>
          )}
        </div>
      ) : item.key !== undefined ? (
        <p className="mt-2 text-xs text-ink-500">
          Đọc lại: <span className="font-semibold text-indigo-700">{item.source}</span>
        </p>
      ) : null}
    </div>
  );
}

/** The quoted passage with its document and page; the button opens the page itself. */
function Citation({ source, onOpen }: { source: SourceRef; onOpen: (s: SourceRef) => void }) {
  return (
    <div className="mt-2 border-t border-line pt-2">
      <p className="text-xs text-ink-500">Trích từ tài liệu</p>
      <p className="mt-0.5 italic text-ink-700">“{source.quote}”</p>
      <button type="button" className="focus-ring mt-1 rounded text-left text-xs font-semibold text-indigo-700 hover:underline" onClick={() => onOpen(source)}>
        Xem {where(source)}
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
  wrongNote = "được đưa vào hàng đợi làm lại, hỏi lại trước buổi học kế tiếp của môn này.",
  goal,
  onReread,
}: {
  results: QuizResult[];
  wrongNote?: string;
  goal?: QuizGoal | null;
  /** Back to the lesson, offered when the goal was missed. */
  onReread?: () => void;
}) {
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
        <span className="text-sm text-ink-500">câu đúng</span>
        {goal && state && (
          <span className={`ml-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 align-middle text-sm font-semibold ${state === "met" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
            {state === "met" ? "Đạt mục tiêu" : state === "missed" ? `Chưa đạt, thiếu ${goal.need - correct} câu` : `Chưa đủ câu để xét (mới có ${counted.length}/${goal.total})`}
          </span>
        )}
      </p>
      {goal && (
        <>
          <div className="relative mt-2 h-2 rounded-full bg-line" role="progressbar" aria-label={`Mục tiêu đúng ${goal.need}/${goal.total} câu`} aria-valuemin={0} aria-valuemax={goal.total} aria-valuenow={correct}>
            <span className={`absolute inset-y-0 left-0 rounded-full ${state === "met" ? "bg-emerald-600" : "bg-amber-500"}`} style={{ width: `${Math.min(100, (correct / goal.total) * 100)}%` }} />
            <span className="absolute -top-1 h-4 w-0.5 bg-ink-900" style={{ left: `${Math.min(99.5, (goal.need / goal.total) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-ink-500">Vạch đen là mục tiêu {goal.need} câu, tính theo lần làm đầu.</p>
        </>
      )}
      <div className="mt-3">
        <Dots states={results.map((r) => (r.flagged ? "flagged" : r.correct ? "right" : "wrong"))} current={shown} reach={reviewable ? results.length - 1 : -1} onPick={(i) => setShown(i === shown ? null : i)} />
        {reviewable && <p className="mt-1.5 text-xs text-ink-500">Bấm số để xem lại câu hỏi.</p>}
      </div>
      {picked?.review && (
        <div className="mt-3 rounded-lg border border-line p-4">
          <p className="text-sm font-semibold text-ink-500">
            Câu {shown! + 1} · {picked.topic}
          </p>
          <fieldset className="mt-1" disabled>
            <legend className="whitespace-pre-line font-semibold text-ink-900">{picked.review.stem}</legend>
            <Options name={`review-${picked.id}`} options={picked.review.options} choice={picked.choice} answerKey={picked.review.feedback.key} />
          </fieldset>
          <Explanation item={{ source: "" }} feedback={picked.review.feedback} evidence={picked.review.evidence?.loading ? undefined : picked.review.evidence} onOpen={setSource} />
        </div>
      )}
      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Kết quả theo chủ đề">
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
      {wrong > 0 && <p className="mt-3 text-sm text-ink-500">{wrong} câu sai {wrongNote}</p>}
      {state === "missed" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {reviewable && firstWrong >= 0 && (
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setShown(firstWrong)}>
              Xem {wrong} câu sai
            </button>
          )}
          {onReread && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={onReread}>
              Đọc lại tài liệu
            </button>
          )}
        </div>
      )}
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}
