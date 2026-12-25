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

const TITLE = "Môn học & tài liệu";
const SUBTITLE = "Mục tiêu, hạn chót và tài liệu của từng môn. PersoAI chỉ trả lời từ tài liệu đã lập chỉ mục.";
const MAX_BYTES = 20 * 1024 * 1024;

const kindStyle: Record<DocKind, string> = {
  "Tài liệu môn": "bg-indigo-50 text-indigo-700",
  "Bài làm của tôi": "bg-violet-50 text-violet-700",
  "Tham khảo": "bg-cyan-50 text-cyan-700",
};

const kindHelp: Record<DocKind, string> = {
  "Tài liệu môn": "Slide, giáo trình. Nguồn tin cậy, được ưu tiên khi trả lời.",
  "Tham khảo": "Tài liệu thêm ngoài chương trình.",
  "Bài làm của tôi": "Bài bạn tự làm. Dùng để góp ý, không xem là nguồn đúng.",
};

const priorityStyle: Record<Priority, string> = {
  Cao: "bg-rose-50 text-rose-700",
  "Trung bình": "bg-amber-50 text-amber-700",
  Thấp: "bg-slate-100 text-ink-500",
};

/** Built-in document of the course: shared by every account, so it has no delete button. */
function SharedPill() {
  return (
    <span className="pill bg-slate-100 text-ink-500" title="Tài liệu có sẵn của môn học, dùng chung cho mọi tài khoản">
      Có sẵn
    </span>
  );
}

