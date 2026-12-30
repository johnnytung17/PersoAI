"use client";

import { useEffect, useState } from "react";
import { api, apiOrError } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { useLang } from "@/lib/i18n";

export type PracticeLanguage = "none" | "sql" | "python" | "java" | "cpp";

/** What the daily practice step of a course uses; "none" hides the step. */
export function PracticeLanguageSelect({ courseId }: { courseId: string }) {
  const { tr } = useLang();
  const toast = useToast();
  const [value, setValue] = useState<PracticeLanguage | null>(null);

  useEffect(() => {
    let alive = true;
    setValue(null);
    void api<{ language: PracticeLanguage }>(`/practice/setting?course=${encodeURIComponent(courseId)}`).then((r) => alive && r && setValue(r.language));
    return () => {
      alive = false;
    };
  }, [courseId]);

  async function save(language: PracticeLanguage) {
    const before = value;
    setValue(language);
    const res = await apiOrError("/practice/setting", { method: "PUT", body: { courseId, language } });
    if (res.error) {
      setValue(before);
      toast.show(res.error);
    }
  }

  if (value === null) return null;
  return (
    <label className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-ink-900">
      {tr("Thực hành", "Practice")}
      <select className="focus-ring rounded-lg border border-line-strong bg-white px-2 py-1.5 text-sm font-normal" value={value} onChange={(e) => void save(e.target.value as PracticeLanguage)}>
        <option value="none">{tr("Không có", "None")}</option>
        <option value="sql">SQL</option>
        <option value="python">Python</option>
        <option value="java">Java</option>
        <option value="cpp">C++</option>
      </select>
    </label>
  );
}
