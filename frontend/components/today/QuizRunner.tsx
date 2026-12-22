"use client";

import { CheckCircle2, Flag, Lightbulb, XCircle } from "lucide-react";
import { useState } from "react";
import { SourceModal, type SourceRef } from "@/components/ui/SourceModal";
import { apiOrError } from "@/lib/api";
import type { QuizItem } from "@/lib/mock";

export type QuizResult = { id: string; topic: string; correct: boolean; flagged: boolean; choice: number; hintUsed: boolean };
type Feedback = { choice: number; correct: boolean; key: number; whyCorrect: string; whyWrong: string | null; locked?: boolean; source?: SourceRef | null };

/** Sample items carry their key and are graded here; real items are graded by the server, which locks the first answer. */
async function grade(item: QuizItem, choice: number): Promise<{ data: Feedback | null; error: string | null }> {
  if (item.key !== undefined) {
    const wrongIdx = choice === item.key ? -1 : choice < item.key ? choice : choice - 1;
    return { data: { choice, correct: choice === item.key, key: item.key, whyCorrect: item.whyCorrect ?? "", whyWrong: wrongIdx >= 0 ? item.whyWrong?.[wrongIdx] ?? null : null }, error: null };
  }
  const { data, error } = await apiOrError<Feedback>("/quiz/check", { method: "POST", body: { itemId: Number(item.id), choice } });
  return { data, error };
}

