"use client";

import { useLang } from "@/lib/i18n";
export type ChapterChoice = { mode: "number" | "name" | "none"; name: string };

/** How new questions are grouped into chapters: from the question number ("2.5" → Chương 2), one name typed by the student, or not at all. */
export function ChapterPicker({ value, onChange, disabled }: { value: ChapterChoice; onChange: (v: ChapterChoice) => void; disabled?: boolean }) {
  const { tr } = useLang();
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="chapter-mode" className="font-medium text-ink-900">
        {tr("Phân chương", "Chapters")}
      </label>
      <select id="chapter-mode" className="rounded-lg border border-slate-300 bg-white px-2 py-1.5" disabled={disabled} value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ChapterChoice["mode"] })}>
        <option value="none">{tr("Không phân chương", "No chapters")}</option>
        <option value="number">{tr("Lấy từ số câu (2.5 → Chương 2)", "From question numbers (2.5 → Chapter 2)")}</option>
        <option value="name">{tr("Tự đặt tên chương", "Name it myself")}</option>
      </select>
      {value.mode === "name" && (
        <>
          <label className="sr-only" htmlFor="chapter-name">
            {tr("Tên chương", "Chapter name")}
          </label>
          <input id="chapter-name" type="text" maxLength={60} placeholder={tr("Ví dụ: Chương 2", "E.g. Chapter 2")} className="min-w-0 flex-1 basis-40 rounded-lg border border-slate-300 px-2 py-1.5" disabled={disabled} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
        </>
      )}
      {value.mode === "number" && <span className="text-xs text-ink-500">{tr("Câu không có số dạng “2.5” sẽ chưa có chương.", "Questions without a number like “2.5” get no chapter.")}</span>}
    </div>
  );
}

export const chapterBody = (c: ChapterChoice) => ({ chapterMode: c.mode, ...(c.mode === "name" ? { chapterName: c.name } : {}) });
