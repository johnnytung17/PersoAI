"use client";

import { Play, Upload } from "lucide-react";
import { useState } from "react";

import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

const COUNTS = ["5", "10", "20", "all", "custom"] as const;
const LABEL: Record<(typeof COUNTS)[number], Pair> = { "5": ["5 câu", "5 questions"], "10": ["10 câu", "10 questions"], "20": ["20 câu", "20 questions"], all: ["Tất cả", "All"], custom: ["Nhập số", "Custom"] };

/** Practice from the questions the student uploaded: how many, which chapter, then one primary button. */
export function BankPractice({
  provided,
  chapters,
  practicing,
  disabled,
  onPractice,
  onManage,
}: {
  provided: number;
  chapters: { name: string | null; n: number }[];
  practicing: boolean;
  disabled: boolean;
  onPractice: (count: number | "all", chapter?: string) => Promise<string | null>;
  onManage: () => void;
}) {
  const { tr } = useLang();
  const [count, setCount] = useState<(typeof COUNTS)[number]>("5");
  const [custom, setCustom] = useState("15");
  const [chapter, setChapter] = useState("all"); // "all", "none" (no chapter) or a chapter name
  const [error, setError] = useState<string | null>(null);

  if (provided === 0)
    return (
      <div className="mt-4 rounded-lg border border-dashed border-line-strong bg-slate-50 px-4 py-6 text-center">
        <p className="text-sm text-ink-700">{tr("Bạn chưa tải câu hỏi nào cho môn này. Câu của bạn được dùng trước trong bài cuối buổi.", "You have not uploaded questions for this course. Yours are used first in end-of-session quizzes.")}</p>
        <button type="button" className="btn-secondary mt-3 px-3 py-1.5" onClick={onManage}>
          <Upload className="h-4 w-4" aria-hidden />
          {tr("Tải bộ câu hỏi", "Upload questions")}
        </button>
      </div>
    );

  const hasChapters = chapters.length > 1 || (chapters.length === 1 && chapters[0].name !== null);

  async function start() {
    setError(null);
    const n = count === "custom" ? Number(custom) : count === "all" ? "all" : Number(count);
    if (n !== "all" && (!Number.isInteger(n) || n < 1 || n > 200)) return setError(tr("Số câu phải là số nguyên từ 1 đến 200.", "The number must be a whole number from 1 to 200."));
    const stillThere = chapter === "all" || chapters.some((c) => (c.name ?? "none") === chapter);
    setError(await onPractice(n, !stillThere || chapter === "all" ? undefined : chapter === "none" ? "" : chapter));
  }

  return (
    <div className="mt-4">
      <p className="text-sm text-ink-500">{tr(`${provided} câu của bạn. Câu chưa làm được lấy trước, rồi đến câu lần gần nhất làm sai.`, `${provided} questions of yours. Unanswered ones come first, then those last answered wrong.`)}</p>
      <div role="group" aria-label={tr("Số câu luyện", "Questions per set")} className="mt-3 flex flex-wrap gap-2">
        {COUNTS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={count === c}
            disabled={disabled}
            onClick={() => setCount(c)}
            className={`focus-ring rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${count === c ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"}`}
          >
            {tr(...LABEL[c])}
          </button>
        ))}
      </div>
      {count === "custom" && (
        <div className="mt-3">
          <label className="text-sm text-ink-700" htmlFor="practice-custom">
            {tr("Số câu muốn luyện (1–200)", "How many questions (1–200)")}
          </label>
          <input id="practice-custom" type="number" inputMode="numeric" min={1} max={200} className="field mt-1 w-28" value={custom} onChange={(e) => setCustom(e.target.value)} />
        </div>
      )}
      {hasChapters && (
        <div className="mt-3">
          <label className="text-sm text-ink-700" htmlFor="practice-chapter">
            {tr("Chương", "Chapter")}
          </label>
          <select id="practice-chapter" className="field mt-1" value={chapter} onChange={(e) => setChapter(e.target.value)}>
            <option value="all">{tr("Tất cả chương", "All chapters")} ({provided})</option>
            {chapters.map((c) => (
              <option key={c.name ?? "none"} value={c.name ?? "none"}>
                {c.name ?? tr("Chưa phân chương", "No chapter")} ({c.n})
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className="btn-primary" disabled={disabled || practicing} onClick={() => void start()}>
          <Play className="h-4 w-4" aria-hidden />
          {practicing ? tr("Đang chuẩn bị…", "Preparing…") : tr("Luyện ngay", "Practise now")}
        </button>
        <span className="text-xs text-ink-500">{tr("Câu làm sai được nhắc lại sau 1, 3, 7, 16 ngày.", "Wrong answers come back after 1, 3, 7 and 16 days.")}</span>
      </div>
      {error && (
        <p className="mt-2 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
