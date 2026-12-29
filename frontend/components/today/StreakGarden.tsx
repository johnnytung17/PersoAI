"use client";

import { Check, Lock } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { useLang } from "@/lib/i18n";
import { STAGES, stageOf, type Streak } from "./StreakLine";

const ddmmyyyy = (d: string) => d.split("-").reverse().join("/");

/** The peach tree of the current streak, its six stages, and the badges of the longest streak (those are never lost). */
export function StreakGarden({ streak, open, onClose }: { streak: Streak; open: boolean; onClose: () => void }) {
  const { tr } = useLang();
  const stage = stageOf(streak);
  const complete = streak.badges.every((b) => b.earnedOn);
  return (
    <Modal open={open} onClose={onClose} size="lg" title={tr("Vườn đào của bạn", "Your peach garden")} description={tr(`Chuỗi hiện tại ${streak.days} ngày · dài nhất ${streak.best} ngày`, `Current streak ${streak.days} · longest ${streak.best}`)}>
      <div className="rounded-xl bg-[#0f0f11] px-3 py-4 text-center text-[#ece8e0]">
        <h3 className="text-sm text-[#d9b978]">{complete ? tr("Đào cổ thụ", "Ancient peach tree") : tr(...STAGES[stage])}</h3>
        <img src={complete ? "/streak/ancient.webp" : `/streak/stage-${stage + 1}.webp`} alt="" className="mx-auto mt-1 h-52 w-full object-contain" />

        <ul className="mt-3 grid grid-cols-6 items-end gap-1" aria-label={tr("Các giai đoạn của cây", "Tree stages")}>
          {STAGES.map((name, i) => (
            <li key={name[0]} aria-current={i === stage ? "step" : undefined}>
              <img src={`/streak/stage-${i + 1}.webp`} alt="" className="mx-auto aspect-square w-full object-contain" />
              <span className={`block text-[11px] leading-tight ${i === stage ? "font-semibold text-[#ffd98a]" : "text-[#b9b6b0]"}`}>{tr(...name)}</span>
            </li>
          ))}
        </ul>

        <h3 className="mt-5 text-sm text-[#d9b978]">{tr("Huy hiệu", "Badges")}</h3>
        <ul className="mt-2 grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-6">
          {streak.badges.map((b, i) => (
            <li key={b.days}>
              <img src={`/streak/badge-${i + 1}.webp`} alt="" className="mx-auto h-20 w-20 object-contain" />
              <span className="mt-1 block text-xs">{tr(...STAGES[i])}</span>
              <span className="block text-[11px] text-[#b9b6b0]">{tr(`${b.days} ngày`, `${b.days} ${b.days === 1 ? "day" : "days"}`)}</span>
              <span className={`flex items-center justify-center gap-1 text-[11px] ${b.earnedOn ? "text-emerald-300" : "text-[#8d8d95]"}`}>
                {b.earnedOn ? <Check className="h-3 w-3" aria-hidden /> : <Lock className="h-3 w-3" aria-hidden />}
                {b.earnedOn ? <span aria-label={tr(`Đạt ngày ${ddmmyyyy(b.earnedOn)}`, `Earned on ${ddmmyyyy(b.earnedOn)}`)}>{ddmmyyyy(b.earnedOn)}</span> : tr("chưa đạt", "not yet")}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
