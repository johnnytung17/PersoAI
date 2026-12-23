"use client";

import { ChevronDown, FileText, Info, RotateCcw, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Insights, type SkillStat, type TopicLevel } from "@/components/insights/InsightsPanel";
import { CourseOverview, SkillList } from "@/components/today/CoachPanel";
import { PracticePanel } from "@/components/today/PracticePanel";
import { QuizRunner, QuizSummary, type QuizResult } from "@/components/today/QuizRunner";
import { BankPractice } from "@/components/study/BankPractice";
import { QuestionBankPanel } from "@/components/study/QuestionBankPanel";
import { apiOrError } from "@/lib/api";
import { useCourseChoice } from "@/lib/courses";
import type { QuizItem } from "@/lib/mock";

type Overview = {
  course: string;
  documents: { id: number; name: string; topics: number }[];
  insights: Insights;
  redo: number;
  redoSql: number;
  quota: { used: number; max: number };
  maxDocuments: number;
  provided: number;
  chapters: { name: string | null; n: number }[];
};
type Quiz = { items: QuizItem[]; note: string | null; all?: boolean };
type Topic = Insights["topics"][number];

// Weak first, then what has never been practised: the order in which a topic deserves attention.
const ORDER: TopicLevel[] = ["weak", "untested", "insufficient", "ok", "strong"];
const COUNTS = [5, 10];

