"use client";

import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";
import type { ProfileField } from "@/lib/mock";
import { PROFILE_TEXT } from "@/lib/profileText";
import type { ProfileIssue } from "./ProfileIssues";

type Answers = Record<string, string>;

/** The empty profile fields, one question at a time. Answers are saved together, as one profile version, when the student finishes or leaves. */
export function FieldFlow({ keys, fields, onClose, onSave }: { keys: string[]; fields: ProfileField[]; onClose: () => void; onSave: (answers: Answers) => Promise<void> }) {
  const { tr } = useLang();
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const key = keys[at];
  const text = PROFILE_TEXT[key];
  const last = at === keys.length - 1;

  useEffect(() => {
    if (at > 0) body.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [at]);

  async function finish(all: Answers) {
    if (Object.keys(all).length) {
      setBusy(true);
      await onSave(all);
    }
    onClose();
  }

  function step(all: Answers) {
    if (last) return void finish(all);
    setAt(at + 1);
    setDraft("");
    setError(null);
  }

  async function saveAnswer() {
    const value = draft.trim();
    if (!value || busy) return;
    const all = { ...answers, [key]: value };
    setBusy(true);
    // The same rules as when the profile is saved, so a wrong answer is caught while its question is still open.
    const { data } = await apiOrError<{ issues: ProfileIssue[] }>("/profile/check", { method: "POST", body: { fields: fields.map((f) => ({ key: f.key, value: all[f.key] ?? f.value })) } });
    setBusy(false);
    const wrong = data?.issues.find((i) => i.key === key && i.level === "error");
    if (wrong) return setError(wrong.message);
    setAnswers(all);
    step(all);
  }

  return (
    <Modal
      open
      fill
      onClose={() => !busy && void finish(answers)}
      title={tr(...text.question)}
      description={tr(...text.hint)}
      top={
        <div className="flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={tr("Tiến độ", "Progress")} aria-valuemin={0} aria-valuemax={keys.length} aria-valuenow={at + 1}>
            <div className="h-full rounded-full bg-indigo-600 transition-[width]" style={{ width: `${((at + 1) / keys.length) * 100}%` }} />
          </div>
          <span className="text-sm text-ink-500">
            {at + 1}/{keys.length}
          </span>
        </div>
      }
      footer={
        <div className="flex w-full gap-2 sm:justify-end">
          <button type="button" className="btn min-h-[44px] border border-line-strong text-ink-700 hover:border-ink-500" disabled={busy} onClick={() => step(answers)}>
            {tr("Bỏ qua", "Skip")}
          </button>
          <button type="submit" form="field-flow" className="btn-primary min-h-[44px] flex-1 sm:flex-none" disabled={busy || !draft.trim()}>
            {busy ? tr("Đang lưu…", "Saving…") : last ? tr("Lưu và xong", "Save and finish") : tr("Lưu và tiếp", "Save and continue")}
          </button>
        </div>
      }
    >
      <form
        id="field-flow"
        onSubmit={(e) => {
          e.preventDefault();
          void saveAnswer();
        }}
      >
        <div ref={body}>
          {text.choices && (
            <div className="mb-5 space-y-2.5" role="group" aria-label={tr(...text.question)}>
              {text.choices.map((c, i) => (
                <button
                  key={c.value}
                  type="button"
                  data-autofocus={i === 0 ? true : undefined}
                  aria-pressed={draft === c.value}
                  onClick={() => {
                    setDraft(c.value);
                    setError(null);
                  }}
                  className={`focus-ring block min-h-[48px] w-full rounded-lg border px-4 py-2.5 text-left text-[15px] font-semibold text-ink-900 ${draft === c.value ? "border-indigo-600 bg-indigo-50" : "border-line-strong hover:border-ink-500"}`}
                >
                  {tr(...c.text)}
                </button>
              ))}
            </div>
          )}
          <label htmlFor="flow-answer" className="block text-sm text-ink-700">
            {text.choices ? tr("Hoặc tự viết", "Or write your own") : tr("Câu trả lời của bạn", "Your answer")}
            {text.unit && ` (${tr(...text.unit)})`}
          </label>
          <input
            id="flow-answer"
            value={draft}
            maxLength={300}
            inputMode={text.unit ? "numeric" : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            placeholder={tr(...text.placeholder)}
            aria-invalid={error !== null}
            aria-describedby={error ? "flow-error" : undefined}
            className="field mt-1.5 min-h-[48px] text-base"
          />
          {error && (
            <p id="flow-error" role="alert" className="mt-2 text-sm text-rose-700">
              {error}
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
}
