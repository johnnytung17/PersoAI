"use client";

import { ArrowLeft, CheckCircle2, CircleDashed, FileText, HelpCircle, Loader2, Sparkles, XCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { SourceModal, type SourceRef } from "@/components/ui/SourceModal";
import { apiOrError } from "@/lib/api";
import { useCourseChoice } from "@/lib/courses";
import { useLang } from "@/lib/i18n";

type Options = {
  course: string;
  documents: { id: number; name: string; split: boolean }[];
  topics: { id: number; name: string; documents: string[] }[];
  quota: { used: number; max: number };
  limits: { min: number; max: number };
};
type Source = { documentId: number | null; doc: string; pages: string; page: number | null; quote: string };
type Judged = { said: string; remark: string; source: Source };
type Result = {
  covered: boolean;
  correct: Judged[];
  wrong: Judged[];
  missing: { point: string; source: Source }[];
  unchecked: string[];
  quota: { used: number; max: number };
};

export function TeachBackView() {
  const { tr } = useLang();
  const { courses, courseId } = useCourseChoice();
  const [data, setData] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [topicId, setTopicId] = useState<number | null>(null);
  const [essay, setEssay] = useState("");
  const [busy, setBusy] = useState<"check" | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  // The course on screen when a request started: an answer for another course is dropped.
  const current = useRef(courseId);
  current.current = courseId;

  const show = useCallback((next: Options) => {
    setData(next);
    setTopicId((id) => (next.topics.some((t) => t.id === id) ? id : (next.topics[0]?.id ?? null)));
  }, []);

  const hasCourse = !!courses?.length;
  useEffect(() => {
    if (!hasCourse) return;
    setData(null);
    setResult(null);
    setError(null);
    setLoadError(null);
    setEssay("");
    setBusy(null);
    void apiOrError<Options>(`/teach-back/options?course=${encodeURIComponent(courseId)}`).then((r) => {
      if (current.current !== courseId) return;
      setLoadError(r.error);
      if (r.data) show(r.data);
    });
  }, [hasCourse, courseId, show]);

  async function split(documentId: number) {
    const course = courseId;
    setBusy(documentId);
    setError(null);
    const r = await apiOrError<Options>("/teach-back/topics", { method: "POST", body: { course, documentId } });
    if (current.current !== course) return;
    setBusy(null);
    if (!r.data) return setError(r.error);
    show(r.data);
  }

  async function check(e: React.FormEvent) {
    e.preventDefault();
    const course = courseId;
    setBusy("check");
    setError(null);
    setResult(null);
    const r = await apiOrError<Result>("/teach-back/check", { method: "POST", body: { course, topicId, essay } });
    if (current.current !== course) return;
    setBusy(null);
    if (!r.data) return setError(r.error);
    setResult(r.data);
    setData((d) => d && { ...d, quota: r.data!.quota });
  }

  const header = (
    <>
      <Link href="/luyen-tap" className="mb-3 inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {tr("Luyện tập", "Practice")}
      </Link>
      <PageHeader
        title={["Giảng lại cho AI", "Teach it back to the AI"]}
        description={["Tự giải thích một chủ đề bằng lời của bạn. AI đối chiếu với tài liệu và chỉ ra ý đúng, ý thiếu, ý sai.", "Explain a topic in your own words. The AI compares it with your materials and shows what is right, missing and wrong."]}
      />
    </>
  );
  const notice = (children: React.ReactNode) => (
    <div className="mx-auto max-w-3xl">
      {header}
      <p className="card p-5 text-sm text-ink-700">{children}</p>
    </div>
  );
  const coursesLink = (label: string) => (
    <Link href="/mon-hoc" className="font-semibold text-indigo-600 hover:underline">
      {label}
    </Link>
  );

  if (courses === null) return notice(tr("Không kết nối được máy chủ. Hãy thử tải lại trang.", "Cannot reach the server. Try reloading the page."));
  if (courses && !courses.length) return notice(<>{tr("Bạn chưa có môn học nào.", "You have no course yet.")} {coursesLink(tr("Thêm môn và tải tài liệu", "Add a course and upload materials"))}</>);
  if (loadError) return notice(loadError);
  if (!data) return notice(tr("Đang tải…", "Loading…"));
  if (!data.documents.length) return notice(<>{tr("Môn này chưa có tài liệu nào dùng được.", "This course has no usable material yet.")} {coursesLink(tr("Tải tài liệu lên", "Upload materials"))}</>);

  const length = essay.trim().length;
  const outOfQuota = data.quota.used >= data.quota.max;
  const unsplit = data.documents.filter((d) => !d.split);
  const open = (s: Source) => setSource({ documentId: s.documentId, doc: s.doc, page: s.page, pageLabel: s.pages, quote: s.quote });
  const cite = (s: Source) => (
    <button type="button" onClick={() => open(s)} className="focus-ring mt-1.5 flex max-w-full items-start gap-1.5 rounded text-left text-xs text-indigo-600 hover:underline">
      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {s.doc} · {s.page ? tr(`trang ${s.page}`, `page ${s.page}`) : s.pages} — “{s.quote}”
      </span>
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>{header}</div>

      <form onSubmit={(e) => void check(e)} className="card p-5 sm:p-6">
        {data.topics.length ? (
          <>
            <label htmlFor="teach-topic" className="text-sm font-semibold text-ink-900">
              {tr("Chủ đề", "Topic")}
            </label>
            <select
              id="teach-topic"
              className="field mt-1.5 w-full"
              value={topicId ?? ""}
              disabled={busy !== null}
              onChange={(e) => {
                setTopicId(Number(e.target.value));
                setResult(null);
              }}
            >
              {data.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <p className="mt-1 break-words text-xs text-ink-500">{data.topics.find((t) => t.id === topicId)?.documents.join(", ")}</p>
            <label htmlFor="teach-essay" className="mt-4 block text-sm font-semibold text-ink-900">
              {tr("Bạn giải thích chủ đề này thế nào?", "How would you explain this topic?")}
            </label>
            <textarea
              id="teach-essay"
              className="field mt-1.5 min-h-[180px] w-full"
              value={essay}
              maxLength={data.limits.max}
              disabled={busy !== null}
              onChange={(e) => setEssay(e.target.value)}
              placeholder={tr("Viết như đang giảng cho một bạn chưa học, không cần chép sách.", "Write as if teaching a classmate who has not studied it. No need to copy the book.")}
            />
            <p className="mt-1 text-right text-xs text-ink-500">
              {length < data.limits.min ? tr(`Ít nhất ${data.limits.min} ký tự · `, `At least ${data.limits.min} characters · `) : ""}
              {essay.length}/{data.limits.max}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="submit" className="btn-primary" disabled={busy !== null || outOfQuota || length < data.limits.min || topicId === null}>
                {busy === "check" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
                {busy === "check" ? tr("Đang đối chiếu…", "Checking…") : tr("Nhờ AI nhận xét", "Get feedback")}
              </button>
              <span className="text-xs text-ink-500">{tr(`Đã dùng ${data.quota.used}/${data.quota.max} lượt trong 24 giờ`, `${data.quota.used}/${data.quota.max} used in 24 hours`)}</span>
            </div>
          </>
        ) : (
          <p className="text-sm text-ink-700">{tr("Môn này chưa có chủ đề nào. Chọn một tài liệu bên dưới để AI chia chủ đề.", "This course has no topics yet. Choose a document below and the AI will split it into topics.")}</p>
        )}
        {unsplit.length > 0 && (
          <details className="mt-4 border-t border-line pt-3" open={!data.topics.length}>
            <summary className="cursor-pointer text-sm font-semibold text-ink-900">{tr(`Thêm chủ đề từ tài liệu khác (${unsplit.length})`, `Add topics from other documents (${unsplit.length})`)}</summary>
            <ul className="mt-2 space-y-2">
              {unsplit.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 basis-48 break-words text-ink-900">{d.name}</span>
                  <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={busy !== null} onClick={() => void split(d.id)}>
                    {busy === d.id ? tr("Đang chia chủ đề…", "Splitting…") : tr("Chia chủ đề", "Split into topics")}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {error && (
          <p className="mt-3 text-sm text-rose-700" role="alert">
            {error}
          </p>
        )}
      </form>

      {result && (
        <section aria-label={tr("Nhận xét", "Feedback")} className="space-y-4">
          <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span className="font-semibold">{tr("AI tạo – chưa có người duyệt.", "AI-generated – not reviewed by a person.")}</span>{" "}
            {tr("Nhận xét có thể sai hoặc sót. Bấm vào nguồn để tự kiểm tra trong tài liệu.", "The feedback may be wrong or incomplete. Open a source to check it in your materials.")}
          </p>
          {!result.covered && (
            <p className="card p-5 text-sm text-ink-700" role="status">
              {tr("Tài liệu của chủ đề này không đủ để kiểm ý nào trong bài của bạn, nên AI không chấm đúng hay sai. Hãy xem lại chủ đề đã chọn hoặc tài liệu.", "The material of this topic is not enough to check anything you wrote, so nothing is judged right or wrong. Check the chosen topic or your materials.")}
            </p>
          )}
          {result.correct.length > 0 && (
            <Group title={tr("Ý đúng", "Correct")} icon={<CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden />}>
              {result.correct.map((c) => (
                <li key={c.said} className="py-3">
                  <p className="break-words text-sm text-ink-900">{c.said}</p>
                  {c.remark && <p className="mt-1 text-sm text-ink-500">{c.remark}</p>}
                  {cite(c.source)}
                </li>
              ))}
            </Group>
          )}
          {result.wrong.length > 0 && (
            <Group title={tr("Ý chưa đúng", "Wrong")} icon={<XCircle className="h-5 w-5 text-rose-600" aria-hidden />}>
              {result.wrong.map((c) => (
                <li key={c.said} className="py-3">
                  <p className="break-words text-sm text-ink-900">{c.said}</p>
                  <p className="mt-1 text-sm text-rose-800">{c.remark}</p>
                  {cite(c.source)}
                </li>
              ))}
            </Group>
          )}
          {result.missing.length > 0 && (
            <Group title={tr("Ý còn thiếu", "Missing")} icon={<CircleDashed className="h-5 w-5 text-amber-600" aria-hidden />}>
              {result.missing.map((m) => (
                <li key={m.point} className="py-3">
                  <p className="text-sm text-ink-900">{m.point}</p>
                  {cite(m.source)}
                </li>
              ))}
            </Group>
          )}
          {result.unchecked.length > 0 && (
            <Group title={tr("Không kiểm được bằng tài liệu", "Not checked against the material")} icon={<HelpCircle className="h-5 w-5 text-ink-400" aria-hidden />}>
              {result.unchecked.map((said) => (
                <li key={said} className="break-words py-3 text-sm text-ink-700">
                  {said}
                </li>
              ))}
            </Group>
          )}
        </section>
      )}
      <SourceModal source={source} onClose={() => setSource(null)} />
    </div>
  );
}

function Group({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="card p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink-900">
        {icon}
        {title}
      </h2>
      <ul className="mt-1 divide-y divide-line">{children}</ul>
    </div>
  );
}
