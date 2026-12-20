"use client";

import { Activity, ArrowDownRight, ArrowUpRight, Scale, UserRoundSearch } from "lucide-react";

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
    level: TopicLevel;
  }[];
  skills?: SkillStat[];
  strengths: { title: string; detail: string }[];
  weaknesses: { title: string; detail: string }[];
  habits: { label: string; value: string; tone: "good" | "warn" | "neutral"; detail: string }[];
  selfCheck: string[];
};

export const LEVEL: Record<TopicLevel, { label: string; cls: string }> = {
  strong: { label: "Làm tốt", cls: "bg-emerald-50 text-emerald-700" },
  ok: { label: "Ổn", cls: "bg-slate-100 text-ink-700" },
  weak: { label: "Cần ôn thêm", cls: "bg-rose-50 text-rose-700" },
  insufficient: { label: "Chưa đủ dữ liệu", cls: "bg-slate-100 text-ink-500" },
  untested: { label: "Chưa luyện", cls: "bg-indigo-50 text-indigo-700" },
};
const TONE = { good: "text-emerald-700", warn: "text-rose-700", neutral: "text-ink-900" };

/**
 * Strengths / weaknesses / habits (advisor request #2). Every figure comes from SQL and every sentence from a fixed template:
 * nothing here is written by the LLM. Used on the weekly report (student) and on the mentor's student page.
 */
export function InsightsPanel({ data, who = "self" }: { data: Insights; who?: "self" | "mentor" }) {
  const subject = who === "self" ? "bạn" : "học viên";
  return (
    <section aria-labelledby="insights-heading" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <Scale className="h-5 w-5 text-indigo-600" aria-hidden />
        <h2 id="insights-heading" className="text-base font-semibold text-ink-900">
          Điểm mạnh và điểm yếu
        </h2>
        <span className="pill bg-slate-100 text-ink-500">28 ngày · {data.window.label}</span>
        <span className="pill bg-slate-100 text-ink-500">Tính từ số liệu, không do AI viết</span>
      </div>

      {!data.enoughData ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          Chưa đủ dữ liệu: cần ít nhất 3 câu quiz hoặc 2 bài SQL ở một chủ đề, hoặc một nhiệm vụ đến hạn, để nhận xét về {subject}.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
                <ArrowUpRight className="h-4 w-4" aria-hidden />
                Điểm mạnh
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
                <p className="mt-2 text-sm text-ink-500">Chưa có chủ đề nào đạt từ 80% trở lên với đủ số lần làm.</p>
              )}
            </div>
            <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-rose-800">
                <ArrowDownRight className="h-4 w-4" aria-hidden />
                Cần ôn thêm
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
                <p className="mt-2 text-sm text-ink-500">Không có chủ đề nào dưới 50% hoặc có câu sai 3 lần.</p>
              )}
            </div>
          </div>

          {data.habits.length > 0 && (
            <div className="mt-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-900">
                <Activity className="h-4 w-4 text-indigo-600" aria-hidden />
                Thói quen học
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
                So với hồ sơ {subject} tự khai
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
              <span className="font-semibold text-ink-900">Theo kỹ năng: </span>
              {data.skills
                .filter((s) => s.total > 0)
                .map((s) => `${s.label} đúng ${s.correct}/${s.total}`)
                .join(", ")}
              .
            </p>
          )}

          {data.topics.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <caption className="sr-only">Kết quả theo chủ đề</caption>
                <thead className="bg-muted text-ink-500">
                  <tr>
                    {["Chủ đề", "Quiz", "Thực hành SQL", "Làm lại", "Đánh giá"].map((h) => (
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
                      <td className="px-4 py-2.5 text-ink-700">{t.quiz.total ? `đúng ${t.quiz.correct}/${t.quiz.total}` : "—"}</td>
                      <td className="px-4 py-2.5 text-ink-700">
                        {t.exercise.attempted ? `đạt ${t.exercise.passed}/${t.exercise.attempted} · ${t.exercise.submits} lần nộp` : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-ink-700">
                        {t.retest.pending || t.retest.escalated
                          ? [t.retest.pending && `${t.retest.pending} chờ`, t.retest.escalated && `${t.retest.escalated} sai 3 lần`].filter(Boolean).join(" · ")
                          : "—"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`pill ${LEVEL[t.level].cls}`}>{LEVEL[t.level].label}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-ink-400">Làm tốt: từ 80% ở mọi phần có đủ dữ liệu. Cần ôn thêm: dưới 50%, có câu sai 3 lần, hoặc từ 2 câu chờ làm lại khi chưa đạt 80%.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
