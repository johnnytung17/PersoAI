"use client";

import { ChevronDown, ChevronRight, FileText, Info, MessageSquareText, RotateCcw, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Insights, type SkillStat, type TopicLevel } from "@/components/insights/InsightsPanel";
import { CourseOverview, SkillList } from "@/components/today/CoachPanel";
import { PracticePanel } from "@/components/today/PracticePanel";
import { QuizRunner, QuizSummary, type QuizResult } from "@/components/today/QuizRunner";
import { BankPractice } from "@/components/study/BankPractice";
import { QuestionBankPanel } from "@/components/study/QuestionBankPanel";
import { OfflineState } from "@/components/ui/OfflineState";
import { apiOrError } from "@/lib/api";
import { useCourseChoice } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { forgetRound, keepRound, unsavedRounds, type PracticeRound } from "@/lib/kept";
import type { QuizItem } from "@/lib/mock";

import type { Pair } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";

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
  placement: { total: number; placed: number; pending: number; running: boolean };
};
type Quiz = { items: QuizItem[]; note: string | null; all?: boolean };
type Topic = Insights["topics"][number];

// Weak first, then what has never been practised: the order in which a topic deserves attention.
const ORDER: TopicLevel[] = ["weak", "untested", "insufficient", "ok", "strong"];
const COUNTS = [5, 10];

