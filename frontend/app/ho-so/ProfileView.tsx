"use client";

import { UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AvatarDialog } from "@/components/profile/AvatarDialog";
import { FieldFlow } from "@/components/profile/FieldFlow";
import { MentorAccess } from "@/components/profile/MentorAccess";
import { ProfileIssues, useProfileIssues } from "@/components/profile/ProfileIssues";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { OfflineState } from "@/components/ui/OfflineState";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useOnce } from "@/lib/hooks";
import { useLang } from "@/lib/i18n";
import { keepProfileEdits, readProfileEdits } from "@/lib/kept";
import type { ProfileField } from "@/lib/mock";
import { PROFILE_GROUPS, PROFILE_TEXT, profileValue } from "@/lib/profileText";

type Version = { version: number; date: string };
type ProfileResponse = { version: number; confirmedAt: string | null; sourceText: string; history: Version[]; fields: ProfileField[] };

// Profile (ONB-04, ONB-05): view, edit each field; each confirmation is a new version.
export function ProfileView() {
  const { tr } = useLang();
  const { ready, setup, account } = useDemo();
  if (!ready) return null;
  if (!setup.survey)
    return (
      <Layout aside={<Side />}>
        <EmptyState
          icon={<UserRoundCheck className="h-8 w-8" />}
          title={tr("Chưa có hồ sơ học tập", "No learning profile yet")}
          text={tr("Hồ sơ được tạo từ khảo sát: bạn kể về việc học, PersoAI trích 12 trường và chỉ lưu khi bạn xác nhận.", "The profile comes from the survey: you describe your studies, PersoAI extracts 12 fields and saves only when you confirm.")}
          href="/khao-sat"
          action={tr("Làm khảo sát", "Take the survey")}
        />
      </Layout>
    );
  return <ProfileFields key={account} />;
}

function Layout({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
      <div className="min-w-0">
        <PageHeader title={["Hồ sơ học tập", "Learning profile"]} description={["PersoAI dùng hồ sơ này để xếp lịch và chọn cách giải thích.", "PersoAI uses this profile to plan your week and choose how to explain."]} />
        {children}
      </div>
      {aside}
    </div>
  );
}

/** Account side of the page: photo, mentor, email reminders, survey and earlier versions. */
function Side({ history }: { history?: Version[] }) {
  const { tr } = useLang();
  const { user } = useDemo();
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const link = "focus-ring rounded py-1.5 text-sm font-semibold text-indigo-600 hover:underline";
  return (
    <aside className="min-w-0 divide-y divide-line">
      <div className="flex items-center gap-4 pb-5">
        <Avatar value={user.avatar} initials={user.initials} className="h-14 w-14 text-xl" />
        <div className="min-w-0">
          <p className="font-semibold text-ink-900 [overflow-wrap:anywhere]">
            {user.name}
            {user.className && ` · ${user.className}`}
          </p>
          <button type="button" onClick={() => setAvatarOpen(true)} className={link}>
            {tr("Đổi ảnh", "Change photo")}
          </button>
        </div>
      </div>
      <MentorAccess />
      {history && (
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-2 pt-5">
          <Link href="/khao-sat" className={link}>
            {tr("Khảo sát lại", "Retake the survey")}
          </Link>
          <button type="button" className={link} onClick={() => setHistoryOpen(true)}>
            {tr("Lịch sử hồ sơ", "Profile history")}
          </button>
        </div>
      )}
      <AvatarDialog open={avatarOpen} onClose={() => setAvatarOpen(false)} />
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title={tr("Lịch sử hồ sơ", "Profile history")} description={tr("Mỗi lần lưu tạo một phiên bản mới.", "Each save creates a new version.")}>
        <ol className="divide-y divide-line">
          {history?.map((h, i) => (
            <li key={h.version} className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="font-semibold text-ink-900">
                {tr("Phiên bản", "Version")} {h.version}
                {i === 0 && <span className="pill ml-2 bg-emerald-50 text-emerald-700">{tr("Đang dùng", "In use")}</span>}
              </span>
              <span className="text-ink-500">{h.date}</span>
            </li>
          ))}
        </ol>
      </Modal>
    </aside>
  );
}

