"use client";

import { BadgeCheck, Check, CircleHelp, PenLine, ScanText, X } from "lucide-react";
import { useState } from "react";
import type { ProfileField, Provenance } from "@/lib/mock";

import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";
import { PROFILE_TEXT, profileValue } from "@/lib/profileText";

// Origin of each profile field (ONB-05): typed, extracted, confirmed.
export const PROVENANCE_TEXT: Record<Provenance, Pair> = { "Đã xác nhận": ["Đã xác nhận", "Confirmed"], "Trích xuất": ["Trích xuất", "Extracted"], "Tự nhập": ["Tự nhập", "Typed"] };

export const provStyle: Record<Provenance, { cls: string; icon: React.ReactNode }> = {
  "Đã xác nhận": { cls: "bg-emerald-50 text-emerald-700", icon: <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> },
  "Trích xuất": { cls: "bg-indigo-50 text-indigo-700", icon: <ScanText className="h-3.5 w-3.5" aria-hidden /> },
  "Tự nhập": { cls: "bg-amber-50 text-amber-800", icon: <PenLine className="h-3.5 w-3.5" aria-hidden /> },
};

export function ProvenanceLegend() {
  const { tr } = useLang();
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
      <span className="font-semibold">{tr("Nguồn gốc:", "Source:")}</span>
      {(Object.keys(provStyle) as Provenance[]).map((p) => (
        <span key={p} className={`pill ${provStyle[p].cls}`}>
          {provStyle[p].icon}
          {tr(...PROVENANCE_TEXT[p])}
        </span>
      ))}
    </div>
  );
}

/** `onDraft` gets what is typed but not saved yet (null when there is nothing), so a form around it can keep it. */
export function FieldRow({ field, onChange, onDraft }: { field: ProfileField; onChange: (value: string) => void; onDraft?: (value: string | null) => void }) {
  const { tr } = useLang();
  const [editing, setEditing] = useState(false);
  const shown = field.value ? tr(...profileValue(field.key, field.value)) : "";
  const label = PROFILE_TEXT[field.key] ? tr(...PROFILE_TEXT[field.key].label) : field.label;
  const [draft, setDraft] = useState("");
  const inputId = `pf-${field.key}`;

  function save() {
    if (!draft.trim()) return;
    onDraft?.(null);
    if (draft.trim() !== shown) onChange(draft.trim());
    setEditing(false);
  }

  return (
    <div className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:gap-4">
      <dt className="pt-1 text-sm font-semibold text-ink-500 sm:w-60 sm:shrink-0">
        <label htmlFor={inputId}>{label}</label>
      </dt>
      <dd className="min-w-0 flex-1">
        {editing || (!field.value && field.question) ? (
          <div className="space-y-2">
            {!field.value && field.question && (
              <p className="flex items-start gap-2 text-sm text-ink-700">
                <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                <span>
                  <span className="font-semibold">{tr("PersoAI hỏi lại: ", "PersoAI asks: ")}</span>
                  {field.question}
                </span>
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id={inputId}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  const typed = e.target.value.trim();
                  onDraft?.(typed && typed !== shown ? typed : null);
                }}
                onKeyDown={(e) => e.key === "Enter" && save()}
                placeholder={tr("Nhập câu trả lời…", "Type your answer…")}
                className="field min-w-0 flex-1 py-2"
              />
              <div className="flex gap-2">
                <button type="button" className="btn-primary px-3 py-2" onClick={save} disabled={!draft.trim()}>
                  <Check className="h-4 w-4" aria-hidden />
                  {tr("Lưu", "Save")}
                </button>
                {editing && (
                  <button
                    type="button"
                    className="btn-ghost px-3 py-2"
                    onClick={() => {
                      onDraft?.(null);
                      setEditing(false);
                    }}
                  >
                    <X className="h-4 w-4" aria-hidden />
                    {tr("Huỷ", "Cancel")}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span id={inputId} className="text-[15px] font-semibold text-ink-900">
              {shown}
            </span>
            <span className="flex items-center gap-2">
              {field.source && (
                <span className={`pill ${provStyle[field.source].cls}`}>
                  {provStyle[field.source].icon}
                  <span className="sr-only">{tr("Nguồn gốc:", "Source:")} </span>
                  {tr(...PROVENANCE_TEXT[field.source])}
                </span>
              )}
              <button
                type="button"
                className="focus-ring rounded px-2 py-1 text-sm font-semibold text-indigo-600 hover:bg-indigo-50"
                onClick={() => {
                  setDraft(shown);
                  setEditing(true);
                }}
                aria-label={tr(`Sửa ${label}`, `Edit ${label}`)}
              >
                {tr("Sửa", "Edit")}
              </button>
            </span>
          </div>
        )}
      </dd>
    </div>
  );
}