// One question at a time; hint before answering; graded by the stored key; explanation ≤ 80 words with a source (SES-05, SES-10).
export function QuizRunner({
  items,
  onFinish,
  finishLabel = "Xem kết quả",
}: {
  items: (QuizItem & { wrongCount?: number })[];
  onFinish: (results: QuizResult[]) => void;
  finishLabel?: string;
}) {
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [hint, setHint] = useState(false);
  const [flagged, setFlagged] = useState(false);
  const [results, setResults] = useState<QuizResult[]>([]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  const item = items[index];
  const correct = feedback?.correct ?? false;

  async function submit() {
    if (choice === null || busy) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await grade(item, choice);
    setBusy(false);
    if (!data) return setError(err ?? "Chưa chấm được câu này. Bạn thử lại nhé.");
    // The server keeps the first answer of the day; show that one if it differs from the current pick.
    setChoice(data.choice);
    setFeedback(data);
    setAnswered(true);
    setResults((r) => [...r, { id: item.id, topic: item.topic, correct: data.correct, flagged: false, choice: data.choice, hintUsed: hint }]);
  }

  function next() {
    // A reported question is dropped for good (own AI questions only; the server refuses any other). Sample items have no server row.
    if (flagged && item.key === undefined) void apiOrError("/study/flag", { method: "POST", body: { itemId: Number(item.id) } });
    const updated = results.map((r) => (r.id === item.id ? { ...r, flagged } : r));
    if (index === items.length - 1) return onFinish(updated);
    setResults(updated);
    setIndex((i) => i + 1);
    setChoice(null);
    setAnswered(false);
    setFeedback(null);
    setHint(false);
    setFlagged(false);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink-500">
          Câu {index + 1}/{items.length} · {item.topic}
          {item.wrongCount ? <span className="ml-2 text-rose-700">sai {item.wrongCount} lần</span> : null}
        </p>
        {item.generated && <span className="pill bg-amber-50 text-amber-800">AI tạo – chưa duyệt</span>}
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className="h-full bg-indigo-600 transition-all" style={{ width: `${((index + (answered ? 1 : 0)) / items.length) * 100}%` }} />
      </div>

      <fieldset className="mt-5" disabled={answered}>
        <legend className="whitespace-pre-line text-lg font-semibold text-ink-900">{item.stem}</legend>
        <div className="mt-4 space-y-2">
          {item.options.map((o, i) => {
            const isKey = answered && i === feedback?.key;
            const isWrongPick = answered && i === choice && i !== feedback?.key;
            return (
              <label
                key={i}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-[15px] transition-colors focus-within:ring-2 focus-within:ring-indigo-600 ${
                  isKey
                    ? "border-emerald-600 bg-emerald-50"
                    : isWrongPick
                      ? "border-rose-600 bg-rose-50"
                      : choice === i
                        ? "border-indigo-600 bg-indigo-50"
                        : "border-line-strong hover:border-ink-500"
                } ${answered ? "cursor-default" : ""}`}
              >
                <input type="radio" name={`q-${item.id}`} checked={choice === i} onChange={() => setChoice(i)} className="mt-1 h-4 w-4 accent-indigo-600" />
                <span className="flex-1 text-ink-900">{o}</span>
                {isKey && <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label="Đáp án đúng" />}
                {isWrongPick && <XCircle className="h-5 w-5 shrink-0 text-rose-600" aria-label="Lựa chọn sai" />}
              </label>
            );
          })}
        </div>
      </fieldset>

      {!answered && hint && (
        <p className="mt-4 flex gap-2 rounded-lg bg-indigo-50 px-4 py-3 text-sm text-ink-900">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
          {item.hint}
        </p>
      )}

      {answered && (
        <div className={`mt-4 rounded-lg border-l-4 px-4 py-3 text-sm ${correct ? "border-emerald-600 bg-emerald-50" : "border-rose-600 bg-rose-50"}`} role="status">
          <p className="font-semibold text-ink-900">{correct ? "Đúng" : "Chưa đúng"}</p>
          <p className="mt-1 text-ink-700">
            <span className="font-semibold">Vì sao đúng: </span>
            {feedback?.whyCorrect}
          </p>
          {!correct && feedback?.whyWrong && (
            <p className="mt-1 text-ink-700">
              <span className="font-semibold">Vì sao lựa chọn của bạn sai: </span>
              {feedback.whyWrong}
            </p>
          )}
          {feedback?.locked && <p className="mt-1 text-xs text-ink-500">Câu này đã được trả lời trước đó hôm nay; hệ thống giữ câu trả lời đầu tiên.</p>}
          {feedback?.source ? (
            <div className="mt-2 border-t border-line pt-2">
              <p className="text-xs text-ink-500">Trích từ tài liệu</p>
              <p className="mt-0.5 italic text-ink-700">“{feedback.source.quote}”</p>
              <button type="button" className="focus-ring mt-1 rounded text-left text-xs font-semibold text-indigo-700 hover:underline" onClick={() => setSource(feedback.source!)}>
                Xem {item.source}
              </button>
            </div>
          ) : (
            <p className="mt-2 text-xs text-ink-500">
              Đọc lại: <span className="font-semibold text-indigo-700">{item.source}</span>
            </p>
          )}
        </div>
      )}

      {error && (
        <p className="mt-4 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {!answered ? (
          <>
            <button type="button" className="btn-primary" disabled={choice === null || busy} onClick={submit}>
              {busy ? "Đang chấm…" : "Trả lời"}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setHint(true)} disabled={hint}>
              <Lightbulb className="h-4 w-4" aria-hidden />
              Gợi ý
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-primary" onClick={next} data-autofocus>
              {index === items.length - 1 ? finishLabel : "Câu tiếp"}
            </button>
            {item.generated && (
              <button type="button" className="btn-ghost text-ink-500" aria-pressed={flagged} onClick={() => setFlagged((f) => !f)}>
                <Flag className="h-4 w-4" aria-hidden />
                {flagged ? "Đã báo lỗi · không tính điểm" : "Báo lỗi câu này"}
              </button>
            )}
          </>
        )}
      </div>
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}

/** Summary "correct X/Y" by topic; questions reported as faulty are not counted (SES-04, SES-09). */
export function QuizSummary({ results, wrongNote = "được đưa vào hàng đợi làm lại, hỏi lại trước buổi học kế tiếp của môn này." }: { results: QuizResult[]; wrongNote?: string }) {
  const counted = results.filter((r) => !r.flagged);
  const topics = Array.from(new Set(counted.map((r) => r.topic)));
  const wrong = counted.filter((r) => !r.correct).length;
  return (
    <div>
      <p className="text-lg font-semibold text-ink-900">
        Đúng {counted.filter((r) => r.correct).length}/{counted.length}
      </p>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
        {topics.map((t) => {
          const rs = counted.filter((r) => r.topic === t);
          return (
            <li key={t} className="flex items-center justify-between px-4 py-2.5 text-sm">
              <span className="text-ink-700">{t}</span>
              <span className="font-semibold text-ink-900">
                đúng {rs.filter((r) => r.correct).length}/{rs.length}
              </span>
            </li>
          );
        })}
      </ul>
      {wrong > 0 && <p className="mt-3 text-sm text-ink-500">{wrong} câu sai {wrongNote}</p>}
    </div>
  );
}
