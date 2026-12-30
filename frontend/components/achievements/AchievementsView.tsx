"use client";

import { useCallback, useEffect, useState } from "react";
import { Badges, StreakGarden } from "@/components/today/StreakGarden";
import { STAGES, stageOf, type Streak } from "@/components/today/StreakLine";
import { OfflineState } from "@/components/ui/OfflineState";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import { useLang, type Pair } from "@/lib/i18n";

type Kind = "none" | "study" | "long" | "rest";
type Achievements = {
  streak: Streak;
  totals: { studyDays: number; minutes: number; tasksDone: number; questions: number; correct: number; exercises: number; teachBacks: number; perfectQuizzes: number };
  calendar: { day: string; kind: Kind }[];
  records: { longestDay: { day: string; minutes: number } | null; bestWeek: { weekStart: string; days: number } | null };
};

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const ddmmyyyy = (d: string) => d.split("-").reverse().join("/");

const KINDS: Record<Kind, { color: string; name: Pair }> = {
  study: { color: "bg-emerald-300 dark:bg-emerald-800", name: ["có học", "studied"] },
  long: { color: "bg-emerald-600 dark:bg-emerald-400", name: ["ghi từ 60 phút", "60+ minutes logged"] },
  rest: { color: "bg-amber-300 dark:bg-amber-600", name: ["nghỉ có báo (bận, ốm)", "reported busy or sick"] },
  none: { color: "bg-slate-200", name: ["chưa học", "no study"] },
};

