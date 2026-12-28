"use client";

import { useEffect, useState } from "react";
import { apiOrError } from "@/lib/api";
import type { ProfileField } from "@/lib/mock";
import { useLang } from "@/lib/i18n";

export type ProfileIssue = { key: string; level: "error" | "warning"; message: string };

/** ONB-02 / ONB-06: the server checks type, range and contradictions (e.g. budget larger than free time) of the values on screen. */
export function useProfileIssues(fields: ProfileField[]): ProfileIssue[] {
  const [issues, setIssues] = useState<ProfileIssue[]>([]);
  useEffect(() => {
    if (!fields.length) return;
    let alive = true; // an answer about older values is dropped
    const t = window.setTimeout(async () => {
      const { data } = await apiOrError<{ issues: ProfileIssue[] }>("/profile/check", { method: "POST", body: { fields: fields.map((f) => ({ key: f.key, value: f.value })) } });
      if (data && alive) setIssues(data.issues);
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [fields]);
  return issues;
}

export function ProfileIssues({ issues, fields }: { issues: ProfileIssue[]; fields: ProfileField[] }) {
  const { tr } = useLang();
  if (!issues.length) return null;
  return (
    <ul className="mt-3 space-y-1.5 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-2.5 text-sm text-ink-900" role="status">
      {issues.map((i) => (
        <li key={`${i.key}-${i.message}`}>
          <span className="font-semibold">{fields.find((f) => f.key === i.key)?.label ?? i.key}:</span> {i.message}
          {i.level === "error" ? tr(" Hãy sửa trường này.", " Please fix this field.") : tr(" Bạn kiểm tra lại nhé.", " Please check it.")}
        </li>
      ))}
    </ul>
  );
}
