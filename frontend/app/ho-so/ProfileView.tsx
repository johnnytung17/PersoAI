"use client";

import { Camera, History, RefreshCcw, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AvatarDialog } from "@/components/profile/AvatarDialog";
import { FieldRow, ProvenanceLegend } from "@/components/profile/FieldRow";
import { Avatar } from "@/components/ui/Avatar";
import { ProfileIssues, useProfileIssues } from "@/components/profile/ProfileIssues";
import { EmptyState } from "@/components/ui/EmptyState";
import { OfflineState } from "@/components/ui/OfflineState";
import { useToast } from "@/components/ui/Toast";
import { api, apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import type { ProfileField } from "@/lib/mock";
import { useLang } from "@/lib/i18n";

type ProfileResponse = { version: number; confirmedAt: string | null; sourceText: string; history: { version: number; date: string }[]; fields: ProfileField[] };

// Profile (ONB-04, ONB-05): view, edit each field; each confirmation is a new version.
export function ProfileView() {
  const { tr } = useLang();
  const { ready, setup, account } = useDemo();
  if (!ready) return null;
  if (!setup.survey)
    return (
      <EmptyState
        icon={<UserRoundCheck className="h-8 w-8" />}
        title={tr("Chưa có hồ sơ học tập", "No learning profile yet")}
        text={tr("Hồ sơ được tạo từ khảo sát: bạn kể về việc học, PersoAI trích 12 trường và chỉ lưu khi bạn xác nhận.", "The profile comes from the survey: you describe your studies, PersoAI extracts 12 fields and saves only when you confirm.")}
        href="/khao-sat"
        action={tr("Làm khảo sát", "Take the survey")}
      />
    );
  return <ProfileFields key={account} />;
}

function ProfileFields() {
  const { tr } = useLang();
  const toast = useToast();
  const { user } = useDemo();
  const [history, setHistory] = useState<ProfileResponse["history"]>([]);
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(1);
  const [status, setStatus] = useState<"loading" | "live" | "offline">("loading");
  const [avatarOpen, setAvatarOpen] = useState(false);

  const load = useCallback(async () => {
    const p = await api<ProfileResponse>("/profile");
    if (!p) return setStatus("offline");
    setStatus("live");
    setVersion(p.version);
    setHistory(p.history);
    setFields(p.fields);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const issues = useProfileIssues(fields);
  const hasError = issues.some((i) => i.level === "error");

  function updateField(key: string, value: string) {
    setFields((fs) => fs.map((f) => (f.key === key ? { ...f, value, source: "Tự nhập" } : f)));
    setPending(true);
  }

  async function confirm() {
    const { data: p, error } = await apiOrError<ProfileResponse>("/profile", { method: "POST", body: { fields } });
    if (!p) return toast.show(error ?? tr("Không lưu được hồ sơ.", "Could not save the profile."));
    setFields(p.fields);
    setVersion(p.version);
    setHistory(p.history);
    setPending(false);
    toast.show(tr(`Đã lưu hồ sơ phiên bản ${p.version}`, `Profile version ${p.version} saved`));
  }

  if (status === "loading") return <p className="text-sm text-ink-500">{tr("Đang tải hồ sơ…", "Loading the profile…")}</p>;
  if (status === "offline") return <OfflineState onRetry={load} />;

  const missing = fields.filter((f) => !f.value).length;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ProvenanceLegend />
          <Link href="/khao-sat" className="btn-ghost px-3 py-1.5">
            <RefreshCcw className="h-4 w-4" aria-hidden />
            {tr("Khảo sát lại", "Retake the survey")}
          </Link>
        </div>
        {pending && (
          <p className="rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm text-ink-900" role="status">
            {tr(`Có thay đổi chưa lưu. Bấm Xác nhận hồ sơ để tạo phiên bản ${version + 1}.`, `Unsaved changes. Press Confirm profile to create version ${version + 1}.`)}
          </p>
        )}
        <ProfileIssues issues={issues} fields={fields} />
        <dl className="card divide-y divide-line">
          {fields.map((f) => (
            <FieldRow key={`${f.key}-${f.value ?? ""}`} field={f} onChange={(v) => updateField(f.key, v)} />
          ))}
        </dl>
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-end">
          {missing > 0 && <p className="text-sm text-ink-500">{tr(`Còn ${missing} trường trống. PersoAI không tự đoán.`, `${missing} fields are empty. PersoAI does not guess.`)}</p>}
          <button type="button" className="btn-primary" disabled={!pending || hasError} onClick={confirm}>
            <UserRoundCheck className="h-4 w-4" aria-hidden />
            {pending ? tr("Xác nhận hồ sơ", "Confirm profile") : tr("Hồ sơ đã xác nhận", "Profile confirmed")}
          </button>
        </div>
      </div>

      <aside className="space-y-5">
        <div className="card flex items-center gap-4 p-5">
          <Avatar value={user.avatar} initials={user.initials} className="h-14 w-14 text-xl" />
          <div className="min-w-0">
            <p className="text-lg font-semibold text-ink-900">{user.name}</p>
            <p className="text-sm text-ink-500">{user.className ? `${user.className} · ${tr("Học viên", "Student")}` : tr("Học viên", "Student")}</p>
            <button type="button" onClick={() => setAvatarOpen(true)} className="focus-ring mt-1 inline-flex items-center gap-1.5 rounded text-sm font-semibold text-indigo-600 hover:underline">
              <Camera className="h-4 w-4" aria-hidden />
              {tr("Đổi ảnh đại diện", "Change photo")}
            </button>
          </div>
        </div>
        <AvatarDialog open={avatarOpen} onClose={() => setAvatarOpen(false)} />
        <section aria-labelledby="history-heading" className="card p-5">
          <h2 id="history-heading" className="flex items-center gap-2 text-base font-semibold text-ink-900">
            <History className="h-4 w-4 text-indigo-600" aria-hidden />
            {tr("Phiên bản hồ sơ", "Profile versions")}
          </h2>
          <ol className="mt-3 space-y-3">
            {history.map((h) => (
              <li key={h.version} className="text-sm">
                <p className="font-semibold text-ink-900">
                  {tr("Phiên bản", "Version")} {h.version}
                  {h.version === version && !pending && <span className="pill ml-2 bg-emerald-50 text-emerald-700">{tr("Đang dùng", "In use")}</span>}
                </p>
                {h.date && <p className="text-ink-500">{h.date}</p>}
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}