function ProfileFields() {
  const { tr } = useLang();
  const { email } = useDemo().user;
  const typed = useRef<{ version: number; values: Record<string, string> }>({ version: 0, values: {} }); // changed but not saved, also kept in the browser
  const chosen = useRef<Record<string, string>>({}); // of these, the ones finished with "Xong": giving up an edit goes back to them
  const toast = useToast();
  const [history, setHistory] = useState<Version[]>([]);
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"loading" | "live" | "offline">("loading");
  const [flow, setFlow] = useState<string[] | null>(null); // the empty fields when the questions were opened

  const load = useCallback(async () => {
    const p = await api<ProfileResponse>("/profile");
    if (!p) return setStatus("offline");
    setStatus("live");
    setHistory(p.history);
    // Changes left unsaved on an earlier visit come back, unless the profile has been saved elsewhere since.
    const kept = readProfileEdits(email);
    const values = kept?.version === p.version ? kept.values : {};
    typed.current = { version: p.version, values };
    chosen.current = { ...values };
    setFields(p.fields.map((f) => (values[f.key] ? { ...f, value: values[f.key], source: "Tự nhập" as const } : f)));
    setPending(Object.keys(values).length > 0);
  }, [email]);
  useEffect(() => {
    void load();
  }, [load]);
  const issues = useProfileIssues(fields);
  const hasError = issues.some((i) => i.level === "error");

  function keep(key: string, value: string | null) {
    const { version, values } = typed.current;
    const next = { ...values };
    if (value === null) delete next[key];
    else next[key] = value;
    typed.current = { version, values: next };
    keepProfileEdits(email, Object.keys(next).length ? typed.current : null);
  }
  function forget(version: number) {
    typed.current = { version, values: {} };
    chosen.current = {};
    keepProfileEdits(email, null);
  }

  const withAnswers = (answers: Record<string, string>) => fields.map((f) => (answers[f.key] ? { ...f, value: answers[f.key], source: "Tự nhập" as const } : f));

  const once = useOnce();
  const save = (next: ProfileField[]) => once(() => saveNow(next));
  async function saveNow(next: ProfileField[]) {
    setSaving(true);
    const { data: p, error } = await apiOrError<ProfileResponse>("/profile", { method: "POST", body: { fields: next } });
    setSaving(false);
    if (!p) return toast.show(error ?? tr("Không lưu được hồ sơ.", "Could not save the profile."));
    forget(p.version);
    setFields(p.fields);
    setHistory(p.history);
    setPending(false);
    toast.show(tr("Đã lưu hồ sơ", "Profile saved"));
  }

  if (status === "loading") return <Layout><p className="text-sm text-ink-500">{tr("Đang tải hồ sơ…", "Loading the profile…")}</p></Layout>;
  if (status === "offline") return <Layout><OfflineState onRetry={load} /></Layout>;

  const order = PROFILE_GROUPS.flatMap((g) => g.keys);
  const missing = order.filter((k) => fields.some((f) => f.key === k && !f.value));

  return (
    <Layout aside={<Side history={history} />}>
      <div className="space-y-7">
        {missing.length > 0 && !pending && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg bg-indigo-50 px-5 py-4">
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-semibold text-ink-900">{tr(`Còn ${missing.length} mục chưa có`, `${missing.length} answers missing`)}</p>
              <p className="text-sm text-ink-700">{tr("Trả lời lần lượt từng câu, bỏ qua câu nào cũng được.", "Answer one question at a time; skip any you like.")}</p>
            </div>
            <button type="button" className="btn-primary min-h-[44px]" onClick={() => setFlow(missing)}>
              {tr("Trả lời tiếp", "Continue")}
            </button>
          </div>
        )}
        {pending && (
          <div className="sticky top-20 z-20 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-indigo-200 bg-indigo-50 px-5 py-3" role="status">
            <p className="min-w-0 flex-1 basis-48 text-sm text-ink-900">{tr("Có thay đổi chưa lưu.", "You have unsaved changes.")}</p>
            <button type="button" className="btn-ghost" disabled={saving} onClick={() => { forget(typed.current.version); setPending(false); void load(); }}>
              {tr("Bỏ thay đổi", "Discard")}
            </button>
            <button type="button" className="btn-primary min-h-[44px]" disabled={saving || hasError} onClick={() => void save(fields)}>
              {saving ? tr("Đang lưu…", "Saving…") : tr("Lưu hồ sơ", "Save profile")}
            </button>
          </div>
        )}
        <ProfileIssues issues={issues} fields={fields.map((f) => ({ ...f, label: PROFILE_TEXT[f.key] ? tr(...PROFILE_TEXT[f.key].label) : f.label }))} />
        {PROFILE_GROUPS.map((g) => (
          <section key={g.title[0]} aria-label={tr(...g.title)}>
            <h2 className="text-lg font-semibold text-ink-900">{tr(...g.title)}</h2>
            <dl className="mt-2.5 divide-y divide-line border-y border-line">
              {g.keys.map((k) => {
                const f = fields.find((x) => x.key === k);
                return (
                  f && (
                    <Row
                      key={k}
                      field={f}
                      onDraft={(value) => keep(k, value ?? chosen.current[k] ?? null)}
                      onChange={(value) => {
                        chosen.current[k] = value;
                        keep(k, value);
                        setFields(withAnswers({ [k]: value }));
                        setPending(true);
                      }}
                    />
                  )
                );
              })}
            </dl>
          </section>
        ))}
      </div>
      {flow && (
        <FieldFlow
          keys={flow}
          fields={fields}
          onClose={() => setFlow(null)}
          onSave={async (answers) => {
            const next = withAnswers(answers);
            Object.assign(chosen.current, answers);
            for (const [k, v] of Object.entries(answers)) keep(k, v);
            setFields(next); // kept on screen as unsaved changes if saving fails
            setPending(true);
            await save(next);
          }}
        />
      )}
    </Layout>
  );
}

