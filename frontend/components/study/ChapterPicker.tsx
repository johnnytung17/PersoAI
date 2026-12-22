"use client";

export type ChapterChoice = { mode: "number" | "name" | "none"; name: string };

/** How new questions are grouped into chapters: from the question number ("2.5" → Chương 2), one name typed by the student, or not at all. */
export function ChapterPicker({ value, onChange, disabled }: { value: ChapterChoice; onChange: (v: ChapterChoice) => void; disabled?: boolean }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="chapter-mode" className="font-medium text-ink-900">
        Phân chương
      </label>
      <select id="chapter-mode" className="rounded-lg border border-slate-300 bg-white px-2 py-1.5" disabled={disabled} value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ChapterChoice["mode"] })}>
        <option value="none">Không phân chương</option>
        <option value="number">Lấy từ số câu (2.5 → Chương 2)</option>
        <option value="name">Tự đặt tên chương</option>
      </select>
      {value.mode === "name" && (
        <>
          <label className="sr-only" htmlFor="chapter-name">
            Tên chương
          </label>
          <input id="chapter-name" type="text" maxLength={60} placeholder="Ví dụ: Chương 2" className="min-w-0 flex-1 basis-40 rounded-lg border border-slate-300 px-2 py-1.5" disabled={disabled} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
        </>
      )}
      {value.mode === "number" && <span className="text-xs text-ink-500">Câu không có số dạng “2.5” sẽ chưa có chương.</span>}
    </div>
  );
}

export const chapterBody = (c: ChapterChoice) => ({ chapterMode: c.mode, ...(c.mode === "name" ? { chapterName: c.name } : {}) });
