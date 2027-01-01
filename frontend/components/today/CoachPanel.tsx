"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LEVEL, type SkillStat } from "@/components/insights/InsightsPanel";
import { api } from "@/lib/api";
import { storeCourse } from "@/lib/courses";
import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

type CoachItem = {
  kind: "setup" | "review" | "sql" | "task" | "overdue" | "topic";
  title: string;
  reason: string;
  minutes: number;
  time?: string | null;
  courseId: string | null;
  topicId?: number;
  fits: boolean;
};
export type Coach = {
  freeToday: number;
  hasFreeSlots: boolean;
  budget: number;
  items: CoachItem[];
  courses: {
    id: string;
    name: string;
    daysLeft: number | null;
    share: number | null;
    planned: number;
    logged: number;
    due: number;
    topics: number;
    strong: number;
    weak: number;
  }[];
  skills: SkillStat[];
};

const ACTION: Record<CoachItem["kind"], Pair> = { setup: ["Chọn giờ", "Set hours"], review: ["Làm lại", "Redo"], sql: ["Làm lại", "Redo"], task: ["Mở", "Open"], overdue: ["Xếp lại", "Reschedule"], topic: ["Luyện", "Practice"] };

export function useCoach() {
  const [data, setData] = useState<Coach | null>(null);
  useEffect(() => {
    let alive = true;
    void api<Coach>("/coach").then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

const SHOWN = 2;

/**
 * Other things worth doing, across every course: redo rounds, weak topics, tasks of other courses. What the page already
 * shows (this course's tasks, the redo step of this session) is not repeated. Fixed rules on the server; nothing here is written by AI.
 */
export function CoachHints({ data, courseId, redoShown }: { data: Coach | null; courseId: string | null; redoShown: boolean }) {
  const { tr } = useLang();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const items = (data?.items ?? []).filter((i) => i.kind !== "setup" && !((i.kind === "task" || i.kind === "overdue" || (i.kind === "review" && redoShown)) && i.courseId === courseId));
  if (!items.length || !data) return null;

  function go(i: CoachItem) {
    if (i.courseId) storeCourse(i.courseId);
    if (i.kind === "review") router.push("/luyen-tap?on=1");
    else if (i.kind === "sql") router.push("/luyen-tap?sql=1");
    else if (i.kind === "topic") router.push(`/luyen-tap?chu-de=${i.topicId}`);
    else document.querySelector(i.kind === "overdue" ? "[data-week]" : "#main")?.scrollIntoView({ block: "start" }); // storeCourse opened that course's session
  }

  return (
    <section aria-labelledby="hints-heading" className="px-1">
      <h2 id="hints-heading" className="text-sm font-semibold text-ink-900">
        {tr("Gợi ý thêm", "Suggestions")}
      </h2>
      <ul id="coach-hints" className="mt-1">
        {(open ? items : items.slice(0, SHOWN)).map((i) => (
          <li key={`${i.kind}-${i.title}-${i.courseId}`} className="flex items-center gap-3 py-2" title={i.reason}>
            <span className="min-w-0 flex-1 text-sm text-ink-700 [overflow-wrap:anywhere]">
              {i.title} · {i.minutes} {tr("phút", "min")}
              {!i.fits && data.freeToday > 0 && tr(" (có thể không đủ giờ)", " (may not fit)")}
            </span>
            <button type="button" className="focus-ring min-h-[28px] shrink-0 rounded text-sm font-semibold text-indigo-600 hover:underline" onClick={() => go(i)} aria-label={`${tr(...ACTION[i.kind])}: ${i.title}`}>
              {tr(...ACTION[i.kind])}
            </button>
          </li>
        ))}
      </ul>
      {items.length > SHOWN && (
        <button type="button" className="focus-ring mt-1 inline-flex min-h-[28px] items-center gap-1 rounded text-sm text-ink-500 hover:text-ink-900" aria-expanded={open} aria-controls="coach-hints" onClick={() => setOpen((o) => !o)}>
          {open ? tr("Thu gọn", "Collapse") : tr(`+${items.length - SHOWN} việc`, `+${items.length - SHOWN} more`)}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      )}
    </section>
  );
}

/** Every course side by side: time, deadline, reviews due and topic levels. */
export function CourseOverview() {
  const { lang, tr } = useLang();
  const data = useCoach();
  if (!data || data.courses.length < 2) return null;
  return (
    <section aria-labelledby="all-courses" className="card mt-6 p-5 sm:p-6">
      <h2 id="all-courses" className="text-base font-semibold text-ink-900">
        {tr("Tất cả các môn", "All courses")}
      </h2>
      <p className="mt-1 text-sm text-ink-500">{tr(`Gợi ý chia quỹ ${data.budget} phút/tuần theo mức ưu tiên và hạn chót của từng môn.`, `Suggested split of your ${data.budget} min/week by priority and deadline.`)}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="text-ink-500">
            <tr>
              {[tr("Môn", "Course"), tr("Hạn chót", "Deadline"), tr("Nên dành", "Suggested"), tr("Đã học tuần này", "Studied this week"), tr("Cần làm lại", "To redo"), tr("Chủ đề", "Topics")].map((h) => (
                <th key={h} scope="col" className="py-2 pr-4 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.courses.map((c) => (
              <tr key={c.id} className="border-t border-line align-top text-ink-700">
                <th scope="row" className="py-2.5 pr-4 font-semibold text-ink-900">
                  {serverText(c.name, lang)}
                </th>
                <td className="py-2.5 pr-4">{c.daysLeft === null ? tr("Chưa có", "None") : c.daysLeft === 0 ? tr("Hôm nay", "Today") : tr(`Còn ${c.daysLeft} ngày`, `${c.daysLeft} days left`)}</td>
                <td className="py-2.5 pr-4">{c.share ? tr(`${c.share} phút/tuần`, `${c.share} min/week`) : tr("Chưa có lộ trình", "No roadmap")}</td>
                <td className="py-2.5 pr-4">{c.planned ? tr(`${c.logged}/${c.planned} phút`, `${c.logged}/${c.planned} min`) : tr("Chưa có kế hoạch", "No plan")}</td>
                <td className="py-2.5 pr-4">{c.due ? tr(`${c.due} câu`, `${c.due} questions`) : tr("Không có", "None")}</td>
                <td className="py-2.5">{c.topics ? tr(`${c.strong} làm tốt, ${c.weak} cần ôn, tổng ${c.topics}`, `${c.strong} strong, ${c.weak} to review, ${c.topics} total`) : tr("Chưa có", "None")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Results by thinking skill; `onPractice` writes new questions of one skill. */
export function SkillList({ skills, onPractice, busy, disabled }: { skills: SkillStat[]; onPractice?: (skill: SkillStat["skill"]) => void; busy?: string | null; disabled?: boolean }) {
  const { tr } = useLang();
  return (
    <ul className="mt-2 divide-y divide-line">
      {skills.map((s) => (
        <li key={s.skill} className="flex items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
              {s.label}
              <span className={`pill ${LEVEL[s.level].cls}`}>{tr(...LEVEL[s.level].label)}</span>
            </p>
            <p className="text-xs text-ink-500">
              {tr(...SKILL_HINT[s.skill])}
              {s.total > 0 && tr(` · đúng ${s.correct}/${s.total}`, ` · ${s.correct}/${s.total} correct`)}
            </p>
          </div>
          {onPractice && (
            <button type="button" className="btn-ghost shrink-0 px-3 py-1.5 text-xs" disabled={disabled} onClick={() => onPractice(s.skill)} aria-label={tr(`Luyện kỹ năng ${s.label}`, `Practise the skill ${s.label}`)}>
              {busy === s.skill ? tr("Đang tạo…", "Creating…") : tr("Luyện", "Practice")}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const SKILL_HINT: Record<SkillStat["skill"], Pair> = {
  remember: ["Nhận ra khái niệm, định nghĩa", "Recognise concepts and definitions"],
  understand: ["Giải thích, phân biệt", "Explain and tell apart"],
  apply: ["Dùng vào tình huống, bài tập", "Use in situations and exercises"],
  analyze: ["So sánh, tìm nguyên nhân", "Compare and find causes"],
};
