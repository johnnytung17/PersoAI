"use client";

import { MapPin, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { QuestionFields, type QuestionDraft } from "@/components/study/QuestionFields";
import { apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";

type Row = { id: number; stem: string; options: string[]; key: number; topic: string | null; docTopic: string | null; place: { doc: string; pages: string } | null; placed: boolean; attempts: number; correct: number; lastCorrect: boolean | null };
const LETTERS = ["A", "B", "C", "D", "E"];
const PAGE = 20;

/** The student's own uploaded questions: see how they did on each, edit one, or delete one. `version` changes when the bank changes elsewhere. */
export function BankList({ course, version, chapters, onChanged }: { course: string; version: number; chapters: { name: string | null; n: number }[]; onChanged: () => void }) {
  const { tr } = useLang();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: number; draft: QuestionDraft; chapter: string } | null>(null);
  const [bulk, setBulk] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    const r = await apiOrError<{ items: Row[] }>(`/study/bank?course=${encodeURIComponent(course)}`);
    if (!r.data) return setError(r.error ?? tr("Chưa tải được danh sách.", "Could not load the list."));
    setError(null);
    setRows(r.data.items);
  }, [course]);
  useEffect(() => {
    void load();
  }, [load, version]);

  async function save() {
    if (!editing) return;
    setBusy(true);
    const r = await apiOrError(`/study/bank/${editing.id}`, { method: "PATCH", body: { ...editing.draft, chapter: editing.chapter } });
    setBusy(false);
    if (r.error) return setError(r.error);
    setEditing(null);
    setError(null);
    await load();
    onChanged();
  }

  async function setAll() {
    setBusy(true);
    const r = await apiOrError("/study/bank/chapter", { method: "POST", body: { course, chapterName: bulk } });
    setBusy(false);
    if (r.error) return setError(r.error);
    setBulk("");
    setError(null);
    await load();
    onChanged();
  }

  async function remove(row: Row) {
    const done = row.attempts ? tr(` Kết quả ${row.attempts} lần làm câu này cũng bị xoá.`, ` The results of ${row.attempts} attempts are deleted too.`) : "";
    if (!window.confirm(`${tr("Xoá câu", "Delete question")} “${row.stem.split("\n")[0].slice(0, 80)}”?${done}`)) return;
    setBusy(true);
    const r = await apiOrError(`/study/bank/${row.id}`, { method: "DELETE" });
    setBusy(false);
    if (r.error) return setError(r.error);
    if (editing?.id === row.id) setEditing(null);
    await load();
    onChanged();
  }

  if (!rows) return <p className="mt-3 text-sm text-ink-500">{error ?? tr("Đang tải…", "Loading…")}</p>;
  return (
    <div className="mt-3">
      {error && (
        <p className="mb-2 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
      <datalist id="bank-chapters">
        {chapters.filter((c) => c.name).map((c) => (
          <option key={c.name} value={c.name!} />
        ))}
      </datalist>
      {chapters.some((c) => c.name === null) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
          <span className="text-ink-700">{chapters.find((c) => c.name === null)!.n} {tr("câu chưa có chương. Đặt cùng một chương:", "questions have no chapter. Put them in one:")}</span>
          <input list="bank-chapters" type="text" maxLength={60} placeholder={tr("Ví dụ: Chương 2", "E.g. Chapter 2")} aria-label={tr("Tên chương cho các câu chưa có chương", "Chapter name for questions without one")} className="min-w-0 flex-1 basis-40 rounded-lg border border-slate-300 bg-white px-2 py-1" value={bulk} onChange={(e) => setBulk(e.target.value)} />
          <button type="button" className="btn-ghost px-3 py-1.5 text-sm" disabled={busy || !bulk.trim()} onClick={() => void setAll()}>
            {tr("Áp dụng", "Apply")}
          </button>
        </div>
      )}
      <ul className="divide-y divide-slate-200 border-t border-slate-200">
        {rows.slice(0, shown).map((r, i) => (
          <li key={r.id} className="py-3">
            {editing?.id === r.id ? (
              <div>
                <QuestionFields id={`bank-${r.id}`} label={tr(`câu ${i + 1}`, `question ${i + 1}`)} value={editing.draft} onChange={(draft) => setEditing({ ...editing, draft })} />
                <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-ink-700">{tr("Chương", "Chapter")}</span>
                  <input list="bank-chapters" type="text" maxLength={60} placeholder={tr("Chưa phân chương", "No chapter")} className="min-w-0 flex-1 basis-40 rounded-lg border border-slate-300 px-2 py-1" value={editing.chapter} onChange={(e) => setEditing({ ...editing, chapter: e.target.value })} />
                </label>
                <p className="mt-2 text-xs text-ink-500">{tr("Giải thích cũ (nếu có) sẽ bị bỏ khi bạn sửa nội dung.", "The old explanation (if any) is dropped when you edit the content.")}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn-primary px-3 py-1.5 text-sm" disabled={busy} onClick={() => void save()}>
                    {busy ? tr("Đang lưu…", "Saving…") : tr("Lưu", "Save")}
                  </button>
                  <button type="button" className="btn-ghost px-3 py-1.5 text-sm" disabled={busy} onClick={() => setEditing(null)}>
                    {tr("Huỷ", "Cancel")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <span className="w-6 shrink-0 pt-0.5 text-xs text-ink-500">{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-line break-words text-sm text-ink-900">{r.stem}</p>
                  <p className="mt-1 text-xs text-ink-500">
                    {r.topic && <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 font-medium text-ink-700">{r.topic}</span>}
                    {tr("Đáp án", "Answer")} {LETTERS[r.key]} · {r.options.length} {tr("lựa chọn", "options")} ·{" "}
                    {r.attempts === 0 ? tr("chưa làm", "not attempted") : tr(`đúng ${r.correct}/${r.attempts} lần${r.lastCorrect === false ? " · lần gần nhất sai" : ""}`, `${r.correct}/${r.attempts} correct${r.lastCorrect === false ? " · last one wrong" : ""}`)}
                  </p>
                  <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    {r.place ? (
                      <span className="min-w-0 break-words">
                        {r.docTopic && <span className="mr-1 font-medium text-ink-700">{r.docTopic} ·</span>}
                        {r.place.doc} · {r.place.pages.replace(/^tr\./, tr("trang ", "p. "))}
                      </span>
                    ) : (
                      <span>{r.placed ? tr("Chưa thấy trong tài liệu của môn", "Not found in the course materials") : tr("Chưa xếp vào tài liệu", "Not placed yet")}</span>
                    )}
                  </p>
                </div>
                <button type="button" className="shrink-0 rounded-lg p-1.5 text-ink-500 hover:bg-slate-100" aria-label={tr(`Sửa câu ${i + 1}`, `Edit question ${i + 1}`)} disabled={busy} onClick={() => setEditing({ id: r.id, chapter: r.topic ?? "", draft: { stem: r.stem, options: r.options, key: r.key } })}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="shrink-0 rounded-lg p-1.5 text-rose-700 hover:bg-rose-50" aria-label={tr(`Xoá câu ${i + 1}`, `Delete question ${i + 1}`)} disabled={busy} onClick={() => void remove(r)}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {rows.length > shown && (
        <button type="button" className="mt-2 text-sm text-indigo-600 hover:underline" onClick={() => setShown((n) => n + PAGE)}>
          {tr(`Xem thêm ${Math.min(PAGE, rows.length - shown)} câu`, `Show ${Math.min(PAGE, rows.length - shown)} more`)}
        </button>
      )}
    </div>
  );
}