/** One field: its value and "Sửa"/"Thêm"; the input opens in place. */
function Row({ field, onChange, onDraft }: { field: ProfileField; onChange: (value: string) => void; /** What is being typed, or null when it is given up. */ onDraft: (value: string | null) => void }) {
  const { tr } = useLang();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const text = PROFILE_TEXT[field.key];
  const label = tr(...text.label);
  const id = `pf-${field.key}`;
  // Read and edited in the language on screen; the server turns English time words back into the saved form.
  const shown = field.value ? tr(...profileValue(field.key, field.value)) : "";

  function open() {
    setDraft(shown);
    setEditing(true);
  }

  function type(text: string) {
    setDraft(text);
    onDraft(text.trim() && text.trim() !== shown ? text.trim() : null);
  }
  function cancel() {
    onDraft(null);
    setEditing(false);
  }

  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3.5 sm:flex-nowrap">
      <dt className="w-full text-sm text-ink-500 sm:w-[180px] sm:shrink-0 sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 flex-1">
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              if (draft.trim() !== shown) onChange(draft.trim());
              else onDraft(null);
              setEditing(false);
            }}
          >
            <label htmlFor={id} className="mb-1.5 block text-sm text-ink-700">
              {tr(...text.question)}
            </label>
            <div className="flex flex-wrap gap-2">
              <input id={id} autoFocus list={text.choices ? `${id}-list` : undefined} value={draft} maxLength={300} onChange={(e) => type(e.target.value)} onKeyDown={(e) => e.key === "Escape" && cancel()} placeholder={tr(...text.placeholder)} className="field min-w-0 flex-1 basis-48" />
              {text.choices && (
                <datalist id={`${id}-list`}>
                  {text.choices.map((c) => (
                    <option key={c.value} value={tr(c.value, c.text[1])}>
                      {tr(...c.text)}
                    </option>
                  ))}
                </datalist>
              )}
              <button type="submit" className="btn-secondary" disabled={!draft.trim()}>
                {tr("Xong", "Done")}
              </button>
              <button type="button" className="btn-ghost text-ink-500" onClick={cancel}>
                {tr("Huỷ", "Cancel")}
              </button>
            </div>
          </form>
        ) : (
          <span className={`text-[15px] [overflow-wrap:anywhere] ${field.value ? "font-medium text-ink-900" : "text-ink-500"}`}>{field.value ? shown : tr("Chưa có", "Not set")}</span>
        )}
      </dd>
      {!editing && (
        <button type="button" className="focus-ring shrink-0 rounded px-1 text-sm font-semibold leading-6 text-indigo-600 hover:underline" onClick={open} aria-label={field.value ? tr(`Sửa ${label}`, `Edit ${label}`) : tr(`Thêm ${label}`, `Add ${label}`)}>
          {field.value ? tr("Sửa", "Edit") : tr("Thêm", "Add")}
        </button>
      )}
    </div>
  );
}
