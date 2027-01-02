"use client";

import { motion } from "framer-motion";
import {
  AlertCircle,
  CalendarClock,
  BookOpen,
  CheckCircle2,
  Database,
  FileText,
  FileType2,
  Loader2,
  Pencil,
  CheckSquare,
  Plus,
  SquareX,
  X,
  Target,
  Trash2,
  UploadCloud,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, apiOrError } from "@/lib/api";
import { FadeUp } from "@/components/ui/FadeUp";
import { Modal } from "@/components/ui/Modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { OfflineState } from "@/components/ui/OfflineState";
import { useToast } from "@/components/ui/Toast";
import { PageTextModal } from "@/components/courses/PageTextModal";
import { PracticeLanguageSelect } from "@/components/practice/PracticeLanguageSelect";
import { serverText } from "@/lib/serverText";
import { DEFAULT_COURSE, onCourseChange, pickCourse, readStoredCourse, storeCourse, type CourseInfo } from "@/lib/courses";
import { useDemo } from "@/lib/demo";
import {
  course,
  docKinds,
  scannedError,
  uploadHint,
  type Doc,
  type DocKind,
  type Goal,
  type Priority,
} from "@/lib/mock";

const TITLE: Pair = ["Môn học & tài liệu", "Courses & materials"];
const SUBTITLE: Pair = ["Mục tiêu, hạn chót và tài liệu của từng môn. PersoAI trả lời từ tài liệu đã lập chỉ mục; phần ngoài tài liệu chỉ hiện khi bạn bấm và có cảnh báo.", "Goals, deadlines and materials of each course. PersoAI answers from indexed materials; anything from outside them appears only on request, with a warning."];

const KIND_TEXT: Record<DocKind, Pair> = { "Tài liệu môn": ["Tài liệu môn", "Course material"], "Bài làm của tôi": ["Bài làm của tôi", "My own work"], "Tham khảo": ["Tham khảo", "Reference"] };
const STATUS_TEXT: Record<Doc["status"], Pair> = { "Đã lập chỉ mục": ["Đã lập chỉ mục", "Indexed"], "Đang xử lý": ["Đang xử lý", "Processing"], Lỗi: ["Lỗi", "Failed"] };
const PRIORITY_TEXT: Record<Priority, Pair> = { Cao: ["Cao", "High"], "Trung bình": ["Trung bình", "Medium"], Thấp: ["Thấp", "Low"] };
/** "12 trang" comes from the server; only the unit is translated. */
const pagesText = (pages: string, tr: Tr) => tr(pages, pages.replace("trang", "pages"));
import type { Pair, Tr } from "@/lib/i18n";
import { useChosenInSight, useOnce } from "@/lib/hooks";
import { useLang } from "@/lib/i18n";

const MAX_BYTES = 20 * 1024 * 1024;

const kindStyle: Record<DocKind, string> = {
  "Tài liệu môn": "bg-indigo-50 text-indigo-700",
  "Bài làm của tôi": "bg-violet-50 text-violet-700",
  "Tham khảo": "bg-cyan-50 text-cyan-700",
};

const kindHelp: Record<DocKind, Pair> = {
  "Tài liệu môn": ["Slide, giáo trình. Nguồn tin cậy, được ưu tiên khi trả lời.", "Slides and textbooks. A trusted source, preferred when answering."],
  "Tham khảo": ["Tài liệu thêm ngoài chương trình.", "Extra reading outside the syllabus."],
  "Bài làm của tôi": ["Bài bạn tự làm. Dùng để góp ý, không xem là nguồn đúng.", "Your own work. Used for feedback, not treated as a correct source."],
};

const priorityStyle: Record<Priority, string> = {
  Cao: "bg-rose-50 text-rose-700",
  "Trung bình": "bg-amber-50 text-amber-700",
  Thấp: "bg-slate-100 text-ink-500",
};

/** Built-in document of the course: shared by every account, so it has no delete button. */
function SharedPill() {
  const { tr } = useLang();
  return (
    <span className="pill shrink-0 self-center bg-slate-100 text-ink-500" title={tr("Tài liệu có sẵn của môn học, dùng chung cho mọi tài khoản", "Built-in course material, shared by all accounts")}>
      {tr("Có sẵn", "Built-in")}
    </span>
  );
}

function StatusPill({ doc }: { doc: Doc }) {
  const { tr } = useLang();
  if (doc.status === "Đã lập chỉ mục")
    return (
      <span className="pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        {tr(...STATUS_TEXT[doc.status])}
      </span>
    );
  if (doc.status === "Lỗi")
    return (
      <span className="pill bg-rose-50 text-rose-700 ring-1 ring-rose-200">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden />
        {tr("Lỗi", "Failed")}
      </span>
    );
  return (
    <span className="pill bg-amber-50 text-amber-700 ring-1 ring-amber-200">
      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      {tr(...STATUS_TEXT[doc.status])}
    </span>
  );
}

/** Text copied from page images by a model may be wrong: warn, and open the pages so the student can correct them. */
function OcrNote({ pages, onOpen }: { pages?: number; onOpen: () => void }) {
  const { tr } = useLang();
  if (!pages) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs font-medium text-amber-700">
      {tr(`${pages} trang đọc bằng AI, có thể sai sót`, `${pages} pages read by AI, may contain mistakes`)}
      <button type="button" onClick={onOpen} className="focus-ring rounded font-semibold text-indigo-600 underline underline-offset-2">
        {tr("Kiểm tra và sửa", "Check and fix")}
      </button>
    </span>
  );
}