export function StudyView() {
  const { courses, courseId, setCourseId } = useCourseChoice();
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [source, setSource] = useState<"docs" | "bank" | null>(null); // null = decide from what the course has
  const [bankOpen, setBankOpen] = useState(false);
  const [results, setResults] = useState<QuizResult[] | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  // The course on screen when a request started: an answer for another course is dropped.
  const current = useRef(courseId);
  current.current = courseId;

  const load = useCallback(async (course: string) => {
    const r = await apiOrError<Overview>(`/study/overview?course=${encodeURIComponent(course)}`);
    if (current.current !== course) return;
    setLoadError(r.error);
    if (!r.data) return;
    setData(r.data);
    const docs = r.data.documents;
    setPicked((p) => (p.some((id) => docs.some((d) => d.id === id)) ? p.filter((id) => docs.some((d) => d.id === id)) : docs.slice(0, 1).map((d) => d.id)));
  }, []);

  const hasCourse = !!courses?.length;
  useEffect(() => {
    if (!hasCourse) return;
    setData(null);
    setQuiz(null);
    setSqlOpen(false);
    setResults(null);
    setError(null);
    setSource(null);
    setBankOpen(false);
    void load(courseId);
  }, [hasCourse, courseId, load]);

  function open(q: Quiz) {
    setResults(null);
    setSaveError(null);
    setQuiz(q);
    top.current?.scrollIntoView({ block: "start" });
  }

  async function generate(label: string, body: { documentIds?: number[]; topicIds?: number[]; skill?: SkillStat["skill"] }) {
    const course = courseId;
    setBusy(label);
    setError(null);
    const r = await apiOrError<{ items: QuizItem[]; requested: number }>("/study/quiz", { method: "POST", body: { course, count, ...body } });
    setBusy(null);
    if (current.current !== course) return;
    if (!r.data) return setError(r.error);
    const { items, requested } = r.data;
    open({ items, note: items.length < requested ? `Tạo được ${items.length}/${requested} câu: các câu không có bằng chứng rõ trong tài liệu đã bị loại.` : null });
  }

  // A round from the questions the student uploaded (5 or 10): the ones never answered come first.
  async function practiceBank(n: number | "all", chapter?: string): Promise<string | null> {
    const course = courseId;
    setBusy("bank");
    setError(null);
    const r = await apiOrError<{ items: QuizItem[]; requested: number }>("/study/bank/practice", { method: "POST", body: { course, count: n, ...(chapter === undefined ? {} : { chapter }) } });
    setBusy(null);
    if (current.current !== course) return null;
    if (!r.data) return r.error ?? "Chưa tạo được bài luyện.";
    const { items, requested } = r.data;
    open({ items, note: items.length < requested ? `Phần bạn chọn chỉ có ${items.length} câu nên bài luyện có ${items.length} câu.` : null });
    return null;
  }

  // Reviews due today; `all` mixes every course in one round.
  async function redo(all = false) {
    const course = courseId;
    setBusy("redo");
    setError(null);
    const r = await apiOrError<{ items: QuizItem[] }>(`/study/redo?course=${all ? "all" : encodeURIComponent(course)}`);
    setBusy(null);
    if (current.current !== course) return;
    if (r.data && !r.data.items.length && all && data?.redoSql) return setSqlOpen(true); // the bell: only SQL exercises are due
    if (!r.data?.items.length) return setError(r.error ?? "Hôm nay không còn câu nào cần làm lại.");
    open({ items: r.data.items, note: null, all });
  }

  // Links from "Nên làm hôm nay" and the bell: ?on=1 starts the reviews, ?sql=1 the SQL ones, ?chu-de=<id> writes questions for that topic.
  const started = useRef(false);
  useEffect(() => {
    if (!data || started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const topic = data.insights.topics.find((t) => t.topicId !== null && String(t.topicId) === q.get("chu-de"));
    if (q.get("sql")) setSqlOpen(true);
    else if (q.get("on")) void redo(true);
    else if (topic) void generate(`t${topic.topicId}`, { topicIds: [topic.topicId!] });
    if (q.size) window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function finish(rs: QuizResult[]) {
    setResults(rs);
    await save(rs);
  }

  async function save(rs: QuizResult[]) {
    const course = courseId;
    setSaveError(null);
    const answers = rs.filter((r) => !r.flagged).map((r) => ({ itemId: Number(r.id), choice: r.choice, hintUsed: r.hintUsed }));
    if (answers.length) {
      const r = await apiOrError("/study/finish", { method: "POST", body: { course: quiz?.all ? "all" : course, answers } });
      if (r.error) return setSaveError(r.error);
    }
    await load(course);
  }

  if (courses === undefined) return <Plain>Đang tải…</Plain>;
  if (courses === null) return <Plain card>Không kết nối được máy chủ nên chưa tải được dữ liệu luyện tập. Hãy thử tải lại trang.</Plain>;
  if (!courses.length)
    return (
      <Plain card>
        Bạn chưa có môn học nào. <CoursesLink>Thêm môn và tải tài liệu</CoursesLink> để bắt đầu luyện tập.
      </Plain>
    );

  const course = courses.find((c) => c.id === courseId);

  if (quiz)
    return (
      <div ref={top} className="max-w-2xl scroll-mt-32">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink-500">{quiz.all ? "Ôn lại câu sai của mọi môn" : course?.name}</p>
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setQuiz(null)}>
            {results ? "Về trang luyện tập" : "Thoát, không lưu kết quả"}
          </button>
        </div>
        {quiz.note && !results && <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{quiz.note}</p>}
        {!results ? (
          <QuizRunner key={quiz.items.map((i) => i.id).join()} items={quiz.items} onFinish={finish} />
        ) : (
          <div className="space-y-4">
            <QuizSummary results={results} wrongNote="vào lịch ôn: làm lại từ ngày mai, trả lời đúng thì hỏi lại sau 3, 7 rồi 16 ngày." />
            {saveError && (
              <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
                Chưa lưu được kết quả: {saveError}{" "}
                <button type="button" className="font-semibold underline" onClick={() => void save(results)}>
                  Lưu lại
                </button>
              </p>
            )}
            <button type="button" className="btn-primary" onClick={() => setQuiz(null)}>
              Xem điểm mạnh và phần cần ôn
            </button>
          </div>
        )}
      </div>
    );

  if (sqlOpen)
    return (
      <div ref={top} className="scroll-mt-32">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink-500">Bài SQL đến hạn làm lại. Làm đúng thì hỏi lại sau 3, 7 rồi 16 ngày; làm sai thì hỏi lại ngày mai.</p>
          <button
            type="button"
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => {
              setSqlOpen(false);
              void load(courseId);
            }}
          >
            Về trang luyện tập
          </button>
        </div>
        <div className="card p-4 sm:p-6">
          <PracticePanel review />
        </div>
      </div>
    );

  const head = (
    <section aria-label="Luyện tập" className="mb-5 rounded-lg border border-line bg-white p-4 shadow-lift sm:px-6 sm:py-5">
      <header className="min-w-0">
        <h1 className="page-title">Luyện tập</h1>
        <p className="mt-0.5 text-sm text-ink-500">
          {courses.length > 1 && `${courses.length} môn · `}
          {data ? `${course?.name ?? ""} · ${data.documents.length} tài liệu · ${data.provided} câu của bạn` : "Câu hỏi tạo từ tài liệu của bạn, kèm nguồn để kiểm tra lại."}
        </p>
      </header>
      {courses.length > 1 && (
        <div className="scrollbar-thin mt-3 flex gap-2 overflow-x-auto p-0.5" role="group" aria-label="Chọn môn học">
          {courses.map((c) => {
            const on = c.id === courseId;
            const due = on && data ? data.redo + data.redoSql : 0;
            const own = on && data && c.documents === 0 && data.provided > 0;
            const note = due > 0 ? `${due} mục cần ôn` : own ? `${data.provided} câu của bạn` : c.documents === 0 ? "thiếu tài liệu" : `${c.documents} tài liệu`;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                title={c.label}
                onClick={() => setCourseId(c.id)}
                className={`focus-ring shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${on ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"}`}
              >
                {c.name}
                <span className={`ml-2 text-xs font-normal ${due > 0 || (c.documents === 0 && !own) ? "text-amber-700" : "text-ink-500"}`}>{note}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );

  if (!data)
    return (
      <>
        {head}
        {loadError ? <Notice>{loadError}</Notice> : <p className="text-sm text-ink-500">Đang tải…</p>}
      </>
    );

  const topics = [...data.insights.topics].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level) || a.topic.localeCompare(b.topic, "vi"));
  const outOfQuota = data.quota.used >= data.quota.max;
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const noDocs = data.documents.length === 0;
  const mode = source ?? (noDocs && data.provided > 0 ? "bank" : "docs");
  const due = data.redo > 0 || data.redoSql > 0;
  const tile = (n: number, label: string, tone: string) => (
    <div className={`rounded-lg px-3 py-2 ${tone}`}>
      <p className="text-xl font-semibold">{n}</p>
      <p className="text-xs">{label}</p>
    </div>
  );
  const levelCount = (level: TopicLevel) => topics.filter((t) => t.level === level).length;

  return (
    <div ref={top} className="scroll-mt-32">
      {head}
      {due && (
        <section aria-label="Việc cần ôn hôm nay" className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3">
          <RotateCcw className="h-5 w-5 shrink-0 text-amber-700" aria-hidden />
          <p className="min-w-0 flex-1 basis-60 text-sm text-ink-900">
            <span className="font-semibold">
              Hôm nay cần ôn: {[data.redo > 0 && `${data.redo} câu trắc nghiệm`, data.redoSql > 0 && `${data.redoSql} bài SQL`].filter(Boolean).join(" + ")}.
            </span>{" "}
            <span className="text-ink-700">{data.redo > 0 ? "Làm xong mới tạo được câu hỏi mới của môn này." : "Viết lại câu lệnh để xem bạn còn nhớ không."}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {data.redo > 0 && (
              <button type="button" className="btn-primary px-3 py-1.5" disabled={busy !== null} onClick={() => void redo()}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Làm lại {data.redo} câu
              </button>
            )}
            {data.redoSql > 0 && (
              <button type="button" className={`${data.redo > 0 ? "btn-secondary" : "btn-primary"} px-3 py-1.5`} disabled={busy !== null} onClick={() => setSqlOpen(true)}>
                Làm lại {data.redoSql} bài SQL
              </button>
            )}
          </div>
        </section>
      )}

      <div className="mb-5">
        <QuestionBankPanel course={courseId} courseName={course?.name ?? ""} provided={data.provided} onChanged={() => void load(courseId)} chapters={data.chapters} open={bankOpen} onOpenChange={setBankOpen} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-labelledby="make-quiz" className="card p-5 sm:p-6">
          <h2 id="make-quiz" className="text-base font-semibold text-ink-900">
            Bắt đầu luyện
          </h2>
          <div role="group" aria-label="Nguồn câu hỏi" className="mt-3 flex gap-1 rounded-lg bg-slate-100 p-1">
            {([
              ["docs", "Từ tài liệu"],
              ["bank", `Bộ câu hỏi của bạn${data.provided ? ` (${data.provided})` : ""}`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => setSource(id)}
                className={`focus-ring min-w-0 flex-1 rounded-md px-2 py-1.5 text-sm transition ${mode === id ? "border border-line bg-white font-semibold text-ink-900" : "text-ink-500 hover:text-ink-900"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "bank" ? (
            <BankPractice provided={data.provided} chapters={data.chapters} practicing={busy === "bank"} disabled={busy !== null} onPractice={practiceBank} onManage={() => setBankOpen(true)} />
          ) : noDocs ? (
            <p className="mt-4 text-sm text-ink-700">
              Môn {course?.name} chưa có tài liệu nào dùng được. <CoursesLink>Tải tài liệu lên</CoursesLink> (PDF có chữ, DOCX hoặc TXT).
            </p>
          ) : (
            <>
              <fieldset className="mt-4" disabled={busy !== null}>
                <legend className="text-sm text-ink-500">Chọn tối đa {data.maxDocuments} tài liệu</legend>
                <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
                  {data.documents.map((d) => (
                    <li key={d.id}>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-sm hover:bg-slate-50">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600"
                          checked={picked.includes(d.id)}
                          disabled={!picked.includes(d.id) && picked.length >= data.maxDocuments}
                          onChange={() => toggle(d.id)}
                        />
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden />
                        <span className="min-w-0 flex-1 break-words text-ink-900">{d.name}</span>
                        {d.topics > 0 && <span className="shrink-0 text-xs text-ink-500">{d.topics} chủ đề</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              <div role="group" aria-label="Số câu" className="mt-4 flex gap-2">
                {COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={count === n}
                    disabled={busy !== null}
                    onClick={() => setCount(n)}
                    className={`focus-ring rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${count === n ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"}`}
                  >
                    {n} câu
                  </button>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" className="btn-primary" disabled={busy !== null || !picked.length || outOfQuota} onClick={() => void generate("docs", { documentIds: picked })}>
                  <Sparkles className="h-4 w-4" aria-hidden />
                  {busy === "docs" ? "Đang tạo câu hỏi…" : "Tạo câu hỏi"}
                </button>
                <span className="text-xs text-ink-500">
                  Đã tạo {data.quota.used}/{data.quota.max} bài trong 24 giờ
                </span>
              </div>
            </>
          )}
          {busy && busy !== "redo" && busy !== "bank" && (
            <p className="mt-3 text-sm text-ink-500" role="status">
              AI đang đọc tài liệu, soạn câu hỏi rồi tự giải lại để loại câu sai. Bạn chờ một chút nhé.
            </p>
          )}
          {error && (
            <p className="mt-3 text-sm text-rose-700" role="alert">
              {error}
            </p>
          )}
          {mode === "docs" && !noDocs && <p className="mt-3 text-xs text-ink-500">Câu hỏi do AI soạn, có thể còn sót lỗi; gặp câu sai hãy bấm “Báo lỗi câu này”.</p>}
        </section>

        <section aria-labelledby="topic-progress" className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="topic-progress" className="text-base font-semibold text-ink-900">
                Điểm mạnh và phần cần ôn
              </h2>
              <p className="mt-1 text-sm text-ink-500">28 ngày gần đây ({data.insights.window.label}), tính từ câu trả lời của bạn, không do AI đánh giá.</p>
            </div>
            <button type="button" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline" aria-expanded={howOpen} onClick={() => setHowOpen((v) => !v)}>
              <Info className="h-4 w-4" aria-hidden /> Cách tính
            </button>
          </div>
          {howOpen && (
            <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-ink-700">
              Làm tốt: đúng từ 80%. Cần ôn thêm: dưới 50%, có câu sai 3 lần, hoặc từ 2 câu chờ làm lại khi chưa đạt 80%. Cần ít nhất 3 câu để đánh giá.
            </p>
          )}
          {topics.length === 0 ? (
            <p className="mt-4 text-sm text-ink-700">Chưa có chủ đề nào. Hãy tạo câu hỏi đầu tiên: các chủ đề trong tài liệu sẽ hiện ở đây.</p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {tile(levelCount("weak"), "cần ôn thêm", "bg-rose-50 text-rose-800")}
                {tile(levelCount("untested"), "chưa luyện", "bg-slate-100 text-ink-900")}
                {tile(levelCount("ok") + levelCount("insufficient"), "đang theo dõi", "bg-slate-100 text-ink-900")}
                {tile(levelCount("strong"), "làm tốt", "bg-emerald-50 text-emerald-800")}
              </div>
              <TopicList topics={topics} busy={busy} disabled={busy !== null || outOfQuota} onPractice={(id) => void generate(`t${id}`, { topicIds: [id] })} />
            </>
          )}
          {data.documents.length > 0 && (
            <details className="group mt-2 border-t border-line">
              <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-semibold text-ink-900 [&::-webkit-details-marker]:hidden">
                Theo kỹ năng
                <ChevronDown className="ml-auto h-4 w-4 text-ink-500 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <SkillList
                skills={data.insights.skills ?? []}
                busy={busy}
                disabled={busy !== null || outOfQuota || !picked.length}
                onPractice={(skill) => void generate(skill, { documentIds: picked, skill })}
              />
              <p className="mt-1 pb-2 text-xs text-ink-500">Câu hỏi lấy từ các tài liệu đang chọn. Nhãn kỹ năng do AI gắn khi soạn câu hỏi; câu cũ chưa có nhãn nên không được tính.</p>
            </details>
          )}
        </section>
      </div>

      <CourseOverview />
    </div>
  );
}

const DOT: Record<TopicLevel, { dot: string; bar: string; label: string }> = {
  weak: { dot: "bg-rose-500", bar: "bg-rose-500", label: "Cần ôn thêm" },
  untested: { dot: "bg-indigo-600", bar: "bg-indigo-600", label: "Chưa luyện" },
  insufficient: { dot: "bg-slate-400", bar: "bg-slate-400", label: "Chưa đủ dữ liệu" },
  ok: { dot: "bg-slate-500", bar: "bg-slate-500", label: "Ổn" },
  strong: { dot: "bg-emerald-500", bar: "bg-emerald-500", label: "Làm tốt" },
};
const LIST_LIMIT = 6;

function TopicList({ topics, busy, disabled, onPractice }: { topics: Topic[]; busy: string | null; disabled: boolean; onPractice: (id: number) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? topics : topics.slice(0, LIST_LIMIT);
  return (
    <>
      <ul className="mt-3">
        {shown.map((t) => (
          <TopicRow key={t.topic} t={t} busy={busy} disabled={disabled} onPractice={onPractice} />
        ))}
      </ul>
      {topics.length > LIST_LIMIT && (
        <button type="button" className="mb-2 mt-1 text-sm text-indigo-600 hover:underline" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Thu gọn" : `Xem tất cả ${topics.length} chủ đề`}
        </button>
      )}
    </>
  );
}

function TopicRow({ t, busy, disabled, onPractice }: { t: Topic; busy: string | null; disabled: boolean; onPractice: (id: number) => void }) {
  const facts = [
    t.quiz.total > 0 && `đúng ${t.quiz.correct}/${t.quiz.total} câu`,
    t.exercise.attempted > 0 && `bài SQL đạt ${t.exercise.passed}/${t.exercise.attempted}`,
    t.retest.pending > 0 && `${t.retest.pending} câu chờ làm lại`,
    t.retest.escalated > 0 && `${t.retest.escalated} câu sai 3 lần`,
  ].filter(Boolean);
  const d = DOT[t.level];
  const pct = t.quiz.total > 0 ? Math.round((t.quiz.correct / t.quiz.total) * 100) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${d.dot}`} title={d.label} aria-hidden />
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
          {t.topic}
          <span className="sr-only">{d.label}</span>
          {t.trend === "up" && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-emerald-700">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden />
              tiến bộ 7 ngày qua
            </span>
          )}
          {t.trend === "down" && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-rose-700">
              <TrendingDown className="h-3.5 w-3.5" aria-hidden />
              giảm 7 ngày qua
            </span>
          )}
        </p>
        <p className="mt-0.5 break-words text-xs text-ink-500">{[...facts, t.documents.join(", ")].filter(Boolean).join(" · ")}</p>
      </div>
      {pct !== null && (
        <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`Đúng ${pct}%`}>
          <div className={`h-full ${d.bar}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {t.topicId !== null && (
        <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={disabled} onClick={() => onPractice(t.topicId!)} aria-label={`Luyện chủ đề ${t.topic}`}>
          {busy === `t${t.topicId}` ? "Đang tạo…" : "Luyện"}
        </button>
      )}
    </li>
  );
}

function Plain({ children, card = false }: { children: React.ReactNode; card?: boolean }) {
  return (
    <>
      <h1 className="page-title mb-4">Luyện tập</h1>
      {card ? <Notice>{children}</Notice> : <p className="text-sm text-ink-500">{children}</p>}
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="card p-5 text-sm text-ink-700">{children}</p>;
}

function CoursesLink({ children }: { children: React.ReactNode }) {
  return (
    <Link href="/mon-hoc" className="font-semibold text-indigo-600 hover:underline">
      {children}
    </Link>
  );
}
