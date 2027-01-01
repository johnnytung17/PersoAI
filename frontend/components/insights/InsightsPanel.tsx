"use client";

import { Activity, ArrowDownRight, ArrowUpRight, Scale, UserRoundSearch } from "lucide-react";

import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

export type TopicLevel = "strong" | "ok" | "weak" | "insufficient" | "untested";
export type SkillStat = { skill: "remember" | "understand" | "apply" | "analyze"; label: string; correct: number; total: number; level: TopicLevel };
export type Insights = {
  course: string;
  window: { start: string; end: string; label: string };
  enoughData: boolean;
  topics: {
    topic: string;
    /** set when the topic was found in the student's documents */
    topicId: number | null;
    documents: string[];
    trend: "up" | "down" | null;
    quiz: { correct: number; total: number; hints: number };
    exercise: { passed: number; attempted: number; submits: number };
    retest: { pending: number; escalated: number };
    /** the lesson of the topic that went worst, when less than half was right */
    weakest?: { title: string; correct: number; total: number } | null;
    level: TopicLevel;
  }[];
  skills?: SkillStat[];
  strengths: { title: string; detail: string }[];
  weaknesses: { title: string; detail: string }[];
  habits: { label: string; value: string; tone: "good" | "warn" | "neutral"; detail: string }[];
  selfCheck: string[];
};

export const LEVEL: Record<TopicLevel, { label: Pair; cls: string }> = {
  strong: { label: ["Làm tốt", "Strong"], cls: "bg-emerald-50 text-emerald-700" },
  ok: { label: ["Ổn", "OK"], cls: "bg-slate-100 text-ink-700" },
  weak: { label: ["Cần ôn thêm", "Needs review"], cls: "bg-rose-50 text-rose-700" },
  insufficient: { label: ["Chưa đủ dữ liệu", "Not enough data"], cls: "bg-slate-100 text-ink-500" },
  untested: { label: ["Chưa luyện", "Not practised"], cls: "bg-indigo-50 text-indigo-700" },
};
const TONE = { good: "text-emerald-700", warn: "text-rose-700", neutral: "text-ink-900" };

/**
 * Strengths / weaknesses / habits (advisor request #2). Every figure comes from SQL and every sentence from a fixed template:
 * nothing here is written by the LLM. Used on the weekly report (student) and on the mentor's student page.
 */