function StatusPill({ doc }: { doc: Doc }) {
  if (doc.status === "Đã lập chỉ mục")
    return (
      <span className="pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        {doc.status}
      </span>
    );
  if (doc.status === "Lỗi")
    return (
      <span className="pill bg-rose-50 text-rose-700 ring-1 ring-rose-200">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden />
        Lỗi
      </span>
    );
  return (
    <span className="pill bg-amber-50 text-amber-700 ring-1 ring-amber-200">
      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      {doc.status}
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
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-ring rounded-lg p-1.5 text-ink-400 transition hover:bg-rose-50 hover:text-rose-600"
      aria-label={`Xoá ${name}`}
      title="Xoá tài liệu"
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
  const { ready, setup, account, complete } = useDemo();
  if (!ready) return null;
  if (!setup.survey)
    return (
      <>
      <PageHeader title={TITLE} description={SUBTITLE} />
      <EmptyState
        icon={<Target className="h-8 w-8" />}
        title="Làm khảo sát trước khi thêm môn"
        text="PersoAI cần quỹ giờ và giờ bận trong hồ sơ để kiểm tra mục tiêu và hạn chót của môn có khả thi không."
        href="/khao-sat"
        action="Làm khảo sát"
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
  const toast = useToast();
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
  const courseLabel = current?.label ?? course.label;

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
      return toast.show(error ?? "Không xoá được môn học.");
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
    toast.show(`Đã xoá ${data.deleted} môn học cùng dữ liệu của môn`);
    setConfirmCourses(false);
    stopSelecting();
  }

  async function saveCourse(e: React.FormEvent) {
    e.preventDefault();
    if (courseForm.name.trim().length < 2) return setCourseError("Hãy nhập tên môn học (ít nhất 2 ký tự).");
    const { data, error } = await apiOrError<{ id: string; builtIn?: boolean; courses: CourseInfo[] }>("/courses", { method: "POST", body: courseForm });
    if (!data) return setCourseError(error ?? "Không thêm được môn học.");
    setCourses(data.courses);
    selectCourse(data.id);
    setCourseOpen(false);
    setCourseForm({ name: "" });
    setCourseError(null);
    // A name such as "Cơ sở dữ liệu" joins the built-in course, whose documents are already indexed.
    const added = data.courses.find((c) => c.id === data.id);
    toast.show(data.builtIn && added ? `Đã thêm môn ${added.label}, kèm ${added.documents} tài liệu có sẵn` : "Đã thêm môn học mới");
  }

  // Send the file content (base64) to NestJS; NestJS forwards to ai-service /ingest and returns the updated list.
  async function uploadLive(file: File) {
    const { name, size } = file;
    setDocs((d) => [...d, { name, kind: pendingKind, status: "Đang xử lý" }]);
    toast.show(size > MAX_BYTES ? `"${name}" vượt quá 20 MB` : `Đang trích chữ và lập chỉ mục "${name}"`);
    const contentB64 = size > MAX_BYTES ? "" : await fileToBase64(file);
    const { data: d, error } = await apiOrError<Doc[]>(`/documents?course=${encodeURIComponent(courseId)}`, { method: "POST", body: { name, kind: pendingKind, size, contentB64 } });
    if (!d) {
      setDocs((x) => x.filter((y) => !(y.name === name && !y.id)));
      return toast.show(error ?? "Không tải lên được tài liệu.");
    }
    setDocs(d);
    const mine = d.filter((x) => x.name === name).pop();
    toast.show(mine?.status === "Lỗi" ? `Không lập chỉ mục được "${name}"` : `Đã lập chỉ mục "${name}"`);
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
      setDocs((d) => [...d, { name, kind: pendingKind, status: "Lỗi", error: "File vượt quá 20 MB." }]);
      toast.show(`"${name}" vượt quá 20 MB`);
      return;
    }
    setDocs((d) => [...d, { name, kind: pendingKind, status: "Đang xử lý" }]);
    toast.show(`Đang trích chữ và lập chỉ mục "${name}"`);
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
      if (!d) return toast.show("Không xoá được tài liệu.");
      setDocs(d);
    } else setDocs((d) => d.filter((x) => x.name !== toDelete.name));
    toast.show(`Đã xoá "${toDelete.name}" và các đoạn đã lập chỉ mục`);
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
      if (error || !data) return toast.show(error ?? "Không xoá được mục tiêu");
      setGoals(data);
      if (data.length === 0) void loadSuggestion();
    } else {
      setGoals((list) => list.filter((x) => x.id !== g.id));
    }
    toast.show("Đã xoá mục tiêu");
  }

  async function saveGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!goalForm.output.trim()) return setGoalError("Hãy nhập đầu ra mong muốn.");
    if (!goalForm.deadline) return setGoalError("Mục tiêu cần có hạn chót.");
    const editing = editingGoal;
    if (live) {
      const { data, error } = editing
        ? await apiOrError<Goal[]>(`/goals/${editing.id}`, { method: "PUT", body: goalForm })
        : await apiOrError<Goal[]>(`/goals?course=${encodeURIComponent(courseId)}`, { method: "POST", body: goalForm });
      if (error || !data) return setGoalError(error ?? "Không lưu được mục tiêu.");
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
    toast.show(editing ? "Đã cập nhật mục tiêu" : "Đã tạo mục tiêu mới");
  }

  const indexed = docs.filter((d) => d.status === "Đã lập chỉ mục").length;

  const ready = goals.length > 0 && indexed > 0;

  if (failed)
    return (
      <>
        <PageHeader title={TITLE} description={SUBTITLE} />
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
    <section aria-label="Môn học" className="mb-5 rounded-lg border border-line bg-white p-4 shadow-lift sm:px-6 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <header className="min-w-0 flex-1 basis-72">
          <h1 className="page-title">{TITLE}</h1>
          <p className="mt-0.5 text-sm text-ink-500">
            {hasList && `${courses.length} môn · `}PersoAI chỉ trả lời từ tài liệu đã lập chỉ mục.
          </p>
        </header>
        {hasList && (
          <div className="flex items-center gap-1.5">
            {selecting ? (
              <>
                <button type="button" className="btn-ghost px-3 py-2" onClick={() => setPicked(allPicked ? [] : courses.map((c) => c.id))}>
                  {allPicked ? <SquareX className="h-4 w-4" aria-hidden /> : <CheckSquare className="h-4 w-4" aria-hidden />}
                  {allPicked ? "Bỏ chọn" : "Chọn tất cả"}
                </button>
                <button type="button" className="btn-danger px-3 py-2" disabled={picked.length === 0} onClick={() => setConfirmCourses(true)} aria-label={`Xoá ${picked.length} môn đã chọn`}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  Xoá{picked.length > 0 && ` ${picked.length}`}
                </button>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg text-ink-500 hover:bg-slate-50" onClick={stopSelecting} aria-label="Thoát chế độ xoá" title="Thoát chế độ xoá">
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </>
            ) : (
              <>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:border-indigo-600" onClick={() => setCourseOpen(true)} aria-label="Thêm môn học" title="Thêm môn học">
                  <Plus className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className="focus-ring grid h-10 w-10 place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:border-rose-600" onClick={() => setSelecting(true)} aria-label="Xoá môn học" title="Xoá môn học">
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {hasList && (
        <div className="scrollbar-thin mt-3 flex gap-2 overflow-x-auto p-0.5" role="group" aria-label="Chọn môn học">
          {courses.map((c) => {
            const on = selecting ? picked.includes(c.id) : c.id === courseId;
            const missing = c.goals === 0 ? "thiếu mục tiêu" : c.documents === 0 ? "thiếu tài liệu" : null;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                title={c.label}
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
                {c.name}
                <span className={`ml-2 text-xs font-normal ${missing ? "text-amber-700" : "text-ink-500"}`}>{missing ?? `${c.documents} tài liệu`}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
    {showNext && (
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-indigo-600 bg-indigo-50 px-4 py-3 text-sm" role="status">
        <span className="min-w-[220px] flex-1 text-ink-900">
          {ready
            ? "Đã có mục tiêu và tài liệu đã lập chỉ mục. Bước tiếp theo: chọn hướng học và xác nhận lộ trình."
            : `Bước 2/4: thêm ${goals.length === 0 ? "một mục tiêu (kết quả mong muốn và hạn chót)" : ""}${goals.length === 0 && indexed === 0 ? " và " : ""}${indexed === 0 ? "ít nhất một tài liệu môn học" : ""}.`}
        </span>
        {ready && (
          <Link href="/lo-trinh" className="btn-primary px-3 py-1.5">
            Chọn hướng học
          </Link>
        )}
      </div>
    )}
    {live && courses.length === 0 && (
      <div className="card p-8 text-center">
        <BookOpen className="mx-auto h-10 w-10 text-indigo-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-ink-900">Chưa có môn học nào</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">Thêm môn bạn muốn học, rồi đặt mục tiêu và tải tài liệu cho môn đó.</p>
        <button type="button" className="btn-primary mt-4 px-4 py-2" onClick={() => setCourseOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden />
          Thêm môn học đầu tiên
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
            <p className="label-eyebrow">Môn học</p>
            <h2 className="mt-1 text-xl font-semibold text-ink-900">{courseLabel}</h2>
            {current && !current.builtIn && (
              <p className="mt-2 text-sm text-ink-500">Môn bạn tự thêm. Hỏi đáp chỉ trả lời từ tài liệu bạn tải lên cho môn này.</p>
            )}
            <div className="mt-4 flex flex-wrap gap-1.5">
              <span className="pill bg-indigo-50 text-indigo-700">{docs.length} tài liệu</span>
              <span className="pill bg-emerald-50 text-emerald-700">{indexed} đã lập chỉ mục</span>
            </div>

            <div className="mt-6 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink-900">Mục tiêu</h3>
              {/* One goal per course: the roadmap and the weekly plan follow a single goal. */}
              <button
                type="button"
                className="btn-secondary px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => setGoalOpen(true)}
                disabled={live && goals.length > 0}
                title={live && goals.length > 0 ? "Mỗi môn có một mục tiêu. Thêm môn khác để đặt mục tiêu mới." : undefined}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Thêm mục tiêu
              </button>
            </div>
            {live && goals.length > 0 && <p className="mt-2 text-xs text-ink-500">Mỗi môn có một mục tiêu. Muốn học thêm, hãy thêm môn khác.</p>}
            {goals.length === 0 && suggestion && (
              <div className="mt-3 rounded-2xl border border-line bg-slate-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Mục tiêu bạn ghi trong khảo sát</p>
                <p className="mt-1.5 flex items-start gap-2 text-sm font-semibold text-ink-900">
                  <Target className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" aria-hidden />
                  {suggestion.output}
                </p>
                {suggestion.deadline ? (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-500">
                    <CalendarClock className="h-3.5 w-3.5 text-cyan-500" aria-hidden />
                    Hạn chót lấy từ khảo sát: {suggestion.deadline.split("-").reverse().join("/")}. Bạn vẫn sửa được trước khi lưu.
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-ink-500">Bạn chọn hạn chót khi lưu: khảo sát chưa ghi ngày, hoặc ngày đó đã qua hay cách hơn 20 tuần. Nội dung vẫn sửa được.</p>
                )}
                <button type="button" className="btn-primary mt-2.5 px-3 py-1.5 text-xs" onClick={useSurveyGoal}>
                  Dùng mục tiêu này
                </button>
              </div>
            )}
            {goals.length === 0 && !suggestion && <p className="mt-3 text-sm text-ink-500">Chưa có mục tiêu. Bấm “Thêm mục tiêu” để nhập kết quả mong muốn và hạn chót.</p>}
            <ul className="mt-3 space-y-2">
              {goals.map((g) => (
                <li key={g.id} className="rounded-2xl bg-slate-50 p-3">
                  <div className="flex items-start gap-2">
                    <p className="flex min-w-0 flex-1 items-start gap-2 text-sm font-semibold text-ink-900">
                      <Target className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" aria-hidden />
                      {g.output}
                    </p>
                    <button type="button" className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-ink-500 hover:bg-white hover:text-indigo-600" onClick={() => openEditGoal(g)} aria-label={`Sửa mục tiêu ${g.output}`}>
                      <Pencil className="h-4 w-4" aria-hidden />
                    </button>
                    <button type="button" className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded text-ink-500 hover:bg-white hover:text-rose-600" onClick={() => setGoalToDelete(g)} aria-label={`Xoá mục tiêu ${g.output}`}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 pl-6 text-xs text-ink-500">
                    <CalendarClock className="h-3.5 w-3.5 text-cyan-500" aria-hidden />
                    Hạn {g.deadline}
                    <span className={`pill ${priorityStyle[g.priority]}`}>Ưu tiên {g.priority.toLowerCase()}</span>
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
                Tài liệu
              </h2>
              <span className="text-xs font-medium text-ink-400">{docs.length} file</span>
            </div>

            <table className="hidden w-full text-left text-sm sm:table">
              <thead>
                <tr className="text-xs font-semibold uppercase tracking-wide text-ink-400">
                  <th scope="col" className="px-5 py-3 font-semibold">Tên file</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Loại</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Số trang</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Trạng thái</th>
                  <th scope="col" className="px-5 py-3"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {docs.length === 0 && (
                  <tr className="border-t border-slate-100">
                    <td colSpan={5} className="px-5 py-6 text-center text-ink-500">
                      Chưa có tài liệu. Tải slide hoặc giáo trình ở ô bên dưới.
                    </td>
                  </tr>
                )}
                {docs.map((d) => (
                  <tr key={d.id ?? d.name} className="border-t border-slate-100 align-top transition-colors hover:bg-indigo-50/40">
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-3">
                        <FileIcon name={d.name} />
                        <span className="min-w-0">
                          <span className="block break-all font-semibold text-ink-900">{d.name}</span>
                          {d.error && <span className="mt-0.5 block text-xs font-medium text-rose-600">{d.error}</span>}
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`pill ${kindStyle[d.kind]}`}>{d.kind}</span>
                    </td>
                    <td className="px-3 py-3 text-ink-500">{d.pages ?? "—"}</td>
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
              {docs.length === 0 && <li className="px-4 py-6 text-center text-sm text-ink-500">Chưa có tài liệu. Tải slide hoặc giáo trình ở ô bên dưới.</li>}
              {docs.map((d) => (
                <li key={d.id ?? d.name} className="flex gap-3 px-4 py-3">
                  <FileIcon name={d.name} />
                  <div className="min-w-0 flex-1">
                    <p className="break-all text-sm font-semibold text-ink-900">{d.name}</p>
                    {d.error && <p className="mt-0.5 text-xs font-medium text-rose-600">{d.error}</p>}
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className={`pill ${kindStyle[d.kind]}`}>{d.kind}</span>
                      {d.pages && <span className="pill bg-slate-100 text-ink-500">{d.pages}</span>}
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
              Tải tài liệu lên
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
                Kéo-thả file vào đây hoặc <span className="text-gradient">chọn file</span>
              </span>
              <span className="text-sm text-ink-500">{uploadHint}</span>
              <span className="text-xs text-ink-400">PDF quét (ảnh) chưa được hỗ trợ vì không có lớp chữ.</span>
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
        title="Tài liệu này thuộc loại nào?"
        description={pendingFile?.name}
        icon={<UploadCloud className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setPendingFile(null)}>
              Huỷ
            </button>
            <button type="button" className="btn-primary" onClick={startUpload}>
              Tải lên và lập chỉ mục
            </button>
          </>
        }
      >
        <fieldset className="space-y-2">
          <legend className="sr-only">Loại tài liệu</legend>
          {docKinds.map((k) => (
            <label
              key={k}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition focus-within:ring-2 focus-within:ring-indigo-500 ${
                pendingKind === k ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200 bg-white hover:border-indigo-200"
              }`}
            >
              <input type="radio" name="kind" checked={pendingKind === k} onChange={() => setPendingKind(k)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-ink-900">{k}</span>
                <span className="text-xs text-ink-500">{kindHelp[k]}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Modal>

      <Modal
        open={toDelete !== null}
        onClose={() => setToDelete(null)}
        title="Xoá tài liệu này?"
        description={toDelete?.name}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setToDelete(null)} data-autofocus>
              Huỷ
            </button>
            <button type="button" className="btn-danger" onClick={confirmDelete}>
              Xoá tài liệu
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          File và toàn bộ đoạn đã lập chỉ mục sẽ bị xoá. Sau khi xoá, hỏi đáp sẽ không trích dẫn từ tài liệu này nữa.
        </p>
      </Modal>

      <Modal
        open={goalOpen}
        onClose={closeGoal}
        title={editingGoal ? "Sửa mục tiêu" : "Thêm mục tiêu"}
        description={`Môn ${courseLabel}`}
        icon={<Target className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={closeGoal}>
              Huỷ
            </button>
            <button type="submit" form="goal-form" className="btn-primary">
              Lưu mục tiêu
            </button>
          </>
        }
      >
        <form id="goal-form" onSubmit={saveGoal} className="space-y-4" noValidate>
          {goalError && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {goalError}
            </p>
          )}
          <div>
            <label htmlFor="goal-output" className="text-sm font-semibold text-ink-700">
              Đầu ra mong muốn
            </label>
            <input
              id="goal-output"
              value={goalForm.output}
              onChange={(e) => setGoalForm({ ...goalForm, output: e.target.value })}
              placeholder={current?.builtIn === false ? "Ví dụ: Đạt trên 8 điểm thi cuối kỳ" : "Ví dụ: Thi cuối kỳ CSDL đạt trên 8"}
              className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm placeholder:text-ink-400"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="goal-deadline" className="text-sm font-semibold text-ink-700">
                Hạn chót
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
                Mức ưu tiên
              </label>
              <select
                id="goal-priority"
                value={goalForm.priority}
                onChange={(e) => setGoalForm({ ...goalForm, priority: e.target.value as Priority })}
                className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
              >
                <option>Cao</option>
                <option>Trung bình</option>
                <option>Thấp</option>
              </select>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={goalToDelete !== null}
        onClose={() => setGoalToDelete(null)}
        title="Xoá mục tiêu này?"
        description={goalToDelete?.output}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setGoalToDelete(null)} data-autofocus>
              Huỷ
            </button>
            <button type="button" className="btn-danger" onClick={confirmDeleteGoal}>
              Xoá mục tiêu
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          {goalToDelete && (goalToDelete.plans ?? 0) > 0
            ? `Mục tiêu này đang có ${goalToDelete.plans} kế hoạch hoặc lộ trình. Xoá mục tiêu sẽ xoá cả chúng, cùng nhiệm vụ và nhật ký học đi kèm. Không hoàn tác được.`
            : "Mục tiêu chưa có kế hoạch hay lộ trình nào gắn kèm. Bạn có thể đặt lại mục tiêu bất cứ lúc nào."}
        </p>
      </Modal>

      <Modal
        open={confirmCourses}
        onClose={() => !deletingCourses && setConfirmCourses(false)}
        title={picked.length === 1 ? "Xoá môn học này?" : `Xoá ${picked.length} môn học?`}
        description={courses.filter((c) => picked.includes(c.id)).map((c) => c.label).join("; ")}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setConfirmCourses(false)} disabled={deletingCourses} data-autofocus>
              Huỷ
            </button>
            <button type="button" className="btn-danger" onClick={deleteCourses} disabled={deletingCourses}>
              {deletingCourses ? "Đang xoá…" : "Xoá môn học"}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-700">
          Xoá môn sẽ xoá cả mục tiêu, lộ trình, kế hoạch, nhật ký học, báo cáo tuần, tài liệu bạn đã tải, câu hỏi luyện tập và hội thoại của môn đó. Không hoàn tác được.
          {courses.some((c) => picked.includes(c.id) && c.builtIn) && " Tài liệu có sẵn dùng chung của môn không bị xoá; môn chỉ biến mất khỏi danh sách của bạn."}
        </p>
      </Modal>

      <Modal
        open={courseOpen}
        onClose={() => setCourseOpen(false)}
        title="Thêm môn học"
        description="Bất kỳ môn nào của ngành bạn đang học."
        icon={<BookOpen className="h-5 w-5" />}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setCourseOpen(false)}>
              Huỷ
            </button>
            <button type="submit" form="course-form" className="btn-primary">
              Thêm môn
            </button>
          </>
        }
      >
        <form id="course-form" onSubmit={saveCourse} className="space-y-4" noValidate>
          {courseError && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 ring-1 ring-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {courseError}
            </p>
          )}
          <div>
            <label htmlFor="course-name" className="text-sm font-semibold text-ink-700">
              Tên môn học
            </label>
            <input
              id="course-name"
              value={courseForm.name}
              maxLength={80}
              onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
              placeholder="Ví dụ: Marketing căn bản"
              className="focus-ring mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm placeholder:text-ink-400"
            />
          </div>
        </form>
      </Modal>
    </div>
    </>
  );
}