export function StudyView() {
  const { tr } = useLang();
  const { courses, courseId, reload } = useCourseChoice();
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
  const { user } = useDemo();
  const email = user.email;
  const [unsaved, setUnsaved] = useState<PracticeRound[]>([]); // finished rounds the server does not have yet, also from an earlier visit
  const [saving, setSaving] = useState(false);
  useEffect(() => setUnsaved(email ? unsavedRounds(email) : []), [email]);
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
    const r = await apiOrError<{ items: QuizItem[]; requested: number; otherSkill?: boolean }>("/study/quiz", { method: "POST", body: { course, count, ...body } });
    setBusy(null);
    if (current.current !== course) return;
    if (!r.data) return setError(r.error);
    const { items, requested, otherSkill } = r.data;
    const skillNote = otherSkill ? tr("Tài liệu chưa có đủ nội dung cho kỹ năng bạn chọn, nên bài này có câu thuộc kỹ năng khác.", "The materials do not have enough for the skill you chose, so this set has questions of other skills.") : null;
    const fewNote = items.length < requested ? tr(`Tạo được ${items.length}/${requested} câu: các câu không có bằng chứng rõ trong tài liệu đã bị loại.`, `Created ${items.length}/${requested} questions: those without clear evidence in the materials were dropped.`) : null;
    open({ items, note: [skillNote, fewNote].filter(Boolean).join(" ") || null });
  }

  // A round from the questions the student uploaded (5 or 10): the ones never answered come first.
  async function practiceBank(n: number | "all", chapter?: string): Promise<string | null> {
    const course = courseId;
    setBusy("bank");
    setError(null);
    const r = await apiOrError<{ items: QuizItem[]; requested: number }>("/study/bank/practice", { method: "POST", body: { course, count: n, ...(chapter === undefined ? {} : { chapter }) } });
    setBusy(null);
    if (current.current !== course) return null;
    if (!r.data) return r.error ?? tr("Chưa tạo được bài luyện.", "Could not create the practice set.");
    const { items, requested } = r.data;
    open({ items, note: items.length < requested ? tr(`Phần bạn chọn chỉ có ${items.length} câu nên bài luyện có ${items.length} câu.`, `Your selection has only ${items.length} questions, so the set has ${items.length}.`) : null });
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
    if (!r.data?.items.length) return setError(r.error ?? tr("Hôm nay không còn câu nào cần làm lại.", "Nothing left to redo today."));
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
    const round = { id: `${Date.now()}`, course: quiz?.all ? "all" : courseId, results: rs };
    setUnsaved((list) => [...list, round]);
    if (email) keepRound(email, round); // before the request: closing the page while it runs must not lose it
    await save([round]);
  }

  function drop(id: string) {
    if (email) forgetRound(email, id);
    setUnsaved((list) => list.filter((r) => r.id !== id));
  }

  /** Each round is sent on its own, so one the server refuses does not hold back the others. */
  async function save(rounds: PracticeRound[]) {
    const course = courseId;
    setSaveError(null);
    setSaving(true);
    for (const round of rounds) {
      const answers = round.results.filter((r) => !r.flagged).map((r) => ({ itemId: Number(r.id), choice: r.choice, hintUsed: r.hintUsed }));
      const r = answers.length ? await apiOrError("/study/finish", { method: "POST", body: { course: round.course, answers } }) : null;
      if (r?.error) setSaveError(r.error);
      else drop(round.id);
    }
    setSaving(false);
    await load(course);
  }

  const saveBanner = unsaved.length > 0 && !saving && (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
      <span className="min-w-[220px] flex-1">
        {tr(`Có ${unsaved.length} bài luyện chưa lưu được nên chưa tính vào điểm mạnh và lịch ôn.`, `${unsaved.length} practice ${unsaved.length === 1 ? "round is" : "rounds are"} not saved, so they do not count towards your strengths and review schedule.`)} {saveError}
      </span>
      <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => void save(unsaved)}>
        {tr("Lưu lại", "Save again")}
      </button>
      {saveError && (
        <button type="button" className="btn-ghost px-3 py-1.5" onClick={() => unsaved.forEach((r) => drop(r.id))}>
          {tr("Bỏ kết quả này", "Discard")}
        </button>
      )}
    </div>
  );

  if (courses === undefined) return <Plain>{tr("Đang tải…", "Loading…")}</Plain>;
  if (courses === null) return <OfflineState onRetry={reload} />;
  if (!courses.length)
    return (
      <Plain card>
        {tr("Bạn chưa có môn học nào.", "You have no course yet.")} <CoursesLink>{tr("Thêm môn và tải tài liệu", "Add a course and upload materials")}</CoursesLink> {tr("để bắt đầu luyện tập.", "to start practising.")}
      </Plain>
    );

  const course = courses.find((c) => c.id === courseId);

  if (quiz)
    return (
      <div ref={top} className="max-w-2xl scroll-mt-32">
        <h1 className="sr-only">{tr("Luyện tập", "Practice")}</h1>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink-500">{quiz.all ? tr("Ôn lại câu sai của mọi môn", "Reviewing wrong answers from all courses") : course?.name}</p>
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setQuiz(null)}>
            {results ? tr("Về trang luyện tập", "Back to practice") : tr("Thoát, không lưu kết quả", "Exit without saving")}
          </button>
        </div>
        {quiz.note && !results && <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">{quiz.note}</p>}
        {!results ? (
          <QuizRunner key={quiz.items.map((i) => i.id).join()} items={quiz.items} onFinish={finish} />
        ) : (
          <div className="space-y-4">
            <QuizSummary results={results} unsaved={unsaved.length > 0} wrongNote={tr("vào lịch ôn: làm lại từ ngày mai, trả lời đúng thì hỏi lại sau 3, 7 rồi 16 ngày.", "they go to the review schedule: redo from tomorrow; a correct answer is asked again after 3, 7, then 16 days.")} />
            {saveBanner}
            <button type="button" className="btn-primary" onClick={() => setQuiz(null)}>
              {tr("Xem điểm mạnh và phần cần ôn", "See strengths and what to review")}
            </button>
          </div>
        )}
      </div>
    );

  if (sqlOpen)
    return (
      <div ref={top} className="scroll-mt-32">
        <h1 className="sr-only">{tr("Luyện tập", "Practice")}</h1>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink-500">{tr("Bài SQL đến hạn làm lại. Làm đúng thì hỏi lại sau 3, 7 rồi 16 ngày; làm sai thì hỏi lại ngày mai.", "SQL exercises due for review. Correct: asked again after 3, 7, then 16 days; wrong: asked again tomorrow.")}</p>
          <button
            type="button"
            className="btn-ghost px-3 py-1.5 text-xs"
            onClick={() => {
              setSqlOpen(false);
              void load(courseId);
            }}
          >
            {tr("Về trang luyện tập", "Back to practice")}
          </button>
        </div>
        <div className="card p-4 sm:p-6">
          <PracticePanel review />
        </div>
      </div>
    );

  const head = <h1 className="sr-only">{tr("Luyện tập", "Practice")}</h1>;

  if (!data)
    return (
      <>
        {head}
        {loadError ? <OfflineState onRetry={() => load(courseId)} message={loadError} /> : <p className="text-sm text-ink-500">{tr("Đang tải…", "Loading…")}</p>}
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
      {saveBanner}
      {due && (
        <section aria-label={tr("Việc cần ôn hôm nay", "To review today")} className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border-l-4 border-amber-500 bg-amber-50 px-4 py-3">
          <RotateCcw className="h-5 w-5 shrink-0 text-amber-700" aria-hidden />
          <p className="min-w-0 flex-1 basis-60 text-sm text-ink-900">
            <span className="font-semibold">
              {tr("Hôm nay cần ôn:", "Due today:")} {[data.redo > 0 && tr(`${data.redo} câu trắc nghiệm`, `${data.redo} multiple-choice questions`), data.redoSql > 0 && tr(`${data.redoSql} bài SQL`, `${data.redoSql} SQL exercises`)].filter(Boolean).join(" + ")}.
            </span>{" "}
            <span className="text-ink-700">{data.redo > 0 ? tr("Làm xong mới tạo được câu hỏi mới của môn này.", "Finish these before creating new questions for this course.") : tr("Viết lại câu lệnh để xem bạn còn nhớ không.", "Rewrite the statements to see whether you still remember.")}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {data.redo > 0 && (
              <button type="button" className="btn-primary px-3 py-1.5" disabled={busy !== null} onClick={() => void redo()}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                {tr(`Làm lại ${data.redo} câu`, `Redo ${data.redo} questions`)}
              </button>
            )}
            {data.redoSql > 0 && (
              <button type="button" className={`${data.redo > 0 ? "btn-secondary" : "btn-primary"} px-3 py-1.5`} disabled={busy !== null} onClick={() => setSqlOpen(true)}>
                {tr(`Làm lại ${data.redoSql} bài SQL`, `Redo ${data.redoSql} SQL exercises`)}
              </button>
            )}
          </div>
        </section>
      )}

      <Link href="/luyen-tap/giang-lai" className="card focus-ring mb-5 flex items-center gap-3 p-4 hover:border-indigo-600">
        <MessageSquareText className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink-900">{tr("Giảng lại cho AI", "Teach it back to the AI")}</span>
          <span className="block text-sm text-ink-500">{tr("Tự giải thích một chủ đề, xem ý nào đúng, thiếu, sai theo tài liệu của bạn.", "Explain a topic in your own words and see what is right, missing or wrong according to your materials.")}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-ink-400" aria-hidden />
      </Link>

      <div className="mb-5">
        <QuestionBankPanel course={courseId} courseName={course?.name ?? ""} provided={data.provided} onChanged={() => void load(courseId)} chapters={data.chapters} placement={data.placement} hasDocs={data.documents.length > 0} open={bankOpen} onOpenChange={setBankOpen} />
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-labelledby="make-quiz" className="card min-w-0 p-5 sm:p-6">
          <h2 id="make-quiz" className="text-base font-semibold text-ink-900">
            {tr("Bắt đầu luyện", "Start practising")}
          </h2>
          <p className="mt-0.5 text-sm text-ink-500">
            {course?.name} · {data.documents.length} {tr("tài liệu", "documents")}
          </p>
          <div role="group" aria-label={tr("Nguồn câu hỏi", "Question source")} className="mt-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {([
              ["docs", tr("Từ tài liệu", "From materials")],
              ["bank", `${tr("Bộ câu hỏi của bạn", "Your question bank")}${data.provided ? ` (${data.provided})` : ""}`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => setSource(id)}
                className={`focus-ring min-w-0 flex-auto rounded-md px-2 py-1.5 text-sm [overflow-wrap:anywhere] transition ${mode === id ? "border border-line bg-white font-semibold text-ink-900" : "text-ink-500 hover:text-ink-900"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "bank" ? (
            <BankPractice provided={data.provided} chapters={data.chapters} practicing={busy === "bank"} disabled={busy !== null} onPractice={practiceBank} onManage={() => setBankOpen(true)} />
          ) : noDocs ? (
            <p className="mt-4 text-sm text-ink-700">
              {tr(`Môn ${course?.name} chưa có tài liệu nào dùng được.`, `${course?.name} has no usable material yet.`)} <CoursesLink>{tr("Tải tài liệu lên", "Upload materials")}</CoursesLink> {tr("(PDF có chữ, DOCX hoặc TXT).", "(text PDF, DOCX or TXT).")}
            </p>
          ) : (
            <>
              <fieldset className="mt-4" disabled={busy !== null}>
                <legend className="text-sm text-ink-500">{tr(`Chọn tối đa ${data.maxDocuments} tài liệu`, `Choose up to ${data.maxDocuments} documents`)}</legend>
                <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
                  {data.documents.map((d) => (
                    <li key={d.id}>
                      <label className="flex cursor-pointer flex-wrap items-start gap-2.5 rounded-lg px-2 py-2 text-sm hover:bg-slate-50">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600"
                          checked={picked.includes(d.id)}
                          disabled={!picked.includes(d.id) && picked.length >= data.maxDocuments}
                          onChange={() => toggle(d.id)}
                        />
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden />
                        <span className="min-w-0 flex-1 basis-32 text-ink-900 [overflow-wrap:anywhere]">{d.name}</span>
                        {d.topics > 0 && <span className="shrink-0 text-xs text-ink-500">{d.topics} {tr("chủ đề", "topics")}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
              <div role="group" aria-label={tr("Số câu", "Number of questions")} className="mt-4 flex gap-2">
                {COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={count === n}
                    disabled={busy !== null}
                    onClick={() => setCount(n)}
                    className={`focus-ring rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${count === n ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line bg-white text-ink-700 hover:border-indigo-600"}`}
                  >
                    {n} {tr("câu", "questions")}
                  </button>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" className="btn-primary" disabled={busy !== null || !picked.length || outOfQuota} onClick={() => void generate("docs", { documentIds: picked })}>
                  <Sparkles className="h-4 w-4" aria-hidden />
                  {busy === "docs" ? tr("Đang tạo câu hỏi…", "Creating questions…") : tr("Tạo câu hỏi", "Create questions")}
                </button>
                <span className="text-xs text-ink-500">
                  {tr(`Đã tạo ${data.quota.used}/${data.quota.max} bài trong 24 giờ`, `${data.quota.used}/${data.quota.max} sets created in 24 hours`)}
                </span>
              </div>
            </>
          )}
          {busy && busy !== "redo" && busy !== "bank" && (
            <p className="mt-3 text-sm text-ink-500" role="status">
              {tr("AI đang đọc tài liệu, soạn câu hỏi rồi tự giải lại để loại câu sai. Bạn chờ một chút nhé.", "AI is reading the materials, writing questions and solving them again to drop wrong ones. Please wait a moment.")}
            </p>
          )}
          {error && (
            <p className="mt-3 text-sm text-rose-700" role="alert">
              {error}
            </p>
          )}
          {mode === "docs" && !noDocs && <p className="mt-3 text-xs text-ink-500">{tr("Câu hỏi do AI soạn, có thể còn sót lỗi; gặp câu sai hãy bấm “Báo lỗi câu này”.", "Questions are written by AI and may contain errors; if one is wrong, press “Report this question”.")}</p>}
        </section>

        <section aria-labelledby="topic-progress" className="card min-w-0 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="topic-progress" className="text-base font-semibold text-ink-900">
                {tr("Điểm mạnh và phần cần ôn", "Strengths and what to review")}
              </h2>
              <p className="mt-1 text-sm text-ink-500">{tr(`28 ngày gần đây (${data.insights.window.label}), tính từ câu trả lời của bạn, không do AI đánh giá.`, `Last 28 days (${data.insights.window.label}), computed from your answers, not judged by AI.`)}</p>
            </div>
            <button type="button" className="focus-ring inline-flex min-h-[28px] items-center gap-1 rounded text-sm text-indigo-600 hover:underline" aria-expanded={howOpen} onClick={() => setHowOpen((v) => !v)}>
              <Info className="h-4 w-4" aria-hidden /> {tr("Cách tính", "How it works")}
            </button>
          </div>
          {howOpen && (
            <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-ink-700">
              {tr("Làm tốt: đúng từ 80%. Cần ôn thêm: dưới 50%, có câu sai 3 lần, hoặc từ 2 câu chờ làm lại khi chưa đạt 80%. Cần ít nhất 3 câu để đánh giá.", "Good: 80% or more correct. Needs review: under 50%, a question missed 3 times, or 2+ pending redos while under 80%. At least 3 questions are needed.")}
            </p>
          )}
          {topics.length === 0 ? (
            <p className="mt-4 text-sm text-ink-700">{tr("Chưa có chủ đề nào. Hãy tạo câu hỏi đầu tiên: các chủ đề trong tài liệu sẽ hiện ở đây.", "No topics yet. Create your first questions and the topics of your materials will appear here.")}</p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {tile(levelCount("weak"), tr("cần ôn thêm", "need review"), "bg-rose-50 text-rose-800")}
                {tile(levelCount("untested"), tr("chưa luyện", "not practised"), "bg-slate-100 text-ink-900")}
                {tile(levelCount("ok") + levelCount("insufficient"), tr("đang theo dõi", "being tracked"), "bg-slate-100 text-ink-900")}
                {tile(levelCount("strong"), tr("làm tốt", "good"), "bg-emerald-50 text-emerald-800")}
              </div>
              <TopicList topics={topics} busy={busy} disabled={busy !== null || outOfQuota} onPractice={(id) => void generate(`t${id}`, { topicIds: [id] })} />
            </>
          )}
          {data.documents.length > 0 && (
            <details className="group mt-2 border-t border-line">
              <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-semibold text-ink-900 [&::-webkit-details-marker]:hidden">
                {tr("Theo kỹ năng", "By skill")}
                <ChevronDown className="ml-auto h-4 w-4 text-ink-500 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <SkillList
                skills={data.insights.skills ?? []}
                busy={busy}
                disabled={busy !== null || outOfQuota || !picked.length}
                onPractice={(skill) => void generate(skill, { documentIds: picked, skill })}
              />
              <p className="mt-1 pb-2 text-xs text-ink-500">{tr("Câu hỏi lấy từ các tài liệu đang chọn. Nhãn kỹ năng do AI gắn khi soạn câu hỏi; câu cũ chưa có nhãn nên không được tính.", "Questions come from the selected documents. Skill labels are set by AI; older questions have no label and are not counted.")}</p>
            </details>
          )}
        </section>
      </div>

      <CourseOverview />
    </div>
  );
}

