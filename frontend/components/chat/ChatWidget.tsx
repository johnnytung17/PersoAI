"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, FileText, Lightbulb, MessageSquarePlus, SendHorizontal, ShieldAlert, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SourceModal, type SourceRef } from "@/components/ui/SourceModal";
import { askQuestion, type AnswerPoint, type ChatTurn, type Focus } from "@/lib/api";
import { getCurrentTask, gotoPage, onOpenAssistant, onViewing, type Viewing } from "@/lib/assistant";
import { DEFAULT_COURSE, useCourseChoice } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import { pageTitles, todayTaskId, type ChatSource, type Source } from "@/lib/mock";

// Study Assistant (CHAT-01..10): floating button at the right corner, the panel opens only on click. Study-session Q&A lives only here.
// Re-ranking runs in the background (always on); there is no switch in the UI.
// rag: answer from the documents · refusal: no evidence · notice: a fixed message (not supported here) · error: the assistant could not be reached.
import type { Tr } from "@/lib/i18n";
import { useLang } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

type Mode = "rag" | "chat" | "refusal" | "notice" | "error";

type Msg =
  | { id: string; role: "user"; text: string; /** How a follow-up question was understood, when it was rewritten. */ understood?: string }
  | {
      id: string;
      role: "assistant";
      mode: Mode;
      raw: string;
      /** Structured answer: every point shows its own citations. */
      direct?: string;
      points?: AnswerPoint[];
      example?: string;
      followups?: string[];
      sources: ChatSource[];
      expanded?: string;
      expandError?: string;
      /** Answer from general knowledge, outside the course documents. */
      general?: boolean;
      /** The question this answer is for, and the call it used: tr("Giải thích kỹ hơn", "Explain more")/tr("Cho ví dụ", "Give an example") re-use them (CHAT-09). */
      question?: string;
      searchedAs?: string;
      /** With mode "error": the assistant answered that it has no usage left. */
      limit?: boolean;
      taskId?: string;
      course?: string;
      expanding?: "expand" | "example" | "beyond";
      /** Explained from outside the materials on request; kept apart from the sourced answer and always shown with a warning. */
      beyond?: { text: string; check: string[] };
      beyondError?: string;
      /** Page that does what the student asked for, when the chat cannot. */
      link?: { href: string; label: string };
    };

const HISTORY_TURNS = 3;
// Asks for the student's own plan, which the chat cannot read. Anything that only mentions a week or a schedule goes to the assistant
// first ("tuần này học 3NF, 3NF là gì?", "bảng lịch học có khoá gì?"); the plan page is offered when it finds no answer.
const PLAN_REQUEST = /^\W*(?:(?:hãy|giúp (?:mình|em|tôi)|bạn|please|can you)\s+)*(?:dời|đổi|chuyển|hoãn|xếp lại|move|reschedule|postpone)\s.{0,30}?(?:lịch|nhiệm vụ|buổi học|tasks?\b|sessions?\b|schedule)|kế hoạch (?:học |tuần |tuần này )*của (?:tôi|mình|em)\b|(?:tuần này|hôm nay|ngày mai) (?:mình|em|tôi) (?:phải |cần |nên )?(?:học|làm) (?:gì|những gì|bài nào|môn nào)|lịch học (?:của (?:tôi|mình|em)|tuần này|hôm nay)|\bmy (?:study |weekly )?(?:plan|schedule)\b|what (?:should|do) i (?:study|do) (?:today|this week|tomorrow)/iu;
const PLAN_INTENT = /(tuần này|kế hoạch (học|tuần|của (tôi|mình|em))|lịch học|dời (lịch|nhiệm vụ|buổi)|chuyển nhiệm vụ|this week|my (study |weekly )?plan|my schedule|reschedule|move (a |my )?task)/i;

// Source from the API → the exact page when ai-service located it, otherwise the page range of the chunk (or its section: DOCX, TXT).
function toChatSource(s: Source, tr: Tr): ChatSource {
  const page = s.focus?.page ?? (Number(s.page?.match(/\d+/)?.[0]) || null);
  return {
    id: s.id,
    file: s.file,
    page,
    pageLabel: s.focus?.page ? tr(`trang ${s.focus.page}`, `page ${s.focus.page}`) : s.page ? s.page.replace(/^tr\./, tr("trang ", "pages ")) : s.section,
    quote: s.focus?.text ?? s.quote,
    documentId: s.documentId ?? null,
  };
}

