"use client";

import { ArrowRight, CheckCircle2, Circle } from "lucide-react";
import Link from "next/link";
import { setupSteps, useDemo } from "@/lib/demo";
import { realToday } from "@/lib/clock";
import { useLang } from "@/lib/i18n";

// Today page of a new user: list of 4 setup steps following the study cycle (SRS 2.3, steps 1–5).
export function GettingStarted() {
  const { tr } = useLang();
  const { user, setup, nextStep } = useDemo();
  const done = setupSteps.filter((s) => setup[s.key]).length;

  return (
    <div>
      <div className="mb-6">
        <h1 className="page-title">{tr(`Chào ${user.name}, còn ${setupSteps.length - done} bước để bắt đầu học`, `Hi ${user.name}, ${setupSteps.length - done} steps left before you start`)}</h1>
        <p className="mt-1 text-[15px] text-ink-500">{realToday().label} · {tr("Thiết lập một lần cho mỗi mục tiêu, sau đó PersoAI giao nhiệm vụ mỗi ngày.", "Set up once per goal; after that PersoAI gives you a task every day.")}</p>
      </div>

      <section aria-labelledby="gs-heading" className="card max-w-3xl overflow-hidden">
        <div className="border-b border-line px-5 py-4 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="gs-heading" className="text-lg font-semibold text-ink-900">
              {tr("Bắt đầu", "Start")}
            </h2>
            <span className="text-sm font-semibold text-ink-500">
              {done}/{setupSteps.length} {tr("bước", "steps")}
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={setupSteps.length} aria-label={tr("Tiến độ thiết lập", "Setup progress")}>
            <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${(done / setupSteps.length) * 100}%` }} />
          </div>
        </div>
        <ol className="divide-y divide-line">
          {setupSteps.map((s, i) => {
            const isDone = setup[s.key];
            const isNext = nextStep?.key === s.key;
            return (
              <li key={s.key} className={`flex items-start gap-4 px-5 py-4 sm:px-6 ${isNext ? "bg-indigo-50/60" : ""}`}>
                {isDone ? (
                  <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-label={tr("Đã xong", "Done")} />
                ) : (
                  <Circle className={`mt-0.5 h-6 w-6 shrink-0 ${isNext ? "text-indigo-600" : "text-ink-400"}`} aria-label={tr("Chưa làm", "Not started")} />
                )}
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold ${isDone ? "text-ink-500" : "text-ink-900"}`}>
                    {i + 1}. {tr(...s.label)}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-500">{tr(...s.hint)}</p>
                  {/* Narrow screen: the button sits below the description so the text is not squeezed into a narrow column. */}
                  {isNext && (
                    <Link href={s.href} className="btn-primary mt-3 px-3 py-2 sm:hidden">
                      {done === 0 ? tr("Bắt đầu", "Start") : tr("Tiếp tục", "Continue")}
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                </div>
                {isDone ? (
                  <span className="hidden text-sm font-semibold text-emerald-700 sm:inline">{tr("Đã xong", "Done")}</span>
                ) : isNext ? (
                  <Link href={s.href} className="btn-primary hidden shrink-0 px-3 py-2 sm:inline-flex">
                    {done === 0 ? tr("Bắt đầu", "Start") : tr("Tiếp tục", "Continue")}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                ) : (
                  <Link href={s.href} className="hidden shrink-0 text-sm font-semibold text-indigo-600 hover:underline sm:inline">
                    {tr("Xem", "View")}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </section>
      <p className="mt-4 max-w-3xl text-sm text-ink-500">
        {tr("Mọi bản nháp do AI soạn (hồ sơ, lộ trình, kế hoạch) chỉ được lưu khi bạn xác nhận.", "Every AI draft (profile, roadmap, plan) is saved only when you confirm it.")}
      </p>
    </div>
  );
}