const DOT: Record<TopicLevel, { dot: string; bar: string; label: Pair }> = {
  weak: { dot: "bg-rose-500", bar: "bg-rose-500", label: ["Cần ôn thêm", "Needs review"] },
  untested: { dot: "bg-indigo-600", bar: "bg-indigo-600", label: ["Chưa luyện", "Not practised"] },
  insufficient: { dot: "bg-slate-400", bar: "bg-slate-400", label: ["Chưa đủ dữ liệu", "Not enough data"] },
  ok: { dot: "bg-slate-500", bar: "bg-slate-500", label: ["Ổn", "OK"] },
  strong: { dot: "bg-emerald-500", bar: "bg-emerald-500", label: ["Làm tốt", "Good"] },
};
const LIST_LIMIT = 6;

function TopicList({ topics, busy, disabled, onPractice }: { topics: Topic[]; busy: string | null; disabled: boolean; onPractice: (id: number) => void }) {
  const { tr } = useLang();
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
        <button type="button" className="focus-ring mb-2 mt-1 min-h-[28px] rounded text-sm text-indigo-600 hover:underline" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? tr("Thu gọn", "Show less") : tr(`Xem tất cả ${topics.length} chủ đề`, `Show all ${topics.length} topics`)}
        </button>
      )}
    </>
  );
}