/** The citation being read: a source of one message, narrowed to the passage behind the point that was clicked. */
type Cite = { msg: string; id: string; focus?: Focus };

function CiteChip({ id, active, onClick }: { id: string; active: boolean; onClick: () => void }) {
  const { tr } = useLang();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={tr(`Xem nguồn ${id}`, `View source ${id}`)}
      className={`focus-ring mx-0.5 inline-flex items-center rounded px-1.5 py-px align-baseline text-[11px] font-bold transition-colors ${
        active ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
      }`}
    >
      {id}
    </button>
  );
}

/** Renders **bold**, `code` and [S1] tags in the answer. */
function Rich({ text, active, onCite }: { text: string; active: string | null; onCite: (id: string) => void }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[S\d+\])/).map((part, i) => {
        if (!part) return null;
        if (part.startsWith("**")) return <strong key={i} className="font-semibold text-ink-900">{part.slice(2, -2)}</strong>;
        if (part.startsWith("`")) return <code key={i} className="font-mono text-[0.92em] text-ink-900">{part.slice(1, -1)}</code>;
        const m = part.match(/^\[(S\d+)\]$/);
        if (m) return <CiteChip key={i} id={m[1]} active={active === m[1]} onClick={() => onCite(m[1])} />;
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

/** Text from outside the materials. The warning belongs to this block, so the text is never shown without it. */
function Beyond({ text, check }: { text: string; check: string[] }) {
  const { tr } = useLang();
  return (
    <section className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3" aria-label={tr("Giải thích ngoài slide", "Explanation from outside the slides")}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {tr("Ngoài slide: có thể đúng hoặc sai", "Outside the slides: may be right or wrong")}
      </p>
      <p className="mt-1 text-xs text-amber-800">
        {tr("AI viết phần này từ kiến thức chung, không có nguồn trong tài liệu môn học. Hãy kiểm tra lại với giáo trình hoặc thầy cô trước khi dùng để làm bài hay ôn thi.", "AI wrote this from general knowledge, with no source in the course materials. Check it with a textbook or your teacher before using it for assignments or exams.")}
      </p>
      <p className="mt-2 whitespace-pre-line text-ink-700">
        <Rich text={text} active={null} onCite={() => undefined} />
      </p>
      {check.length > 0 && (
        <>
          <p className="mt-2 text-xs font-semibold text-ink-900">{tr("Nên kiểm tra lại:", "Worth checking:")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-ink-700">
            {check.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const chip = "focus-ring rounded-full border px-3 py-1 text-xs font-semibold transition-colors";

export function ChatWidget({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const [activeCite, setActiveCite] = useState<Cite | null>(null);
  const [shown, setShown] = useState<SourceRef | null>(null);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const conversation = useRef(0); // raised by tr("Cuộc trò chuyện mới", "New conversation") so an answer still on its way is dropped
  /** Answers whose explanation from outside the slides is being written: a double click must not pay for it twice. */
  const goingBeyond = useRef(new Set<string>());
  const { lang, tr } = useLang();
  const pageName = pageTitles[pathname] ? tr(...pageTitles[pathname]) : "PersoAI";
  // CHAT-02: with no course there are no documents to answer from; invite the user to add a course first.
  const { setup } = useDemo();
  // On the Today page the open task decides the course; elsewhere it is the course chosen in the header.
  const { courses, courseId } = useCourseChoice();
  // setup.course means "has a goal"; a student who only added a course and uploaded documents can already ask.
  const noCourse = courses ? courses.length === 0 : !setup.course;
  const openTask = pathname === "/" ? getCurrentTask() : null;
  const courseName = openTask ? tr("môn của nhiệm vụ này", "this task's course") : serverText(courses?.find((c) => c.id === courseId)?.name ?? tr("môn đang chọn", "the selected course"), lang);

  const [host, setHost] = useState<HTMLElement | null>(null);
  // The phone menu, which opens the assistant there, is not visible over a full-screen document.
  const [overFull, setOverFull] = useState(false);
  useEffect(() => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const place = () => {
      (document.fullscreenElement ?? document.body).appendChild(el);
      setOverFull(document.fullscreenElement !== null);
    };
    place();
    document.addEventListener("fullscreenchange", place);
    setHost(el);
    return () => {
      document.removeEventListener("fullscreenchange", place);
      el.remove();
    };
  }, []);

  useEffect(() => onViewing(setViewing), []);
  useEffect(() => onOpenAssistant(() => setOpen(true)), []);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, thinking]);
  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [open]);

  const onLesson = pathname === "/" && viewing !== null;

  function patch(id: string, fn: (m: Extract<Msg, { role: "assistant" }>) => Partial<Extract<Msg, { role: "assistant" }>>) {
    setMessages((ms) => ms.map((m) => (m.id === id && m.role === "assistant" ? { ...m, ...fn(m) } : m)));
  }

  // CHAT-09: a longer explanation or an example on the same Top-5 sources, shown under the answer (≤ 300 words, checked in ai-service).
  async function followUp(m: Extract<Msg, { role: "assistant" }>, kind: "expand" | "example") {
    if (!m.question) return;
    patch(m.id, () => ({ expanding: kind, expandError: undefined }));
    const r = await askQuestion(m.question, m.taskId ?? todayTaskId, m.course, kind, [], m.searchedAs);
    // A failure is shown beside the buttons, which stay so it can be tried again.
    if (!r || r.fallback || r.aiFailed) {
      patch(m.id, () => ({ expanding: undefined, expandError: r?.aiFailed === "budget" ? r.answer : tr("Chưa lấy được phần giải thích thêm (trợ lý AI chưa bật hoặc đang bận). Bạn thử lại sau.", "Could not get the longer explanation (the AI assistant is off or busy). Please try again later.") }));
      return;
    }
    const extra = r.sources.map((s) => toChatSource(s, tr)).filter((s) => !m.sources.some((x) => x.id === s.id));
    patch(m.id, (cur) => ({
      expanding: undefined,
      expanded: `${kind === "example" ? tr("Ví dụ: ", "Example: ") : ""}${r.answer}`,
      sources: [...cur.sources, ...extra],
    }));
  }

  // What the materials do not cover, or a step further than them: general knowledge of the AI, asked for with a button.
  async function goBeyond(m: Extract<Msg, { role: "assistant" }>) {
    if (!m.question || goingBeyond.current.has(m.id)) return;
    goingBeyond.current.add(m.id);
    patch(m.id, () => ({ expanding: "beyond", beyondError: undefined }));
    const r = await askQuestion(m.question, m.taskId ?? todayTaskId, m.course, "beyond", [], m.searchedAs);
    goingBeyond.current.delete(m.id);
    const text = r && !r.fallback ? r.answer : tr("Chưa lấy được phần giải thích ngoài slide (trợ lý AI chưa bật hoặc đang bận). Bạn thử lại sau.", "Could not get the explanation from outside the slides (the AI assistant is off or busy). Please try again later.");
    patch(m.id, () => ({ expanding: undefined, ...(r?.beyond ? { beyond: { text, check: r.check ?? [] } } : { beyondError: text }) }));
  }

  function toggleCite(msg: string, id: string, sources: ChatSource[], focus?: Focus) {
    const same = activeCite?.msg === msg && activeCite.id === id && activeCite.focus === focus;
    setActiveCite(same ? null : { msg, id, focus });
    const s = sources.find((x) => x.id === id);
    const page = focus?.page ?? s?.page;
    if (!same && s && page && onLesson && viewing?.file === s.file) gotoPage(page);
  }

  function newConversation() {
    conversation.current += 1;
    setMessages([]);
    setThinking(false);
    setActiveCite(null);
    inputRef.current?.focus();
  }

  /** Last answered turns on the same task/course; refusals, errors and notices carry nothing to refer back to. */
  function recentTurns(taskId: string, course?: string): ChatTurn[] {
    return messages
      .flatMap((m) => (m.role === "assistant" && (m.mode === "rag" || m.mode === "chat") && m.question && m.taskId === taskId && m.course === course ? [{ question: m.question, answer: m.raw }] : []))
      .slice(-HISTORY_TURNS);
  }

  async function ask(text: string) {
    if (!text.trim() || thinking || noCourse) return;
    const current = conversation.current;
    const userId = `u${Date.now()}`;
    setMessages((m) => [...m, { id: userId, role: "user", text }]);
    setDraft("");
    setThinking(true);
    const id = `a${Date.now()}`;
    const reply = (msg: Omit<Extract<Msg, { role: "assistant" }>, "id" | "role">) => setMessages((m) => [...m, { id, role: "assistant", ...msg }]);

    // The chat cannot read or change the plan yet (no tool-calling agent): say so and point to the page that can.
    const planNotice = () =>
      reply({
        mode: "notice",
        raw: setup.plan
          ? tr("Trợ lý chưa xem hoặc đổi được kế hoạch học. Bạn xem nhiệm vụ và chỉnh lịch ở trang Kế hoạch.", "The assistant cannot view or change your study plan yet. See your tasks and edit the schedule on the Plan page.")
          : tr("Bạn chưa có kế hoạch hoạt động. Hãy tạo và xác nhận kế hoạch tuần ở trang Kế hoạch.", "You have no active plan. Create and confirm a weekly plan on the Plan page."),
        sources: [],
        link: { href: "/ke-hoach", label: tr("Mở trang Kế hoạch", "Open the Plan page") },
      });
    if (PLAN_REQUEST.test(text)) {
      planNotice();
      setThinking(false);
      return;
    }

    const open = getCurrentTask();
    const asked = open ? undefined : courseId;
    const taskId = open?.id ?? todayTaskId;
    const result = await askQuestion(text, taskId, asked, "answer", recentTurns(taskId, asked));
    if (current !== conversation.current) return;
    if (result?.refusal && !result.fallback && !result.aiFailed && PLAN_INTENT.test(text)) {
      planNotice();
    } else if (result && !result.fallback) {
      const understood = result.standaloneQuestion;
      if (understood && understood !== text.trim()) setMessages((ms) => ms.map((m) => (m.id === userId && m.role === "user" ? { ...m, understood } : m)));
      reply({
        mode: result.aiFailed ? "error" : result.refusal ? "refusal" : result.chat ? "chat" : "rag",
        raw: result.answer,
        direct: result.direct,
        points: result.points,
        example: result.example,
        followups: result.followups,
        general: result.general,
        sources: result.sources.map((s) => toChatSource(s, tr)),
        question: understood ?? text,
        searchedAs: result.searchedAs,
        limit: result.aiFailed === "budget",
        taskId,
        course: asked,
      });
    } else {
      // Backend or ai-service not answering: report it, never show a made-up answer.
      reply({ mode: "error", raw: tr("Chưa trả lời được: dịch vụ AI không phản hồi. Câu hỏi chưa được tìm trong tài liệu.", "No answer: the AI service did not respond. The materials were not searched."), sources: [], question: text });
    }
    setThinking(false);
  }

  const context = noCourse
    ? tr("Chưa có môn học", "No course yet")
    : pathname === "/" && getCurrentTask()
      ? tr(`Nhiệm vụ: ${getCurrentTask()!.title}`, `Task: ${getCurrentTask()!.title}`)
      : `${pageName} · ${courseName}`;

  const activeOf = (msg: string) => (activeCite?.msg === msg ? activeCite.id : null);

  const content = (
    <>
      <AnimatePresence>
        {!open && (
          <motion.button
            type="button"
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            onClick={() => setOpen(true)}
            className={`focus-ring fixed bottom-6 right-6 z-40 ${overFull ? "inline-flex" : "hidden 2xl:inline-flex"} h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-indigo-600 px-0 text-white shadow-lift transition-colors hover:bg-indigo-700 sm:px-4`}
            aria-label={tr("Mở Trợ lý học tập", "Open the study assistant")}
          >
            <Sparkles className="h-[18px] w-[18px]" aria-hidden />
            <span className="hidden text-sm font-semibold sm:inline">{tr("Hỏi AI", "Ask AI")}</span>
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label={tr("Trợ lý học tập", "Study assistant")}
            initial={{ opacity: 0, y: 32 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 32 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-x-0 bottom-0 z-50 flex h-[72vh] flex-col rounded-t-2xl border border-line bg-white shadow-[0_-8px_24px_rgba(13,15,18,0.12)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:h-[min(640px,calc(100vh-6rem))] sm:w-[380px] sm:rounded-xl sm:shadow-lift"
          >
            <header className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-indigo-600 text-white" aria-hidden>
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-ink-900">{tr("Trợ lý học tập", "Study assistant")}</h2>
                <p className="truncate text-xs text-ink-500" title={context}>
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-ink-500 align-middle" aria-hidden />
                  {context}
                </p>
              </div>
              {messages.length > 0 && (
                <button type="button" className="focus-ring shrink-0 rounded p-1.5 text-ink-500 hover:bg-slate-50" onClick={newConversation} aria-label={tr("Cuộc trò chuyện mới", "New conversation")} title={tr("Cuộc trò chuyện mới", "New conversation")}>
                  <MessageSquarePlus className="h-5 w-5" aria-hidden />
                </button>
              )}
              <button type="button" className="focus-ring rounded p-1.5 text-ink-500 hover:bg-slate-50" onClick={() => setOpen(false)} aria-label={tr("Đóng Trợ lý", "Close the assistant")}>
                <X className="h-5 w-5" aria-hidden />
              </button>
            </header>

            <div ref={listRef} role="log" aria-live="polite" className="scrollbar-thin flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {onLesson && viewing && (
                <p className="flex items-center gap-1.5 rounded-lg border border-line bg-muted px-3 py-2 text-xs text-ink-500">
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {tr("Đang xem:", "Viewing:")}
                  <span className="truncate font-semibold text-ink-900">
                    {viewing.file} · {tr("trang", "page")} {viewing.page}
                  </span>
                </p>
              )}

              {messages.length === 0 && noCourse && (
                <div className="rounded-lg border border-line p-4">
                  <p className="text-sm font-semibold text-ink-900">{tr("Chưa có môn học để hỏi", "No course to ask about yet")}</p>
                  <p className="mt-1 text-sm text-ink-500">{tr("Trợ lý trả lời từ tài liệu môn của bạn. Thêm một môn và tải tài liệu, sau đó bạn có thể hỏi ở đây.", "The assistant answers from your course materials. Add a course and upload materials, then ask here.")}</p>
                  <Link href="/mon-hoc" onClick={() => setOpen(false)} className="btn-primary mt-3 px-3 py-1.5 text-xs">
                    {tr("Thêm môn học", "Add a course")}
                  </Link>
                </div>
              )}
              {messages.length === 0 && !noCourse && (
                <div className="pt-1">
                  <p className="text-sm text-ink-500">{tr("Hỏi về", "Ask about")} {onLesson ? tr("trang đang xem hoặc nhiệm vụ này", "this page or task") : courseName}. {tr("Câu trả lời ngắn, lấy từ tài liệu môn và có nguồn [S]. Cần thêm phần ngoài slide thì bấm nút dưới câu trả lời.", "Answers are short, taken from the course materials and cited [S]. For more than the slides, use the button under an answer.")}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(!openTask && courseId === DEFAULT_COURSE ? [tr("Khi nào dùng HAVING thay WHERE?", "When do I use HAVING instead of WHERE?")] : []).map((q) => (
                      <button key={q} type="button" onClick={() => ask(q)} className={`${chip} border-indigo-600 text-indigo-600 hover:bg-indigo-50`}>
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex flex-col items-end">
                    <p className="max-w-[85%] rounded-lg bg-indigo-600 px-3.5 py-2 text-sm text-white [overflow-wrap:anywhere]">
                      <span className="sr-only">{tr("Bạn: ", "You: ")}</span>
                      {m.text}
                    </p>
                    {m.understood && <p className="mt-1 max-w-[85%] break-words text-right text-xs text-ink-500">{tr("Đã hiểu là:", "Understood as:")} {m.understood}</p>}
                  </div>
                ) : (
                  <article key={m.id} className={`rounded-lg border p-3.5 text-sm leading-relaxed text-ink-700 [overflow-wrap:anywhere] ${m.mode === "refusal" || m.mode === "error" ? "border-amber-300 bg-amber-50/40" : "border-line bg-muted"}`}>
                    <span className="sr-only">{tr("Trợ lý: ", "Assistant: ")}</span>
                    {m.mode === "refusal" && (
                      <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                        {tr("Không đủ bằng chứng trong tài liệu", "Not enough evidence in the materials")}
                      </p>
                    )}

                    {m.mode === "chat" && m.general && (
                      <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                        {tr("Ngoài tài liệu môn học, chưa kiểm chứng", "Outside the course materials, not verified")}
                      </p>
                    )}

                    {m.mode === "error" && (
                      <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                        {m.limit ? tr("Trợ lý AI tạm hết hạn mức", "The AI assistant has reached its limit") : tr("Trợ lý AI đang gặp lỗi", "The AI assistant has a problem")}
                      </p>
                    )}

                    {m.points ? (
                      <>
                        <p className="font-semibold text-ink-900">
                          <Rich text={m.direct ?? ""} active={activeOf(m.id)} onCite={(c) => toggleCite(m.id, c, m.sources)} />
                        </p>
                        <ul className="mt-2 list-disc space-y-1.5 pl-4">
                          {m.points.map((p, i) => (
                            <li key={i}>
                              <Rich text={p.text} active={null} onCite={(c) => toggleCite(m.id, c, m.sources)} />{" "}
                              {p.cite.map((c) => (
                                <CiteChip
                                  key={c}
                                  id={c}
                                  active={activeOf(m.id) === c && activeCite?.focus === p.focus?.[c]}
                                  onClick={() => toggleCite(m.id, c, m.sources, p.focus?.[c])}
                                />
                              ))}
                            </li>
                          ))}
                        </ul>
                        {m.example && (
                          <p className="mt-2 whitespace-pre-line">
                            <span className="font-semibold text-ink-900">{tr("Ví dụ: ", "Example: ")}</span>
                            <Rich text={m.example} active={activeOf(m.id)} onCite={(c) => toggleCite(m.id, c, m.sources)} />
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="whitespace-pre-line">
                        <Rich text={m.raw} active={activeOf(m.id)} onCite={(c) => toggleCite(m.id, c, m.sources)} />
                      </p>
                    )}

                    {m.link && (
                      <Link href={m.link.href} onClick={() => setOpen(false)} className="btn-ghost mt-3 px-3 py-1.5 text-xs">
                        {m.link.label}
                      </Link>
                    )}
                    {m.mode === "error" && m.question && (
                      <button type="button" className="btn-ghost mt-3 px-3 py-1.5 text-xs" disabled={thinking} onClick={() => void ask(m.question!)}>
                        {tr("Thử lại", "Try again")}
                      </button>
                    )}

                    {m.expanded && (
                      <div className="mt-3 border-t border-line pt-3">
                        <p className="mb-1 text-xs font-semibold text-ink-500">{tr("Giải thích thêm (cùng nguồn)", "More explanation (same sources)")}</p>
                        <p className="whitespace-pre-line">
                          <Rich text={m.expanded} active={activeOf(m.id)} onCite={(c) => toggleCite(m.id, c, m.sources)} />
                        </p>
                      </div>
                    )}

                    {m.sources.length > 0 && (
                      <div className="mt-3 border-t border-dashed border-line-strong pt-2">
                        <p className="text-xs text-ink-500">{tr("Nguồn trong tài liệu", "Sources in the materials")}</p>
                        <ul className="mt-1 space-y-0.5">
                          {m.sources.map((s) => {
                            const on = activeOf(m.id) === s.id;
                            const focus = on ? activeCite?.focus : undefined;
                            const page = focus?.page ?? s.page;
                            const quote = focus?.text ?? s.quote;
                            return (
                              <li key={s.id} className={`rounded text-xs ${on ? "bg-indigo-50" : ""}`}>
                                <button
                                  type="button"
                                  onClick={() => toggleCite(m.id, s.id, m.sources)}
                                  aria-expanded={on}
                                  className="focus-ring flex w-full flex-wrap items-baseline gap-x-2 rounded px-2 py-1.5 text-left hover:bg-indigo-50"
                                >
                                  <span className={`rounded px-1.5 font-bold ${on ? "bg-indigo-600 text-white" : "text-indigo-700"}`}>{s.id}</span>
                                  <span className="min-w-0 break-words font-semibold text-indigo-600">{s.file}</span>
                                  <span className="text-ink-500">· {focus?.page ? tr(`trang ${focus.page}`, `page ${focus.page}`) : s.pageLabel}</span>
                                </button>
                                {on && (
                                  <div className="px-2 pb-2">
                                    <p className="max-h-32 overflow-y-auto italic text-ink-700">“{quote}”</p>
                                    <button
                                      type="button"
                                      className="focus-ring mt-1 rounded font-semibold text-indigo-700 hover:underline"
                                      onClick={() => setShown({ documentId: s.documentId, doc: s.file, page, pageLabel: s.pageLabel, quote })}
                                    >
                                      {s.documentId && page ? tr(`Mở trang ${page}`, `Open page ${page}`) : tr("Xem đoạn trích", "View the quote")}
                                    </button>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {!!m.followups?.length && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {m.followups.map((q) => (
                          <button key={q} type="button" disabled={thinking} onClick={() => void ask(q)} className={`${chip} border-line-strong bg-white text-left text-indigo-700 hover:border-indigo-600 disabled:opacity-50`}>
                            {q}
                          </button>
                        ))}
                      </div>
                    )}

                    {m.beyond && <Beyond text={m.beyond.text} check={m.beyond.check} />}
                    {m.beyondError && <p className="mt-3 text-xs text-amber-800" role="alert">{m.beyondError}</p>}

                    {m.mode === "refusal" && m.question && !m.beyond && (
                      <button type="button" className="btn-secondary mt-3 px-3 py-1.5 text-xs" disabled={!!m.expanding} onClick={() => void goBeyond(m)}>
                        {m.expanding === "beyond" ? tr("Đang giải thích…", "Explaining…") : tr("Giải thích ngoài slide", "Explain from outside the slides")}
                      </button>
                    )}

                    {m.expandError && <p className="mt-3 text-xs text-amber-800" role="alert">{m.expandError}</p>}
                    {m.mode === "rag" && (!m.expanded || !m.beyond) && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {!m.expanded && (
                          <>
                            <button
                              type="button"
                              className="focus-ring rounded font-semibold text-indigo-600 hover:underline disabled:opacity-50"
                              disabled={!!m.expanding}
                              onClick={() => followUp(m, "expand")}
                            >
                              {m.expanding === "expand" ? tr("Đang giải thích…", "Explaining…") : tr("Giải thích kỹ hơn", "Explain more")}
                            </button>
                            <button
                              type="button"
                              className="focus-ring inline-flex items-center gap-1 rounded font-semibold text-indigo-600 hover:underline disabled:opacity-50"
                              disabled={!!m.expanding}
                              onClick={() => followUp(m, "example")}
                            >
                              <Lightbulb className="h-3 w-3" aria-hidden />
                              {m.expanding === "example" ? tr("Đang tìm ví dụ…", "Finding an example…") : tr("Cho ví dụ", "Give an example")}
                            </button>
                          </>
                        )}
                        {!m.beyond && (
                          <button
                            type="button"
                            className="focus-ring rounded font-semibold text-amber-800 hover:underline disabled:opacity-50"
                            disabled={!!m.expanding}
                            onClick={() => void goBeyond(m)}
                          >
                            {m.expanding === "beyond" ? tr("Đang giải thích…", "Explaining…") : tr("Nâng cao ngoài slide", "Go beyond the slides")}
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                ),
              )}

              {thinking && (
                <p className="flex items-center gap-2 text-xs text-ink-500">
                  <span className="flex gap-1" aria-hidden>
                    {[0, 1, 2].map((d) => (
                      <motion.span key={d} className="h-1.5 w-1.5 rounded-full bg-indigo-600" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 0.9, repeat: Infinity, delay: d * 0.15 }} />
                    ))}
                  </span>
                  {tr("Đang tìm trong tài liệu môn…", "Searching the course materials…")}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ask(draft);
              }}
              className="border-t border-line px-4 pb-3 pt-3"
            >
              <label htmlFor="chat-widget-input" className="sr-only">
                {tr("Câu hỏi", "Question")}
              </label>
              <div className="flex items-center gap-2 rounded-lg border-2 border-indigo-600/80 p-1.5 pl-3 focus-within:border-indigo-600">
                <textarea
                  id="chat-widget-input"
                  ref={inputRef}
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void ask(draft);
                    }
                  }}
                  placeholder={noCourse ? tr("Thêm môn học để bắt đầu hỏi", "Add a course to start asking") : pathname === "/" ? tr("Hỏi về nhiệm vụ này…", "Ask about this task…") : tr(`Hỏi về ${courseName}…`, `Ask about ${courseName}…`)}
                  disabled={noCourse}
                  className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-ink-900 outline-none placeholder:text-ink-400"
                />
                <button type="submit" className="btn-primary h-8 w-10 shrink-0 rounded-md p-0" disabled={!draft.trim() || thinking} aria-label={tr("Gửi", "Send")}>
                  <SendHorizontal className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-ink-500">{tr("Trả lời ngắn, có nguồn. Thiếu bằng chứng thì Trợ lý nói rõ.", "Short, cited answers. The assistant says when evidence is missing.")}</p>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
      <SourceModal source={shown} onClose={() => setShown(null)} />
    </>
  );
  // Rendered into a host element that follows the browser's full-screen element, so the assistant stays usable while a slide is full screen
  // (only the full-screen element's subtree is visible). Moving the host keeps the chat state: React's DOM nodes are not recreated.
  return host ? createPortal(content, host) : null;
}