/** The student's own numbers over all courses and all time. Nothing is compared with other people. */
export function AchievementsView() {
  const { tr } = useLang();
  const [data, setData] = useState<Achievements | null>(null);
  const [failed, setFailed] = useState(false);
  const [garden, setGarden] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    void api<Achievements>("/achievements").then((r) => (r ? setData(r) : setFailed(true)));
  }, []);
  useEffect(load, [load]);

  const header = <PageHeader title={["Thành tích của tôi", "My achievements"]} description={["Những gì bạn đã làm được, tính trên tất cả các môn.", "What you have done so far, across all courses."]} />;
  if (!data)
    return (
      <>
        {header}
        {failed ? <OfflineState onRetry={load} /> : <p className="text-sm text-ink-500">{tr("Đang tải thành tích…", "Loading your achievements…")}</p>}
      </>
    );

  const { streak, totals, calendar, records } = data;
  const next = streak.badges.findIndex((b) => b.days > streak.days);
  const earned = streak.badges.filter((b) => b.earnedOn).length;
  const hours = Math.floor(totals.minutes / 60);
  const time = hours ? tr(`${hours} giờ ${totals.minutes % 60} phút`, `${hours} h ${totals.minutes % 60} min`) : tr(`${totals.minutes} phút`, `${totals.minutes} min`);
  const figures: { label: Pair; value: React.ReactNode; note?: string }[] = [
    { label: ["Chuỗi dài nhất", "Longest streak"], value: streak.best, note: tr("ngày", "days") },
    { label: ["Tổng ngày học", "Days studied"], value: totals.studyDays },
    { label: ["Thời gian đã ghi", "Time logged"], value: time },
    { label: ["Nhiệm vụ đã xong", "Tasks done"], value: totals.tasksDone },
    { label: ["Câu hỏi đã làm", "Questions answered"], value: totals.questions, note: totals.questions ? tr(`đúng ${Math.round((totals.correct / totals.questions) * 100)}%`, `${Math.round((totals.correct / totals.questions) * 100)}% correct`) : undefined },
    { label: ["Bài SQL đạt · Giảng lại", "SQL passed · Teach-backs"], value: `${totals.exercises} · ${totals.teachBacks}` },
  ];
  const activeDays = calendar.filter((c) => c.kind === "study" || c.kind === "long").length;
  const bests: { label: Pair; value: string }[] = [
    { label: ["Ngày ghi nhiều giờ nhất", "Longest day"], value: records.longestDay ? tr(`${records.longestDay.minutes} phút (${ddmmyyyy(records.longestDay.day)})`, `${records.longestDay.minutes} min (${ddmmyyyy(records.longestDay.day)})`) : "—" },
    { label: ["Tuần chăm nhất", "Best week"], value: records.bestWeek ? tr(`${records.bestWeek.days} ngày (từ ${ddmm(records.bestWeek.weekStart)})`, `${records.bestWeek.days} ${records.bestWeek.days === 1 ? "day" : "days"} (from ${ddmm(records.bestWeek.weekStart)})`) : "—" },
    { label: ["Bài luyện đúng hết", "Perfect quizzes"], value: String(totals.perfectQuizzes) },
  ];

  return (
    <div className="space-y-5">
      {header}

      <section aria-labelledby="ach-streak" className="card flex items-center gap-4 p-4">
        <img src={`/streak/stage-${stageOf(streak) + 1}.webp`} alt="" width={72} height={72} className="h-[72px] w-[72px] shrink-0 object-contain" />
        <div className="min-w-0 flex-1">
          <h2 id="ach-streak" className="font-semibold text-ink-900">
            {tr(`Chuỗi hiện tại ${streak.days} ngày`, `Current streak: ${streak.days} ${streak.days === 1 ? "day" : "days"}`)} · {tr(...STAGES[stageOf(streak)])}
          </h2>
          {next >= 0 && (
            <>
              <div role="progressbar" aria-label={tr("Tiến tới huy hiệu kế tiếp", "Progress to the next badge")} aria-valuemin={0} aria-valuemax={streak.badges[next].days} aria-valuenow={streak.days} className="my-2 h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-indigo-600" style={{ width: `${(streak.days / streak.badges[next].days) * 100}%` }} />
              </div>
              <p className="text-sm text-ink-500">
                {tr(`Còn ${streak.badges[next].days - streak.days} ngày nữa đến mốc ${STAGES[next][0]} (${streak.badges[next].days} ngày)`, `${streak.badges[next].days - streak.days} more ${streak.badges[next].days - streak.days === 1 ? "day" : "days"} to ${STAGES[next][1]} (${streak.badges[next].days}-day mark)`)}
              </p>
            </>
          )}
        </div>
      </section>

      <dl aria-label={tr("Số liệu tổng", "Totals")} className="card grid grid-cols-2 gap-px overflow-hidden bg-line md:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label[0]} className="bg-white p-4">
            <dt className="text-xs text-ink-500">{tr(...f.label)}</dt>
            <dd className="mt-1 text-2xl font-semibold text-ink-900">
              {f.value}
              {f.note && <span className="ml-1.5 text-sm font-normal text-ink-500">{f.note}</span>}
            </dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="ach-calendar" className="card p-4">
        <h2 id="ach-calendar" className="mb-3 font-semibold text-ink-900">{tr("Lịch học 12 tuần gần nhất", "The last 12 weeks")}</h2>
        {/* Columns are weeks, rows run Monday to Sunday. */}
        <div role="img" aria-label={tr(`${activeDays} ngày có học trong 12 tuần gần nhất`, `${activeDays} study days in the last 12 weeks`)} className="grid max-w-md grid-flow-col grid-cols-12 grid-rows-7 gap-1">
          {calendar.map((c) => (
            <span key={c.day} title={`${ddmmyyyy(c.day)}: ${tr(...KINDS[c.kind].name)}`} className={`aspect-square rounded-[3px] ${KINDS[c.kind].color}`} />
          ))}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
          {Object.values(KINDS).map((k) => (
            <li key={k.name[0]} className="flex items-center gap-1.5">
              <span aria-hidden className={`h-3 w-3 rounded-[3px] ${k.color}`} />
              {tr(...k.name)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="ach-records" className="card p-4">
        <h2 id="ach-records" className="mb-2 font-semibold text-ink-900">{tr("Kỷ lục của bạn", "Your bests")}</h2>
        <dl className="divide-y divide-line text-sm">
          {bests.map((b) => (
            <div key={b.label[0]} className="flex flex-wrap justify-between gap-2 py-2">
              <dt className="text-ink-500">{tr(...b.label)}</dt>
              <dd className="font-semibold text-ink-900">{b.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="ach-badges" className="card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="ach-badges" className="font-semibold text-ink-900">{tr(`Huy hiệu ${earned}/${streak.badges.length}`, `Badges ${earned}/${streak.badges.length}`)}</h2>
          <button type="button" aria-haspopup="dialog" onClick={() => setGarden(true)} className="focus-ring rounded text-sm font-semibold text-indigo-600 hover:underline">
            {tr("Mở vườn đào", "Open the peach garden")}
          </button>
        </div>
        <div className="rounded-xl bg-[#0f0f11] px-3 py-3 text-center text-[#ece8e0]">
          <Badges badges={streak.badges} />
        </div>
      </section>

      <StreakGarden streak={streak} open={garden} onClose={() => setGarden(false)} linkToPage={false} />
    </div>
  );
}
