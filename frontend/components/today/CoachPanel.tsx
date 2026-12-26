"use client";

import { CalendarClock, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LEVEL, type SkillStat } from "@/components/insights/InsightsPanel";
import { api } from "@/lib/api";
import { storeCourse } from "@/lib/courses";
import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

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

function useCoach() {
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

/**
 * "What to do now" across every course, on the Today page: one main thing, the rest behind a toggle. While no free hours
 * are chosen, a small button asks for them beside `header`; `shownTask` is the task in `children` and is not repeated.
 * Fixed rules on the server; nothing here is written by AI.
 */
export function CoachPanel({ shownTask, header, children }: { shownTask?: { title: string; courseId: string | null }; header?: ReactNode; children?: ReactNode }) {
  const { tr } = useLang();
  const router = useRouter();
  const data = useCoach();
  const [open, setOpen] = useState(false);
  const setup = data?.items.find((i) => i.kind === "setup");
  const items = (data?.items ?? []).filter((i) => i.kind !== "setup" && !(shownTask && i.kind === "task" && i.title === shownTask.title && i.courseId === shownTask.courseId));
  // Without a highlighted task above, only today's task of the open course would repeat what the page already shows.
  const list = shownTask || items.some((i) => i.kind !== "task") ? items : [];
  const [main, ...rest] = list;

  function go(i: CoachItem) {
    if (i.courseId) storeCourse(i.courseId);
    if (i.kind === "setup") router.push("/gio-ranh");
    else if (i.kind === "review") router.push("/luyen-tap?on=1");
    else if (i.kind === "sql") router.push("/luyen-tap?sql=1");
    else if (i.kind === "topic") router.push(`/luyen-tap?chu-de=${i.topicId}`);
    else {
      // The missed tasks are rendered twice (side column, or below the lesson on narrow screens): take the visible one.
      const found = [...document.querySelectorAll<HTMLElement>(i.kind === "task" ? "#step-heading" : "[data-other-tasks]")].find((e) => e.offsetParent !== null);
      found?.scrollIntoView({ block: "center" });
    }
  }

  const meta = (i: CoachItem) => [i.time, `${i.minutes} ${tr("phút", "min")}${!i.fits && data && data.freeToday > 0 ? tr(" (có thể không đủ giờ)", " (may not fit)") : ""}`, i.reason].filter(Boolean).join(" · ");
  const action = (i: CoachItem, cls: string) => (
    <button type="button" className={`${cls} shrink-0 px-3 py-1.5 text-xs`} onClick={() => go(i)} aria-label={`${tr(...ACTION[i.kind])}: ${i.title}`}>
      {tr(...ACTION[i.kind])}
    </button>
  );

  // The same shape before and after the data arrives, so the task block inside is not mounted again.
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {header}
        {setup && (
          <button type="button" className="btn-ghost px-2 py-1.5 text-sm" title={setup.reason} onClick={() => go(setup)}>
            <CalendarClock className="h-4 w-4" aria-hidden />
            {tr("Chọn giờ rảnh", "Set free hours")}
          </button>
        )}
      </div>
      {children}
      {main && data && (
        <section aria-label={tr("Nên làm thêm hôm nay", "Also worth doing today")} className="mb-3 px-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 flex-1 basis-48 text-sm text-ink-500 [overflow-wrap:anywhere]">
              {tr("Gợi ý thêm:", "Suggestion:")} <span className="text-ink-900">{main.title}</span> · {main.minutes} {tr("phút", "min")}
            </p>
            {action(main, "btn-ghost")}
            {rest.length > 0 && (
              <button type="button" className="btn-ghost shrink-0 px-3 py-1.5 text-xs text-ink-500" aria-expanded={open} aria-controls="coach-rest" onClick={() => setOpen((o) => !o)}>
                {open ? tr("Thu gọn", "Collapse") : tr(`+${rest.length} việc`, `+${rest.length} more`)}
                <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
              </button>
            )}
          </div>
          <div id="coach-rest" hidden={!open || rest.length === 0}>
            <ol className="mt-2 divide-y divide-line border-t border-line">
              {rest.map((i) => (
                <li key={`${i.kind}-${i.title}-${i.courseId}`} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink-900 [overflow-wrap:anywhere]">{i.title}</p>
                    <p className="text-sm text-ink-500">{meta(i)}</p>
                  </div>
                  {action(i, "btn-ghost")}
                </li>
              ))}
            </ol>
            {data.hasFreeSlots && <p className="text-xs text-ink-500">{data.freeToday > 0 ? tr(`Còn ${data.freeToday} phút rảnh hôm nay`, `${data.freeToday} free minutes left today`) : tr("Hôm nay không còn giờ rảnh", "No free time left today")}</p>}
          </div>
        </section>
      )}
    </>
  );
}

/** Every course side by side: time, deadline, reviews due and topic levels. */
export function CourseOverview() {
  const { tr } = useLang();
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
                  {c.name}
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
