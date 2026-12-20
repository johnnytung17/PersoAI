"use client";

import { ArrowLeft, ArrowRight, Check, Loader2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SurveyGuide } from "@/components/onboarding/SurveyGuide";
import { FieldRow, ProvenanceLegend } from "@/components/profile/FieldRow";
import { useToast } from "@/components/ui/Toast";
import { apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { profileMaxChars, profileSampleText, type ProfileField } from "@/lib/mock";

const STEPS = ["Kể về việc học", "Kiểm tra hồ sơ", "Câu hỏi bổ sung", "Xác nhận"];

// Survey (UC-02, ONB-01..06): narrative → LLM extracts 12 fields → ≤ 3 follow-up questions → saved only after confirmation.
export function SurveyView() {
  const toast = useToast();
  const { setup, complete } = useDemo();
  const [step, setStep] = useState(0);
  const [text, setText] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // Courses Claude found in the narrative: only suggestions; the checked ones are created when the profile is confirmed.
  const [suggested, setSuggested] = useState<{ name: string; on: boolean }[]>([]);
  const [added, setAdded] = useState<string[]>([]);

  const textRef = useRef<HTMLTextAreaElement>(null);

  // Adds a starter sentence on a new line and puts the cursor at its first "…" so the student can type straight away.
  function insertStarter(starter: string) {
    const base = text && !text.endsWith("\n") ? `${text}\n` : text;
    const next = (base + starter).slice(0, profileMaxChars);
    const cursor = Math.min(base.length + Math.max(starter.indexOf("…"), 0), next.length);
    setText(next);
    window.setTimeout(() => {
      textRef.current?.focus();
      textRef.current?.setSelectionRange(cursor, cursor + (starter.includes("…") ? 1 : 0));
    }, 0);
  }

  const missing = fields.filter((f) => !f.value);
  // ONB-02 / ONB-06: the server checks type, range and contradictions (e.g. budget larger than free time) of the values on screen.
  const [issues, setIssues] = useState<{ key: string; level: "error" | "warning"; message: string }[]>([]);
  useEffect(() => {
    if (!fields.length) return;
    const t = window.setTimeout(async () => {
      const { data } = await apiOrError<{ issues: typeof issues }>("/profile/check", { method: "POST", body: { fields: fields.map((f) => ({ key: f.key, value: f.value })) } });
      if (data) setIssues(data.issues);
    }, 300);
    return () => window.clearTimeout(t);
  }, [fields]);
  const labelOf = (key: string) => fields.find((f) => f.key === key)?.label ?? key;
  const issueBox =
    issues.length > 0 ? (
      <ul className="mt-3 space-y-1.5 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-2.5 text-sm text-ink-900" role="status">
        {issues.map((i) => (
          <li key={`${i.key}-${i.message}`}>
            <span className="font-semibold">{labelOf(i.key)}:</span> {i.message}
            {i.level === "error" ? " Hãy sửa trường này." : " Bạn kiểm tra lại nhé."}
          </li>
        ))}
      </ul>
    ) : null;

  // Sends the narrative to NestJS → ai-service → Claude. No sample-data fallback: if it fails the student sees why and can retry.
  async function extract() {
    setExtracting(true);
    const { data, error } = await apiOrError<{ fields: ProfileField[]; courses?: string[] }>("/profile/extract", { method: "POST", body: { text } });
    setExtracting(false);
    if (!data) return toast.show(error ?? "Không trích được hồ sơ. Bạn thử lại nhé.");
    setFields(data.fields);
    setSuggested((data.courses ?? []).map((name) => ({ name, on: true })));
    setStep(1);
  }

  function update(key: string, value: string) {
    setFields((fs) => fs.map((f) => (f.key === key ? { ...f, value, source: "Tự nhập" } : f)));
  }

  // The profile is written to the database only here, after the student confirms (ONB-05); each confirmation is a new version.
  async function confirm() {
    setSaving(true);
    const { data, error } = await apiOrError<{ version: number }>("/profile", { method: "POST", body: { sourceText: text, fields } });
    setSaving(false);
    if (!data) return toast.show(error ?? "Không lưu được hồ sơ. Bạn thử lại nhé.");
    setFields((fs) => fs.map((f) => (f.value ? { ...f, source: f.source === "Tự nhập" ? "Tự nhập" : "Đã xác nhận" } : f)));
    setSaved(true);
    complete("survey");
    // Create the ticked courses; "already exists" (400) just means it is there already.
    const created: string[] = [];
    for (const s of suggested.filter((x) => x.on)) {
      const r = await apiOrError("/courses", { method: "POST", body: { name: s.name } });
      if (r.data || r.status === 400) created.push(s.name);
    }
    setAdded(created);
    toast.show(`Đã lưu hồ sơ phiên bản ${data.version}${created.length ? ` và thêm ${created.length} môn học` : ""}`);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <ol className="mb-8 grid grid-cols-4 gap-2" aria-label="Các bước khảo sát">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined}>
            <span className={`block h-1 rounded-full ${i <= step ? "bg-indigo-600" : "bg-slate-200"}`} aria-hidden />
            <span className={`mt-2 hidden text-sm font-semibold sm:block ${i === step ? "text-indigo-700" : i < step ? "text-ink-900" : "text-ink-400"}`}>
              {i + 1}. {label}
            </span>
          </li>
        ))}
      </ol>
      {/* Narrow screen: a single line with the current step label instead of 4 labels that wrap. */}
      <p className="-mt-6 mb-8 text-sm font-semibold text-indigo-700 sm:hidden">
        Bước {step + 1}/{STEPS.length} · {STEPS[step]}
      </p>

      {step === 0 && (
        <section aria-labelledby="s0">
          <h2 id="s0" className="text-xl font-semibold text-ink-900">
            Hãy kể ngắn về việc học của bạn
          </h2>
          <p className="mt-1 text-[15px] text-ink-500">Viết tự nhiên. PersoAI chỉ gửi đoạn này để trích hồ sơ; trường nào chưa rõ sẽ để trống và hỏi lại, không đoán.</p>
          <SurveyGuide onInsert={insertStarter} />
          <label htmlFor="survey-text" className="sr-only">
            Lời kể
          </label>
          <textarea
            id="survey-text"
            rows={7}
            maxLength={profileMaxChars}
            value={text}
            ref={textRef}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ví dụ: Mình là sinh viên năm 3 ngành Công nghệ thông tin, kỳ này học Cơ sở dữ liệu…"
            className="field mt-4 resize-y text-[15px] leading-6"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-ink-500" aria-live="polite">
              {text.length.toLocaleString("vi-VN")}/{profileMaxChars.toLocaleString("vi-VN")} ký tự
              {!text && (
                <button type="button" className="focus-ring ml-3 rounded font-semibold text-indigo-600 hover:underline" onClick={() => setText(profileSampleText)}>
                  Dùng ví dụ mẫu
                </button>
              )}
            </span>
            <button type="button" className="btn-primary" onClick={extract} disabled={!text.trim() || extracting}>
              {extracting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Wand2 className="h-4 w-4" aria-hidden />}
              {extracting ? "Đang trích hồ sơ…" : "Trích hồ sơ"}
            </button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section aria-labelledby="s1">
          <h2 id="s1" className="text-xl font-semibold text-ink-900">
            Kiểm tra 12 trường hồ sơ
          </h2>
          <p className="mt-1 text-[15px] text-ink-500">Sửa trường nào chưa đúng. Hồ sơ chỉ được lưu khi bạn xác nhận ở bước cuối.</p>
          <div className="mt-4">
            <ProvenanceLegend />
          </div>
          {issueBox}
          <dl className="card mt-4 divide-y divide-line">
            {fields.filter((f) => f.value).map((f) => (
              <FieldRow key={`${f.key}-${f.value}`} field={f} onChange={(v) => update(f.key, v)} />
            ))}
          </dl>
        </section>
      )}

      {step === 2 && (
        <section aria-labelledby="s2">
          <h2 id="s2" className="text-xl font-semibold text-ink-900">
            {missing.length > 0 ? `${missing.length} câu hỏi bổ sung` : "Không còn trường trống"}
          </h2>
          <p className="mt-1 text-[15px] text-ink-500">Tối đa 3 câu, chỉ cho trường còn thiếu. Bạn có thể trả lời sau.</p>
          <dl className="card mt-4 divide-y divide-line">
            {fields
              .filter((f) => f.question)
              .map((f) => (
                <FieldRow key={`${f.key}-${f.value ?? ""}`} field={f} onChange={(v) => update(f.key, v)} />
              ))}
          </dl>
        </section>
      )}

      {step === 3 && (
        <section aria-labelledby="s3">
          <h2 id="s3" className="text-xl font-semibold text-ink-900">
            {saved ? "Hồ sơ đã được lưu" : "Xác nhận hồ sơ"}
          </h2>
          <p className="mt-1 text-[15px] text-ink-500">
            {saved ? "Bước tiếp theo: thêm môn học, hạn chót và tài liệu (4 câu hỏi cho mỗi môn)." : "Kiểm tra lần cuối. Mỗi lần sửa sau này tạo một phiên bản hồ sơ mới."}
          </p>
          {!saved && issueBox}
          <dl className="card mt-4 grid gap-x-6 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.key} className="border-b border-line px-5 py-3">
                <dt className="text-xs text-ink-500">{f.label}</dt>
                <dd className={`text-sm font-semibold ${f.value ? "text-ink-900" : "italic text-ink-400"}`}>{f.value ?? "Để trống"}</dd>
              </div>
            ))}
          </dl>
          {suggested.length > 0 && (
            <fieldset className="card mt-4 p-5" disabled={saved}>
              <legend className="px-1 text-sm font-bold text-ink-900">{saved ? "Môn học đã thêm từ lời kể của bạn" : "Môn học tìm thấy trong lời kể của bạn"}</legend>
              <p className="text-sm text-ink-500">{saved ? "Bạn có thể thêm mục tiêu và tài liệu cho từng môn ở trang Môn học." : "Bỏ chọn môn nào bạn không muốn thêm. Môn được chọn sẽ tạo khi bạn xác nhận hồ sơ."}</p>
              <ul className="mt-3 space-y-2">
                {suggested.map((s) => (
                  <li key={s.name}>
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink-900">
                      <input
                        type="checkbox"
                        checked={s.on}
                        onChange={(e) => setSuggested((cur) => cur.map((x) => (x.name === s.name ? { ...x, on: e.target.checked } : x)))}
                        className="h-4 w-4 accent-indigo-600"
                      />
                      {s.name}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {saved && (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link href="/mon-hoc" className="btn-primary">
                {added.length > 0 ? "Đặt mục tiêu và tải tài liệu" : "Thêm môn học"}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link href="/" className="btn-ghost">
                Về trang Hôm nay
              </Link>
            </div>
          )}
        </section>
      )}

      {step > 0 && !saved && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <button type="button" className="btn-ghost" onClick={() => setStep((s) => s - 1)}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Quay lại
          </button>
          {step < 3 ? (
            <button type="button" className="btn-primary" onClick={() => setStep((s) => s + 1)}>
              Tiếp tục
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={confirm} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
              {saving ? "Đang lưu…" : "Xác nhận hồ sơ"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