function TopicRow({ t, busy, disabled, onPractice }: { t: Topic; busy: string | null; disabled: boolean; onPractice: (id: number) => void }) {
  const { tr } = useLang();
  const facts = [
    t.quiz.total > 0 && tr(`đúng ${t.quiz.correct}/${t.quiz.total} câu`, `${t.quiz.correct}/${t.quiz.total} correct`),
    t.exercise.attempted > 0 && tr(`bài SQL đạt ${t.exercise.passed}/${t.exercise.attempted}`, `SQL passed ${t.exercise.passed}/${t.exercise.attempted}`),
    t.retest.pending > 0 && tr(`${t.retest.pending} câu chờ làm lại`, `${t.retest.pending} pending redo`),
    t.retest.escalated > 0 && tr(`${t.retest.escalated} câu sai 3 lần`, `${t.retest.escalated} missed 3 times`),
  ].filter(Boolean);
  const d = DOT[t.level];
  const pct = t.quiz.total > 0 ? Math.round((t.quiz.correct / t.quiz.total) * 100) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${d.dot}`} title={tr(...d.label)} aria-hidden />
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-900">
          {t.topic}
          <span className="sr-only">{tr(...d.label)}</span>
          {t.trend === "up" && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-emerald-700">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden />
              {tr("tiến bộ 7 ngày qua", "up in the last 7 days")}
            </span>
          )}
          {t.trend === "down" && (
            <span className="inline-flex items-center gap-1 text-xs font-normal text-rose-700">
              <TrendingDown className="h-3.5 w-3.5" aria-hidden />
              {tr("giảm 7 ngày qua", "down in the last 7 days")}
            </span>
          )}
        </p>
        {t.weakest && <p className="mt-0.5 break-words text-xs text-rose-700">{tr(`Yếu nhất: ${t.weakest.title} (đúng ${t.weakest.correct}/${t.weakest.total})`, `Weakest: ${t.weakest.title} (${t.weakest.correct}/${t.weakest.total} correct)`)}</p>}
        <p className="mt-0.5 break-words text-xs text-ink-500">{[...facts, t.documents.join(", ")].filter(Boolean).join(" · ")}</p>
      </div>
      {pct !== null && (
        <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={tr(`Đúng ${pct}%`, `${pct}% correct`)}>
          <div className={`h-full ${d.bar}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {t.topicId !== null && (
        <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={disabled} onClick={() => onPractice(t.topicId!)} aria-label={tr(`Luyện chủ đề ${t.topic}`, `Practise topic ${t.topic}`)}>
          {busy === `t${t.topicId}` ? tr("Đang tạo…", "Creating…") : tr("Luyện", "Practise")}
        </button>
      )}
    </li>
  );
}

function Plain({ children, card = false }: { children: React.ReactNode; card?: boolean }) {
  const { tr } = useLang();
  return (
    <>
      <h1 className="sr-only">{tr("Luyện tập", "Practice")}</h1>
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
