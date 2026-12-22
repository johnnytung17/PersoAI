"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { QuestionFields, type QuestionDraft } from "@/components/study/QuestionFields";
import { apiOrError } from "@/lib/api";

type Row = { id: number; stem: string; options: string[]; key: number; topic: string | null; attempts: number; correct: number; lastCorrect: boolean | null };
const LETTERS = ["A", "B", "C", "D", "E"];
const PAGE = 20;

/** The student's own uploaded questions: see how they did on each, edit one, or delete one. `version` changes when the bank changes elsewhere. */
export function BankList({ course, version, onChanged }: { course: string; version: number; onChanged: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: number; draft: QuestionDraft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    const r = await apiOrError<{ items: Row[] }>(`/study/bank?course=${encodeURIComponent(course)}`);
    if (!r.data) return setError(r.error ?? "Chưa tải được danh sách.");
    setError(null);
    setRows(r.data.items);
  }, [course]);
  useEffect(() => {
    void load();
  }, [load, version]);

  async function save() {
    if (!editing) return;
    setBusy(true);
    const r = await apiOrError(`/study/bank/${editing.id}`, { method: "PATCH", body: editing.draft });
    setBusy(false);
    if (r.error) return setError(r.error);
    setEditing(null);
    setError(null);
    await load();
  }

  async function remove(row: Row) {
    const done = row.attempts ? ` Kết quả ${row.attempts} lần làm câu này cũng bị xoá.` : "";
    if (!window.confirm(`Xoá câu “${row.stem.split("\n")[0].slice(0, 80)}”?${done}`)) return;
    setBusy(true);
    const r = await apiOrError(`/study/bank/${row.id}`, { method: "DELETE" });
    setBusy(false);
    if (r.error) return setError(r.error);
    if (editing?.id === row.id) setEditing(null);
    await load();
    onChanged();
  }

  if (!rows) return <p className="mt-3 text-sm text-ink-500">{error ?? "Đang tải…"}</p>;
  return (
    <div className="mt-3">
      {error && (
        <p className="mb-2 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
      <ul className="divide-y divide-slate-200 border-t border-slate-200">
        {rows.slice(0, shown).map((r, i) => (
          <li key={r.id} className="py-3">
            {editing?.id === r.id ? (
              <div>
                <QuestionFields id={`bank-${r.id}`} label={`câu ${i + 1}`} value={editing.draft} onChange={(draft) => setEditing({ id: r.id, draft })} />
                <p className="mt-2 text-xs text-ink-500">Giải thích cũ (nếu có) sẽ bị bỏ khi bạn sửa nội dung.</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn-primary px-3 py-1.5 text-sm" disabled={busy} onClick={() => void save()}>
                    {busy ? "Đang lưu…" : "Lưu"}
                  </button>
                  <button type="button" className="btn-ghost px-3 py-1.5 text-sm" disabled={busy} onClick={() => setEditing(null)}>
                    Huỷ
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3">
                <span className="w-6 shrink-0 pt-0.5 text-xs text-ink-500">{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-line break-words text-sm text-ink-900">{r.stem}</p>
                  <p className="mt-1 text-xs text-ink-500">
                    Đáp án {LETTERS[r.key]} · {r.options.length} lựa chọn ·{" "}
                    {r.attempts === 0 ? "chưa làm" : `đúng ${r.correct}/${r.attempts} lần${r.lastCorrect === false ? " · lần gần nhất sai" : ""}`}
                  </p>
                </div>
                <button type="button" className="shrink-0 rounded-lg p-1.5 text-ink-500 hover:bg-slate-100" aria-label={`Sửa câu ${i + 1}`} disabled={busy} onClick={() => setEditing({ id: r.id, draft: { stem: r.stem, options: r.options, key: r.key } })}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="shrink-0 rounded-lg p-1.5 text-rose-700 hover:bg-rose-50" aria-label={`Xoá câu ${i + 1}`} disabled={busy} onClick={() => void remove(r)}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {rows.length > shown && (
        <button type="button" className="mt-2 text-sm text-indigo-600 hover:underline" onClick={() => setShown((n) => n + PAGE)}>
          Xem thêm {Math.min(PAGE, rows.length - shown)} câu
        </button>
      )}
    </div>
  );
}
