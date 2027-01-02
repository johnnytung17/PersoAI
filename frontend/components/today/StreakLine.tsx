"use client";

import { useEffect, useState } from "react";
import { api, CHANGED_EVENT } from "@/lib/api";
import { useLang, type Pair } from "@/lib/i18n";
import { StreakGarden } from "./StreakGarden";

export type Streak = { days: number; studiedToday: boolean; restToday: boolean; best: number; badges: { days: number; earnedOn: string | null }[]; /** The server's day. */ today?: string };

/** One tree stage and one badge per entry of BADGE_DAYS in backend/src/streak/streak.ts, in the same order. */
export const STAGES: Pair[] = [
  ["Hạt đào", "Peach seed"],
  ["Mầm đào", "Sprout"],
  ["Đào non", "Sapling"],
  ["Đào đơm nụ", "Budding tree"],
  ["Đào nở hoa", "Blossoming tree"],
  ["Đào kết trái", "Fruiting tree"],
];

/** Stage of the current streak: it stays a seed below 3 days and goes back when a streak ends. */
export const stageOf = (s: Streak) => Math.max(0, s.badges.filter((b) => b.days <= s.days).length - 1);

/** Daily study streak. Wording stays encouraging: nothing is said about lost or broken streaks. */
export function StreakLine() {
  const { tr } = useLang();
  const [streak, setStreak] = useState<Streak | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => void api<Streak>("/streak").then((s) => alive && s && setStreak(s));
    load();
    // Read again after something was saved on this page, and when the tab comes back (the day may have changed).
    window.addEventListener(CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);

  if (!streak) return null;
  const { days, studiedToday, restToday, badges } = streak;
  const count = tr(`Chuỗi học: ${days} ngày`, `Study streak: ${days} ${days === 1 ? "day" : "days"}`);
  // A badge reached for the first time today gets a word of its own.
  const won = studiedToday ? badges.findIndex((b) => b.days === days && b.earnedOn !== null && b.earnedOn === streak.today) : -1;
  const note =
    won >= 0
      ? tr(`bạn vừa đạt huy hiệu ${STAGES[won][0]} 🎉`, `you just earned the ${STAGES[won][1]} badge 🎉`)
      : studiedToday
        ? tr("hôm nay đã được tính", "today is counted")
        : restToday
          ? tr("hôm nay cứ nghỉ ngơi, chuỗi vẫn giữ nguyên", "rest today, your streak stays as it is")
          : tr("học một chút hôm nay để thêm một ngày", "a little study today adds a day");

  return (
    <>
      <button type="button" className="focus-ring mb-4 flex items-center gap-2 rounded text-left text-sm text-ink-500 hover:text-ink-900" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {/* Decorative: the stage is named in the dialog. */}
        <img src={`/streak/stage-${stageOf(streak) + 1}.webp`} alt="" width={40} height={40} className="h-10 w-10 shrink-0 object-contain" />
        <span>
          {days > 0 ? (
            <>
              <span className="font-semibold text-ink-900">{count}</span> · {note}
            </>
          ) : restToday ? (
            tr("Hôm nay cứ nghỉ ngơi nhé.", "Take it easy today.")
          ) : (
            tr("Học một chút hôm nay để bắt đầu chuỗi ngày.", "A little study today starts your streak.")
          )}
        </span>
      </button>
      <StreakGarden streak={streak} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