export function InsightsPanel({ data, who = "self" }: { data: Insights; who?: "self" | "mentor" }) {
  const { tr } = useLang();
  const subject = who === "self" ? tr("bạn", "you") : tr("học viên", "the student");
  return (
    <section aria-labelledby="insights-heading" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <Scale className="h-5 w-5 text-indigo-600" aria-hidden />
        <h2 id="insights-heading" className="text-base font-semibold text-ink-900">
          {tr("Điểm mạnh và điểm yếu", "Strengths and weaknesses")}
        </h2>
        <span className="pill bg-slate-100 text-ink-500">{tr("28 ngày", "28 days")} · {data.window.label}</span>
        <span className="pill bg-slate-100 text-ink-500">{tr("Tính từ số liệu, không do AI viết", "Computed from your data, not written by AI")}</span>
      </div>

      {!data.enoughData ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          {tr(`Chưa đủ dữ liệu: cần ít nhất 3 câu quiz hoặc 2 bài SQL ở một chủ đề, hoặc một nhiệm vụ đến hạn, để nhận xét về ${subject}.`, `Not enough data yet: at least 3 quiz questions or 2 SQL exercises in one topic, or one due task, are needed to assess ${subject}.`)}
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
                <ArrowUpRight className="h-4 w-4" aria-hidden />
                {tr("Điểm mạnh", "Strengths")}
              </h3>
              {data.strengths.length ? (
                <ul className="mt-2 space-y-2 text-sm">
                  {data.strengths.map((s) => (
                    <li key={s.title}>
                      <span className="font-semibold text-ink-900">{s.title}</span>
                      <span className="text-ink-700"> · {s.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-ink-500">{tr("Chưa có chủ đề nào đạt từ 80% trở lên với đủ số lần làm.", "No topic has reached 80% with enough attempts yet.")}</p>
              )}
            </div>
            <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-rose-800">
                <ArrowDownRight className="h-4 w-4" aria-hidden />
                {tr("Cần ôn thêm", "Needs review")}
              </h3>
              {data.weaknesses.length ? (
                <ul className="mt-2 space-y-2 text-sm">
                  {data.weaknesses.map((s) => (
                    <li key={s.title}>
                      <span className="font-semibold text-ink-900">{s.title}</span>
                      <span className="text-ink-700"> · {s.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-ink-500">{tr("Không có chủ đề nào dưới 50% hoặc có câu sai 3 lần.", "No topic is below 50% or has a question missed 3 times.")}</p>
              )}
            </div>
          </div>

          {data.habits.length > 0 && (
            <div className="mt-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
                <Activity className="h-4 w-4 text-indigo-600" aria-hidden />
                {tr("Thói quen học", "Study habits")}
              </h3>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {data.habits.map((h) => (
                  <div key={h.label} className="rounded-lg border border-line p-3">
                    <p className="text-xs font-semibold text-ink-500">{h.label}</p>
                    <p className={`mt-1 text-xl font-semibold ${TONE[h.tone]}`}>{h.value}</p>
                    <p className="mt-1 text-xs text-ink-500">{h.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.selfCheck.length > 0 && (
            <div className="mt-5 rounded-lg bg-indigo-50/60 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
                <UserRoundSearch className="h-4 w-4 text-indigo-600" aria-hidden />
                {tr(`So với hồ sơ ${subject} tự khai`, who === "self" ? "Compared with your own profile" : "Compared with the student's own profile")}
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-700">
                {data.selfCheck.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}

          {data.skills?.some((s) => s.total > 0) && (
            <p className="mt-5 text-sm text-ink-700">
              <span className="font-semibold text-ink-900">{tr("Theo kỹ năng: ", "By skill: ")}</span>
              {data.skills
                .filter((s) => s.total > 0)
                .map((s) => tr(`${s.label} đúng ${s.correct}/${s.total}`, `${s.label} ${s.correct}/${s.total} correct`))
                .join(", ")}
              .
            </p>
          )}

          {data.topics.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <caption className="sr-only">{tr("Kết quả theo chủ đề", "Results by topic")}</caption>
                <thead className="bg-muted text-ink-500">
                  <tr>
                    {[tr("Chủ đề", "Topic"), "Quiz", "Lab SQL", tr("Làm lại", "Redo"), tr("Đánh giá", "Level")].map((h) => (
                      <th key={h} scope="col" className="px-4 py-2.5 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.topics.map((t) => (
                    <tr key={t.topic} className="border-t border-line">
                      <th scope="row" className="px-4 py-2.5 font-semibold text-ink-900">
                        {t.topic}
                      </th>
                      <td className="px-4 py-2.5 text-ink-700">{t.quiz.total ? tr(`đúng ${t.quiz.correct}/${t.quiz.total}`, `${t.quiz.correct}/${t.quiz.total} correct`) : "—"}
                        {t.weakest && <span className="block text-xs text-rose-700">{tr(`Yếu nhất: ${t.weakest.title} ${t.weakest.correct}/${t.weakest.total}`, `Weakest: ${t.weakest.title} ${t.weakest.correct}/${t.weakest.total}`)}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-ink-700">
                        {t.exercise.attempted ? tr(`đạt ${t.exercise.passed}/${t.exercise.attempted} · ${t.exercise.submits} lần nộp`, `passed ${t.exercise.passed}/${t.exercise.attempted} · ${t.exercise.submits} submissions`) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-ink-700">
                        {t.retest.pending || t.retest.escalated
                          ? [t.retest.pending && tr(`${t.retest.pending} chờ`, `${t.retest.pending} waiting`), t.retest.escalated && tr(`${t.retest.escalated} sai 3 lần`, `${t.retest.escalated} missed 3×`)].filter(Boolean).join(" · ")
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`pill ${LEVEL[t.level].cls}`}>{tr(...LEVEL[t.level].label)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-ink-400">{tr("Làm tốt: từ 80% ở mọi phần có đủ dữ liệu. Cần ôn thêm: dưới 50%, có câu sai 3 lần, hoặc từ 2 câu chờ làm lại khi chưa đạt 80%.", "Strong: 80% or more in every part with enough data. Needs review: below 50%, a question missed 3 times, or 2+ waiting redos while under 80%.")}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