function FileIcon({ name }: { name: string }) {
  const isDoc = name.endsWith(".docx") || name.endsWith(".txt");
  return (
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${isDoc ? "bg-sky-50 text-sky-600" : "bg-rose-50 text-rose-500"}`} aria-hidden>
      {isDoc ? <FileType2 className="h-[18px] w-[18px]" /> : <FileText className="h-[18px] w-[18px]" />}
    </span>
  );
}

function DeleteButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { tr } = useLang();
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-ring rounded-lg p-1.5 text-ink-400 transition hover:bg-rose-50 hover:text-rose-600"
      aria-label={tr(`Xoá ${name}`, `Delete ${name}`)}
      title={tr("Xoá tài liệu", "Delete document")}
    >
      <Trash2 className="h-4 w-4" aria-hidden />
    </button>
  );
}

type GoalForm = { output: string; deadline: string; priority: Priority };

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function CoursesView() {
  const { tr } = useLang();
  const { ready, setup, account, complete } = useDemo();
  if (!ready) return null;
  if (!setup.survey)
    return (
      <>
      <PageHeader title={tr(...TITLE)} description={tr(...SUBTITLE)} hideTitle="desktop" />
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title={tr("Làm khảo sát trước khi thêm môn", "Take the survey before adding a course")}
        text={tr("PersoAI cần quỹ giờ và giờ bận trong hồ sơ để kiểm tra mục tiêu và hạn chót của môn có khả thi không.", "PersoAI needs your weekly hours and busy times to check whether a course goal and deadline are realistic.")}
        href="/khao-sat"
        action={tr("Làm khảo sát", "Take the survey")}
      />
      </>
    );
  // Goals and documents come from the database; having a goal and ≥ 1 indexed document completes step 2.
  return <CoursesBody key={account} initialDocs={[]} initialGoalList={[]} onReady={() => complete("course")} showNext={!setup.roadmap} />;
}

function CoursesBody({
  initialDocs,
  initialGoalList,
  onReady,
  showNext,
}: {
  initialDocs: Doc[];
  initialGoalList: Goal[];
  onReady: () => void;
  showNext: boolean;
}) {
  const { lang, tr } = useLang();
  const toast = useToast();
  const [toCheck, setToCheck] = useState<{ id: string; name: string } | null>(null);
  const [docs, setDocs] = useState<Doc[]>(initialDocs);
  const [goals, setGoals] = useState<Goal[]>(initialGoalList);

  useEffect(() => {
    if (goals.length > 0 && docs.some((d) => d.status === "Đã lập chỉ mục")) onReady();
  }, [goals, docs, onReady]);
  const [dragging, setDragging] = useState(false);
  const [pendingFile, setPendingFile] = useState<{ name: string; size: number; file: File } | null>(null);
  const [pendingKind, setPendingKind] = useState<DocKind>("Tài liệu môn");
  const [toDelete, setToDelete] = useState<Doc | null>(null);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalForm, setGoalForm] = useState<GoalForm>({ output: "", deadline: "", priority: "Trung bình" });
  const [goalError, setGoalError] = useState<string | null>(null);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [goalToDelete, setGoalToDelete] = useState<Goal | null>(null);
  // The goal the student wrote in the survey, offered when the course has no goal yet.
  const [suggestion, setSuggestion] = useState<{ output: string; deadline: string | null } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0); // "Thử lại" reloads everything below
  const [courses, setCourses] = useState<CourseInfo[]>([]);
  const [courseId, setCourseId] = useState(() => readStoredCourse() ?? DEFAULT_COURSE);
  const [courseOpen, setCourseOpen] = useState(false);
  // Select mode: tick one or more courses, then delete them with everything in them.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [confirmCourses, setConfirmCourses] = useState(false);
  const [deletingCourses, setDeletingCourses] = useState(false);
  const [courseForm, setCourseForm] = useState({ name: "" });
  const [courseError, setCourseError] = useState<string | null>(null);
  const current = courses.find((c) => c.id === courseId);
  const courseLabel = serverText(current?.label ?? course.label, lang);

  // The header select (or another page) changed the course: follow it.
  useEffect(() => onCourseChange((id) => id && setCourseId(id)), []);

  // Courses, goals and documents are read from PostgreSQL; when the first load fails, the page offers to try again.
  useEffect(() => {
    api<CourseInfo[]>("/courses").then((c) => {
      if (!c) return setFailed(true);
      setCourses(c);
      setCourseId((cur) => pickCourse(c, cur)); // a stale id (another account) falls back to a course this user has
    });
  }, [attempt]);
  // The chips show what each course still lacks, so re-read the counts after goals or documents change.
  useEffect(() => {
    if (live) void api<CourseInfo[]>("/courses").then((c) => c && setCourses(c));
  }, [live, goals, docs]);
  useEffect(() => {
    let alive = true; // an answer about the course shown before is dropped
    const q = `?course=${encodeURIComponent(courseId)}`;
    Promise.all([apiOrError<Goal[]>(`/goals${q}`), apiOrError<Doc[]>(`/documents${q}`)]).then(([gr, dr]) => {
      if (!alive) return;
      const [g, d] = [gr.data, dr.data];
      // 404: the remembered course is not this user's; the course list above picks another one.
      if (!g || !d) return setFailed(gr.status !== 404 && dr.status !== 404);
      setGoals(g);
      setDocs(d);
      setLive(true);
      if (g.length === 0) void loadSuggestion(q);
      else setSuggestion(null);
    });
    return () => {
      alive = false;
    };
  }, [courseId, attempt]);

  // Whether the course shown has a roadmap yet: each course gets its own, so a course added later needs the button too.
  const [roadmapOf, setRoadmapOf] = useState<{ course: string; active: boolean; draft: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    void api<{ active?: unknown; draft?: unknown }>(`/roadmap/current?course=${encodeURIComponent(courseId)}`).then((r) => {
      if (alive && r) setRoadmapOf({ course: courseId, active: !!r.active, draft: !!r.draft });
    });
    return () => {
      alive = false;
    };
  }, [courseId, attempt]);

  async function loadSuggestion(q = `?course=${encodeURIComponent(courseId)}`) {
    const s = await api<{ output: string | null; deadline: string | null }>(`/goals/suggestion${q}`);
    setSuggestion(s?.output ? { output: s.output, deadline: s.deadline } : null);
  }

  // Switching course clears the lists first so the previous course's goals and files are never shown under the new name.
  function selectCourse(id: string) {
    if (id === courseId) return;
    setGoals([]);
    setDocs([]);
    setSuggestion(null);
    storeCourse(id);
    setCourseId(id);
  }

  function togglePicked(id: string) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }

  function stopSelecting() {
    setSelecting(false);
    setPicked([]);
  }

  async function deleteCourses() {
    if (picked.length === 0 || deletingCourses) return;
    setDeletingCourses(true);
    const { data, error } = await apiOrError<{ deleted: number; courses: CourseInfo[] }>("/courses/delete", { method: "POST", body: { ids: picked } });
    setDeletingCourses(false);
    if (!data) {
      setConfirmCourses(false);
      return toast.fail(error ?? tr("Không xoá được môn học.", "Could not delete the course."));
    }
    setCourses(data.courses);
    if (picked.includes(courseId)) {
      const next = pickCourse(data.courses, null);
      setGoals([]);
      setDocs([]);
      setSuggestion(null);
      storeCourse(next); // header, Roadmap and Plan follow the new choice
      setCourseId(next);
    }
    toast.show(tr(`Đã xoá ${data.deleted} môn học cùng dữ liệu của môn`, `Deleted ${data.deleted} courses and their data`));
    setConfirmCourses(false);
    stopSelecting();
  }

  const once = useOnce();
  const chips = useChosenInSight(`${courseId}/${courses.length}`);

  async function saveCourse() {
    if (courseForm.name.trim().length < 2) return setCourseError(tr("Hãy nhập tên môn học (ít nhất 2 ký tự).", "Enter the course name (at least 2 characters)."));
    const { data, error } = await apiOrError<{ id: string; builtIn?: boolean; courses: CourseInfo[] }>("/courses", { method: "POST", body: courseForm });
    if (!data) return setCourseError(error ?? tr("Không thêm được môn học.", "Could not add the course."));
    setCourses(data.courses);
    selectCourse(data.id);
    setCourseOpen(false);
    setCourseForm({ name: "" });
    setCourseError(null);
    // A name such as "Cơ sở dữ liệu" joins the built-in course, whose documents are already indexed.
    const added = data.courses.find((c) => c.id === data.id);
    toast.show(data.builtIn && added ? tr(`Đã thêm môn ${added.label}, kèm ${added.documents} tài liệu có sẵn`, `Added ${serverText(added.label, lang)} with ${added.documents} built-in documents`) : tr("Đã thêm môn học mới", "Course added"));
  }

  // Send the file content (base64) to NestJS; NestJS forwards to ai-service /ingest and returns the updated list.
  async function uploadLive(file: File) {
    const { name, size } = file;
    setDocs((d) => [...d.filter((x) => x.id || x.name !== name), { name, kind: pendingKind, status: "Đang xử lý" }]); // one waiting row per file name
    if (size <= MAX_BYTES) toast.note(tr(`Đang trích chữ và lập chỉ mục "${name}"`, `Extracting and indexing "${name}"`));
    const contentB64 = size > MAX_BYTES ? "" : await fileToBase64(file);
    const { data: d, error } = await apiOrError<Doc[]>(`/documents?course=${encodeURIComponent(courseId)}`, { method: "POST", body: { name, kind: pendingKind, size, contentB64 } });
    if (!d) {
      setDocs((x) => x.filter((y) => !(y.name === name && !y.id)));
      return toast.fail(error ?? tr("Không tải lên được tài liệu.", "Could not upload the document."));
    }
    setDocs(d);
    const mine = d.filter((x) => x.name === name).pop();
    if (mine?.status === "Lỗi") return toast.fail(size > MAX_BYTES ? tr(`"${name}" vượt quá 20 MB`, `"${name}" is larger than 20 MB`) : tr(`Không lập chỉ mục được "${name}"`, `Could not index "${name}"`));
    toast.show(
      mine?.ocrPages
          ? tr(`Đã lập chỉ mục "${name}". ${mine.ocrPages} trang được đọc bằng AI, nên đối chiếu lại`, `Indexed "${name}". ${mine.ocrPages} pages were read by AI, please check them`)
          : tr(`Đã lập chỉ mục "${name}"`, `Indexed "${name}"`),
    );
  }

  function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const f = files[0];
    setPendingKind("Tài liệu môn");
    setPendingFile({ name: f.name, size: f.size, file: f });
  }

  function startUpload() {
    if (!pendingFile) return;
    const { name, size, file } = pendingFile;
    setPendingFile(null);
    if (live) return void uploadLive(file);
    if (size > MAX_BYTES) {
      setDocs((d) => [...d, { name, kind: pendingKind, status: "Lỗi", error: tr("File vượt quá 20 MB.", "The file is larger than 20 MB.") }]);
      toast.fail(tr(`"${name}" vượt quá 20 MB`, `"${name}" is larger than 20 MB`));
      return;
    }
    setDocs((d) => [...d, { name, kind: pendingKind, status: "Đang xử lý" }]);
    toast.note(tr(`Đang trích chữ và lập chỉ mục "${name}"`, `Extracting and indexing "${name}"`));
    // Sample: a file with "scan" in its name simulates a scanned PDF without a text layer.
    const scanned = /scan/i.test(name);
    window.setTimeout(() => {
      setDocs((d) =>
        d.map((x) =>
          x.name === name && x.status === "Đang xử lý"
            ? scanned
              ? { ...x, status: "Lỗi", error: scannedError }
              : { ...x, status: "Đã lập chỉ mục", pages: name.endsWith(".pdf") ? "12 trang" : undefined }
            : x,
        ),
      );
    }, 2200);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    if (live && toDelete.id) {
      const d = await api<Doc[]>(`/documents/${toDelete.id}`, { method: "DELETE" });
      if (!d) return toast.fail(tr("Không xoá được tài liệu.", "Could not delete the document."));
      setDocs(d);
    } else setDocs((d) => d.filter((x) => x.name !== toDelete.name));
    toast.show(tr(`Đã xoá "${toDelete.name}" và các đoạn đã lập chỉ mục`, `Deleted "${toDelete.name}" and its indexed passages`));
    setToDelete(null);
  }

  function closeGoal() {
    setGoalOpen(false);
    setEditingGoal(null);
    setGoalForm({ output: "", deadline: "", priority: "Trung bình" });
    setGoalError(null);
  }

  function openEditGoal(g: Goal) {
    setEditingGoal(g);
    setGoalForm({ output: g.output, deadline: g.deadlineIso ?? "", priority: g.priority });
    setGoalError(null);
    setGoalOpen(true);
  }

  // The survey goal fills the form; only the deadline is missing, and the text can still be edited.
  function useSurveyGoal() {
    setEditingGoal(null);
    setGoalForm({ output: suggestion?.output ?? "", deadline: suggestion?.deadline ?? "", priority: "Trung bình" });
    setGoalError(null);
    setGoalOpen(true);
  }

  async function confirmDeleteGoal() {
    const g = goalToDelete;
    if (!g) return;
    setGoalToDelete(null);
    if (live) {
      const { data, error } = await apiOrError<Goal[]>(`/goals/${g.id}`, { method: "DELETE" });
      if (error || !data) return toast.fail(error ?? tr("Không xoá được mục tiêu", "Could not delete the goal"));
      setGoals(data);
      if (data.length === 0) void loadSuggestion();
    } else {
      setGoals((list) => list.filter((x) => x.id !== g.id));
    }
    toast.show(tr("Đã xoá mục tiêu", "Goal deleted"));
  }

  async function saveGoal() {
    if (!goalForm.output.trim()) return setGoalError(tr("Hãy nhập đầu ra mong muốn.", "Enter the outcome you want."));
    if (!goalForm.deadline) return setGoalError(tr("Mục tiêu cần có hạn chót.", "A goal needs a deadline."));
    const editing = editingGoal;
    if (live) {
      const { data, error } = editing
        ? await apiOrError<Goal[]>(`/goals/${editing.id}`, { method: "PUT", body: goalForm })
        : await apiOrError<Goal[]>(`/goals?course=${encodeURIComponent(courseId)}`, { method: "POST", body: goalForm });
      if (error || !data) return setGoalError(error ?? tr("Không lưu được mục tiêu.", "Could not save the goal."));
      setGoals(data);
      setSuggestion(null);
    } else if (editing) {
      const [y, m, d] = goalForm.deadline.split("-");
      setGoals((g) => g.map((x) => (x.id === editing.id ? { ...x, output: goalForm.output.trim(), deadline: `${d}/${m}/${y}`, deadlineIso: goalForm.deadline, priority: goalForm.priority } : x)));
    } else {
      const [y, m, d] = goalForm.deadline.split("-");
      setGoals((g) => [
        ...g,
        { id: `g-${g.length + 1}`, output: goalForm.output.trim(), deadline: `${d}/${m}/${y}`, priority: goalForm.priority, status: "Đang theo đuổi" },
      ]);
    }
    closeGoal();
    toast.show(editing ? tr("Đã cập nhật mục tiêu", "Goal updated") : tr("Đã tạo mục tiêu mới", "Goal created"));
  }

  const indexed = docs.filter((d) => d.status === "Đã lập chỉ mục").length;

  // A goal past its deadline no longer leads the roadmap, so a new one can take its place.
  const pursued = goals.some((g) => g.status === "Đang theo đuổi");
  const ready = pursued && indexed > 0;
  const needsRoadmap = live && courses.length > 0 && roadmapOf?.course === courseId && !roadmapOf.active;
  // The first course of a new student is step 2 of the 4 setup steps; a later course is not.
  const step = showNext ? tr("Bước 2/4: thêm", "Step 2/4: add") : tr("Để soạn lộ trình cho môn này, thêm", "To draft this course's roadmap, add");

  if (failed)
    return (
      <>
        <PageHeader title={tr(...TITLE)} description={tr(...SUBTITLE)} hideTitle="desktop" />
        <OfflineState
          onRetry={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        />
      </>
    );

  const hasList = live && courses.length > 0;
  const allPicked = picked.length === courses.length;

  return (
    <>
    {/* Same shape as the top of the Today page: heading, small actions on the right, course chips below; raised as one card. */}
    <section aria-label={tr("Môn học", "Courses")} className="mb-5 rounded-lg border border-line bg-white p-4 shadow-lift sm:px-6 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <header className="min-w-0 flex-1 basis-72">
          <h1 className="page-title lg:sr-only">{tr(...TITLE)}</h1>
          <p className="mt-0.5 text-sm text-ink-500">
            {hasList && tr(`${courses.length} môn · `, `${courses.length} courses · `)}{tr("PersoAI trả lời từ tài liệu đã lập chỉ mục; phần ngoài tài liệu chỉ hiện khi bạn bấm và có cảnh báo.", "PersoAI answers from indexed materials; anything from outside them appears only on request, with a warning.")}
          </p>
        </header>
        {hasList && (
          <div className="flex items-center gap-1.5">
            {selecting ? (
              <>
                <button type="button" className="btn-ghost px-3 py-2" onClick={() => setPicked(allPicked ? [] : courses.map((c) => c.id))}>
                  {allPicked ? <SquareX className="h-4 w-4" aria-hidden /> : <CheckSquare className="h-4 w-4" aria-hidden />}
                  {allPicked ? tr("Bỏ chọn", "Clear") : tr("Chọn tất cả", "Select all")}
                </button>
                <button type="button" className="btn-danger px-3 py-2" disabled={picked.length === 0} onClick={() => setConfirmCourses(true)} aria-label={tr(`Xoá ${picked.length} môn đã chọn`, `Delete ${picked.length} selected courses`)}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  {tr("Xoá", "Delete")}{picked.length > 0 && ` ${picked.length}`}
                </button>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg text-ink-500 hover:bg-slate-50" onClick={stopSelecting} aria-label={tr("Thoát chế độ xoá", "Leave delete mode")} title={tr("Thoát chế độ xoá", "Leave delete mode")}>
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </>
            ) : (
              <>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:border-indigo-600" onClick={() => setCourseOpen(true)} aria-label={tr("Thêm môn học", "Add a course")} title={tr("Thêm môn học", "Add a course")}>
                  <Plus className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:border-rose-600" onClick={() => setSelecting(true)} aria-label={tr("Xoá môn học", "Delete courses")} title={tr("Xoá môn học", "Delete courses")}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {hasList && (
        <div ref={chips} className="scrollbar-thin mt-3 flex gap-2 overflow-x-auto p-0.5" role="group" aria-label={tr("Chọn môn học", "Choose a course")}>
          {courses.map((c) => {
            const on = selecting ? picked.includes(c.id) : c.id === courseId;
            const missing = c.goals === 0 ? tr("thiếu mục tiêu", "no goal") : c.documents === 0 ? tr("thiếu tài liệu", "no material") : null;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                title={serverText(c.label, lang)}
                onClick={() => (selecting ? togglePicked(c.id) : selectCourse(c.id))}
                className={`focus-ring shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
                  selecting && on
                    ? "border-rose-500 bg-rose-50 text-rose-700"
                    : on
                      ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                      : "border-line bg-white text-ink-700 hover:border-indigo-600"
                }`}
              >
                {selecting && <input type="checkbox" readOnly checked={on} tabIndex={-1} aria-hidden className="mr-2 align-middle accent-rose-600" />}
                {serverText(c.name, lang)}
                <span className={`ml-2 text-xs font-normal ${missing ? "text-amber-700" : "text-ink-500"}`}>{missing ?? tr(`${c.documents} tài liệu`, `${c.documents} docs`)}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
    {needsRoadmap && (
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm" role="status">
        <span className="min-w-[220px] flex-1 text-ink-900">
          {ready
            ? tr("Đã có mục tiêu và tài liệu đã lập chỉ mục. Bước tiếp theo: chọn hướng học và xác nhận lộ trình.", "Goal and indexed material are ready. Next: pick a direction and confirm the roadmap.")
            : `${step} ${[!pursued && tr("một mục tiêu (kết quả mong muốn và hạn chót)", "a goal (outcome and deadline)"), indexed === 0 && tr("ít nhất một tài liệu môn học", "at least one course document")].filter(Boolean).join(tr(" và ", " and "))}.`}
        </span>
        {ready && (
          <Link href="/lo-trinh" onClick={() => storeCourse(courseId)} className="btn-primary px-3 py-1.5">
            {roadmapOf.draft ? tr("Xem bản nháp lộ trình", "View draft roadmap") : tr("Soạn lộ trình", "Draft roadmap")}
          </Link>
        )}
      </div>
    )}
    {live && courses.length === 0 && (
      <div className="card p-8 text-center">
        <BookOpen className="mx-auto h-10 w-10 text-indigo-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-ink-900">{tr("Chưa có môn học nào", "No courses yet")}</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">{tr("Thêm môn bạn muốn học, rồi đặt mục tiêu và tải tài liệu cho môn đó.", "Add the course you want to study, then set a goal and upload its materials.")}</p>
        <button type="button" className="btn-primary mt-4 px-4 py-2" onClick={() => setCourseOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden />
          {tr("Thêm môn học đầu tiên", "Add your first course")}
        </button>
      </div>
    )}
    <div className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
      <FadeUp className={`min-w-0 ${live && courses.length === 0 ? "hidden" : ""}`}>
        <article className="card overflow-hidden">
          <div className="grid h-28 place-items-center bg-indigo-50" aria-hidden>
            {current && !current.builtIn ? <BookOpen className="h-10 w-10 text-indigo-600" /> : <Database className="h-10 w-10 text-indigo-600" />}
          </div>
          <div className="p-6">
            <p className="label-eyebrow">{tr("Môn học", "Course")}</p>
            <h2 className="mt-1 text-xl font-semibold text-ink-900">{courseLabel}</h2>
            {current && !current.builtIn && (
              <p className="mt-2 text-sm text-ink-500">{tr("Môn bạn tự thêm. Hỏi đáp trả lời từ tài liệu bạn tải lên cho môn này.", "A course you added. Answers come from the materials you upload for it.")}</p>
            )}
            <div className="mt-4 flex flex-wrap gap-1.5">
              <span className="pill bg-indigo-50 text-indigo-700">{tr(`${docs.length} tài liệu`, `${docs.length} documents`)}</span>
              <span className="pill bg-emerald-50 text-emerald-700">{indexed} {tr("đã lập chỉ mục", "indexed")}</span>
            </div>
            {live && current && <PracticeLanguageSelect courseId={courseId} />}

            <div className="mt-6 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink-900">{tr("Mục tiêu", "Goal")}</h3>
              {/* One goal per course: the roadmap and the weekly plan follow a single goal. */}
              <button
                type="button"
                className="btn-secondary px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => setGoalOpen(true)}
                disabled={live && pursued}
                title={live && pursued ? tr("Mỗi môn có một mục tiêu. Thêm môn khác để đặt mục tiêu mới.", "Each course has one goal. Add another course for a new goal.") : undefined}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {tr("Thêm mục tiêu", "Add a goal")}
              </button>
            </div>
            {live && goals.length > 0 && !pursued && <p className="mt-2 text-xs text-ink-500">{tr("Mục tiêu đã qua hạn chót. Bạn có thể dời hạn, hoặc thêm mục tiêu mới; kế hoạch và báo cáo cũ vẫn được giữ.", "The goal is past its deadline. Move the deadline, or add a new goal; earlier plans and reports are kept.")}</p>}
            {live && pursued && <p className="mt-2 text-xs text-ink-500">{tr("Mỗi môn có một mục tiêu. Muốn học thêm, hãy thêm môn khác.", "Each course has one goal. To study more, add another course.")}</p>}
            {goals.length === 0 && suggestion && (
              <div className="mt-3 rounded-2xl border border-line bg-slate-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{tr("Mục tiêu bạn ghi trong khảo sát", "The goal you wrote in the survey")}</p>
                <p className="mt-1.5 flex items-start gap-2 text-sm font-semibold text-ink-900">
                  <Target className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" aria-hidden />
                  {suggestion.output}
                </p>
                {suggestion.deadline ? (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-500">
                    <CalendarClock className="h-3.5 w-3.5 text-cyan-500" aria-hidden />
                    {tr("Hạn chót lấy từ khảo sát:", "Deadline from the survey:")} {suggestion.deadline.split("-").reverse().join("/")}. {tr("Bạn vẫn sửa được trước khi lưu.", "You can still change it before saving.")}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-ink-500">{tr("Bạn chọn hạn chót khi lưu: khảo sát chưa ghi ngày, hoặc ngày đó đã qua hay cách hơn 20 tuần. Nội dung vẫn sửa được.", "Choose a deadline when saving: the survey has no date, or it has passed or is more than 20 weeks away. The text can still be edited.")}</p>
                )}
                <button type="button" className="btn-primary mt-2.5 px-3 py-1.5 text-xs" onClick={useSurveyGoal}>
                  {tr("Dùng mục tiêu này", "Use this goal")}
                </button>
              </div>
            )}
            {goals.length === 0 && !suggestion && <p className="mt-3 text-sm text-ink-500">{tr("Chưa có mục tiêu. Bấm “Thêm mục tiêu” để nhập kết quả mong muốn và hạn chót.", "No goal yet. Press “Add a goal” to enter the outcome and deadline.")}</p>}
            <ul className="mt-3 space-y-2">
              {goals.map((g) => (
                <li key={g.id} className="rounded-2xl bg-slate-50 p-3">
                  <div className="flex items-start gap-2">
                    <p className="flex min-w-0 flex-1 items-start gap-2 text-sm font-semibold text-ink-900">
                      <Target className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" aria-hidden />
                      {g.output}
                    </p>
                    <button type="button" className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-ink-500 hover:bg-white hover:text-indigo-600" onClick={() => openEditGoal(g)} aria-label={tr(`Sửa mục tiêu ${g.output}`, `Edit goal ${g.output}`)}>
                      <Pencil className="h-4 w-4" aria-hidden />
                    </button>
                    <button type="button" className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-ink-500 hover:bg-white hover:text-rose-600" onClick={() => setGoalToDelete(g)} aria-label={tr(`Xoá mục tiêu ${g.output}`, `Delete goal ${g.output}`)}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 pl-6 text-xs text-ink-500">
                    <CalendarClock className="h-3.5 w-3.5 text-cyan-500" aria-hidden />
                    {tr("Hạn", "Due")} {g.deadline}
                    <span className={`pill ${priorityStyle[g.priority]}`}>{tr(`Ưu tiên ${g.priority.toLowerCase()}`, `${PRIORITY_TEXT[g.priority][1]} priority`)}</span>
                    {g.status !== "Đang theo đuổi" && <span className="pill bg-slate-200 text-ink-700">{g.status === "Đã kết thúc" ? tr("Đã kết thúc", "Ended") : tr("Đã quá hạn", "Past its deadline")}</span>}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </article>
      </FadeUp>

      <div className={`min-w-0 space-y-5 ${live && courses.length === 0 ? "hidden" : ""}`}>
        <FadeUp delay={0.06}>
          <section aria-labelledby="docs-heading" className="card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
              <h2 id="docs-heading" className="text-base font-bold text-ink-900">
                {tr("Tài liệu", "Materials")}
              </h2>
              <span className="text-xs font-medium text-ink-400">{docs.length} {tr("file", "files")}</span>
            </div>

            <table className="hidden w-full text-left text-sm sm:table">
              <thead>
                <tr className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                  <th scope="col" className="px-5 py-3 font-semibold">{tr("Tên file", "File name")}</th>
                  <th scope="col" className="px-3 py-3 font-semibold">{tr("Loại", "Type")}</th>
                  <th scope="col" className="px-3 py-3 font-semibold">{tr("Số trang", "Pages")}</th>
                  <th scope="col" className="px-3 py-3 font-semibold">{tr("Trạng thái", "Status")}</th>
                  <th scope="col" className="px-5 py-3"><span className="sr-only">{tr("Thao tác", "Actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {docs.length === 0 && (
                  <tr className="border-t border-slate-100">
                    <td colSpan={5} className="px-5 py-6 text-center text-ink-500">
                      {tr("Chưa có tài liệu. Tải slide hoặc giáo trình ở ô bên dưới.", "No materials yet. Upload slides or a textbook below.")}
                    </td>
                  </tr>
                )}
                {docs.map((d) => (
                  <tr key={d.id ?? `new-${d.name}`} className="border-t border-slate-100 align-top transition-colors hover:bg-indigo-50/40">
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-3">
                        <FileIcon name={d.name} />
                        <span className="min-w-0">
                          <span className="block break-all font-semibold text-ink-900">{d.name}</span>
                          {d.error && <span className="mt-0.5 block text-xs font-medium text-rose-600">{d.error}</span>}
                          <OcrNote pages={d.ocrPages} onOpen={() => d.id && setToCheck({ id: d.id, name: d.name })} />
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`pill ${kindStyle[d.kind]}`}>{tr(...KIND_TEXT[d.kind])}</span>
                    </td>
                    <td className="px-3 py-3 text-ink-500">{d.pages ? pagesText(d.pages, tr) : "—"}</td>
                    <td className="px-3 py-3">
                      <StatusPill doc={d} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      {d.shared ? <SharedPill /> : <DeleteButton name={d.name} onClick={() => setToDelete(d)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <ul className="divide-y divide-slate-100 sm:hidden">
              {docs.length === 0 && <li className="px-4 py-6 text-center text-sm text-ink-500">{tr("Chưa có tài liệu. Tải slide hoặc giáo trình ở ô bên dưới.", "No materials yet. Upload slides or a textbook below.")}</li>}
              {docs.map((d) => (
                <li key={d.id ?? `new-${d.name}`} className="flex gap-3 px-4 py-3">
                  <FileIcon name={d.name} />
                  <div className="min-w-0 flex-1">
                    <p className="break-all text-sm font-semibold text-ink-900">{d.name}</p>
                    {d.error && <p className="mt-0.5 text-xs font-medium text-rose-600">{d.error}</p>}
                    <OcrNote pages={d.ocrPages} onOpen={() => d.id && setToCheck({ id: d.id, name: d.name })} />
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className={`pill ${kindStyle[d.kind]}`}>{tr(...KIND_TEXT[d.kind])}</span>
                      {d.pages && <span className="pill bg-slate-100 text-ink-500">{pagesText(d.pages, tr)}</span>}
                      <StatusPill doc={d} />
                    </p>
                  </div>
                  {d.shared ? <SharedPill /> : <DeleteButton name={d.name} onClick={() => setToDelete(d)} />}
                </li>
              ))}
            </ul>
          </section>
        </FadeUp>

        <FadeUp delay={0.12}>
          <section aria-labelledby="upload-heading">
            <h2 id="upload-heading" className="sr-only">
              {tr("Tải tài liệu lên", "Upload materials")}
            </h2>
            <motion.label
              htmlFor="file-upload"
              onDragOver={(e: React.DragEvent) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e: React.DragEvent) => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              animate={{ scale: dragging ? 1.01 : 1 }}
              className={`flex cursor-pointer flex-col items-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors focus-within:ring-2 focus-within:ring-indigo-600 focus-within:ring-offset-2 ${
                dragging ? "border-indigo-600 bg-indigo-50" : "border-line-strong bg-white hover:border-indigo-600"
              }`}
            >
              <UploadCloud className="h-10 w-10 text-indigo-600" aria-hidden />
              <span className="text-base font-semibold text-ink-900">
                {tr("Kéo-thả file vào đây hoặc", "Drop a file here or")} <span className="text-gradient">{tr("chọn file", "choose a file")}</span>
              </span>
              <span className="text-sm text-ink-500">{tr(...uploadHint)}</span>
              <span className="text-xs text-ink-400">{tr("Trang quét (ảnh) được đọc bằng AI: tối đa 100 trang mỗi file, có thể mất vài phút.", "Scanned (image) pages are read by AI: up to 100 per file, this can take a few minutes.")}</span>
              <input
                ref={inputRef}
                id="file-upload"
                type="file"
                accept=".pdf,.docx,.txt"
                className="sr-only"
                onChange={(e) => {
                  handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </motion.label>
          </section>
        </FadeUp>
      </div>

      <Modal
        open={pendingFile !== null}
        onClose={() => setPendingFile(null)}
        title={tr("Tài liệu này thuộc loại nào?", "What kind of document is this?")}
        description={pendingFile?.name}
        icon={<UploadCloud className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setPendingFile(null)}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={startUpload}>
              {tr("Tải lên và lập chỉ mục", "Upload and index")}
            </button>
          </>
        }
      >
        <fieldset className="space-y-2">
          <legend className="sr-only">{tr("Loại tài liệu", "Document type")}</legend>
          {docKinds.map((k) => (
            <label
              key={k}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition focus-within:ring-2 focus-within:ring-indigo-500 ${
                pendingKind === k ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200 bg-white hover:border-indigo-200"
              }`}
            >
              <input type="radio" name="kind" checked={pendingKind === k} onChange={() => setPendingKind(k)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-ink-900">{tr(...KIND_TEXT[k])}</span>
                <span className="text-xs text-ink-500">{tr(...kindHelp[k])}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Modal>

      <Modal
        open={toDelete !== null}
        onClose={() => setToDelete(null)}
        title={tr("Xoá tài liệu này?", "Delete this document?")}
        description={toDelete?.name}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setToDelete(null)} data-autofocus>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-danger" onClick={() => void once(confirmDelete)}>
              {tr("Xoá tài liệu", "Delete document")}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          {tr("File và toàn bộ đoạn đã lập chỉ mục sẽ bị xoá. Sau khi xoá, hỏi đáp sẽ không trích dẫn từ tài liệu này nữa.", "The file and all its indexed passages will be deleted. Answers will no longer cite it.")}
        </p>
      </Modal>

      <Modal
        open={goalOpen}
        onClose={closeGoal}
        title={editingGoal ? tr("Sửa mục tiêu", "Edit goal") : tr("Thêm mục tiêu", "Add a goal")}
        description={tr(`Môn ${courseLabel}`, `Course: ${courseLabel}`)}
        icon={<Target className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeGoal}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="submit" form="goal-form" className="btn-primary">
              {tr("Lưu mục tiêu", "Save goal")}
            </button>
          </>
        }
      >
        <form id="goal-form" onSubmit={(e) => { e.preventDefault(); void once(saveGoal); }} className="space-y-4" noValidate>
          {goalError && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {goalError}
            </p>
          )}
          <div>
            <label htmlFor="goal-output" className="text-sm font-semibold text-ink-700">
              {tr("Đầu ra mong muốn", "Desired outcome")}
            </label>
            <input
              id="goal-output"
              value={goalForm.output}
              onChange={(e) => setGoalForm({ ...goalForm, output: e.target.value })}
              placeholder={current?.builtIn === false ? tr("Ví dụ: Đạt trên 8 điểm thi cuối kỳ", "E.g. score above 8 in the final exam") : tr("Ví dụ: Thi cuối kỳ CSDL đạt trên 8", "E.g. score above 8 in the database final")}
              className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm placeholder:text-ink-400"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="goal-deadline" className="text-sm font-semibold text-ink-700">
                {tr("Hạn chót", "Deadline")}
              </label>
              <input
                id="goal-deadline"
                type="date"
                value={goalForm.deadline}
                onChange={(e) => setGoalForm({ ...goalForm, deadline: e.target.value })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="goal-priority" className="text-sm font-semibold text-ink-700">
                {tr("Mức ưu tiên", "Priority")}
              </label>
              <select
                id="goal-priority"
                value={goalForm.priority}
                onChange={(e) => setGoalForm({ ...goalForm, priority: e.target.value as Priority })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              >
                {(Object.keys(PRIORITY_TEXT) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {tr(...PRIORITY_TEXT[p])}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={goalToDelete !== null}
        onClose={() => setGoalToDelete(null)}
        title={tr("Xoá mục tiêu này?", "Delete this goal?")}
        description={goalToDelete?.output}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setGoalToDelete(null)} data-autofocus>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-danger" onClick={confirmDeleteGoal}>
              {tr("Xoá mục tiêu", "Delete goal")}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          {goalToDelete && (goalToDelete.plans ?? 0) > 0
            ? tr(`Mục tiêu này đang có ${goalToDelete.plans} kế hoạch hoặc lộ trình. Xoá mục tiêu sẽ xoá cả chúng, cùng nhiệm vụ và nhật ký học đi kèm. Không hoàn tác được.`, `This goal has ${goalToDelete.plans} plans or roadmaps. Deleting it also deletes them, with their tasks and study logs. This cannot be undone.`)
            : tr("Mục tiêu chưa có kế hoạch hay lộ trình nào gắn kèm. Bạn có thể đặt lại mục tiêu bất cứ lúc nào.", "No plan or roadmap is attached to this goal. You can set it again at any time.")}
        </p>
      </Modal>

      <Modal
        open={confirmCourses}
        onClose={() => !deletingCourses && setConfirmCourses(false)}
        title={picked.length === 1 ? tr("Xoá môn học này?", "Delete this course?") : tr(`Xoá ${picked.length} môn học?`, `Delete ${picked.length} courses?`)}
        description={courses.filter((c) => picked.includes(c.id)).map((c) => serverText(c.label, lang)).join("; ")}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setConfirmCourses(false)} disabled={deletingCourses} data-autofocus>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="button" className="btn-danger" onClick={deleteCourses} disabled={deletingCourses}>
              {deletingCourses ? tr("Đang xoá…", "Deleting…") : tr("Xoá môn học", "Delete courses")}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          {tr("Xoá môn sẽ xoá cả mục tiêu, lộ trình, kế hoạch, nhật ký học, báo cáo tuần, tài liệu bạn đã tải, câu hỏi luyện tập và hội thoại của môn đó. Không hoàn tác được.", "Deleting a course also deletes its goal, roadmap, plans, study log, weekly reports, your uploads, practice questions and conversations. This cannot be undone.")}
          {courses.some((c) => picked.includes(c.id) && c.builtIn) && tr(" Tài liệu có sẵn dùng chung của môn không bị xoá; môn chỉ biến mất khỏi danh sách của bạn.", " The shared built-in materials are not deleted; the course just leaves your list.")}
        </p>
      </Modal>

      <Modal
        open={courseOpen}
        onClose={() => setCourseOpen(false)}
        title={tr("Thêm môn học", "Add a course")}
        description={tr("Bất kỳ môn nào của ngành bạn đang học.", "Any course in your field of study.")}
        icon={<BookOpen className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setCourseOpen(false)}>
              {tr("Huỷ", "Cancel")}
            </button>
            <button type="submit" form="course-form" className="btn-primary">
              {tr("Thêm môn", "Add course")}
            </button>
          </>
        }
      >
        <form id="course-form" onSubmit={(e) => { e.preventDefault(); void once(saveCourse); }} className="space-y-4" noValidate>
          {courseError && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {courseError}
            </p>
          )}
          <div>
            <label htmlFor="course-name" className="text-sm font-semibold text-ink-700">
              {tr("Tên môn học", "Course name")}
            </label>
            <input
              id="course-name"
              value={courseForm.name}
              maxLength={80}
              onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
              placeholder={tr("Ví dụ: Marketing căn bản", "E.g. Principles of Marketing")}
              className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm placeholder:text-ink-400"
            />
          </div>
        </form>
      </Modal>

      <PageTextModal doc={toCheck} onClose={() => setToCheck(null)} />
    </div>
    </>
  );
}
