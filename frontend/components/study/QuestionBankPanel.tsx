"use client";

import { Camera, ChevronDown, CircleHelp, Download, FileText, FolderOpen, List, MapPin, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";
import { apiOrError } from "@/lib/api";
import { ChapterPicker, chapterBody, type ChapterChoice } from "@/components/study/ChapterPicker";
import { BankList } from "@/components/study/BankList";
import { ScanReview, type ScannedQuestion } from "@/components/study/ScanReview";
import { translate, useLang } from "@/lib/i18n";

type ScanResult = { questions: ScannedQuestion[]; errors: { message: string }[]; warnings: string[]; scansLeft: number };
type UploadResult = { added: number; rejected: number; errors: { row: number; message: string }[]; total: number };

const TEMPLATE = [
  "Câu hỏi,A,B,C,D,Đáp án,Giải thích,Gợi ý,Chủ đề",
  '"Khoá chính của một bảng dùng để làm gì?","Định danh duy nhất mỗi dòng","Sắp xếp các dòng","Nối hai CSDL","Mã hoá dữ liệu",A,"Khoá chính không trùng và không NULL.","Nghĩ đến việc phân biệt hai dòng",',
].join("\r\n");
const TEMPLATE_EN = [
  "question,A,B,C,D,answer,explanation,hint,topic",
  '"What is a primary key of a table for?","Identifying each row uniquely","Sorting the rows","Joining two databases","Encrypting data",A,"A primary key is unique and not NULL.","Think about telling two rows apart",',
].join("\r\n");

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SCAN_IMAGES = 6;
const SCAN_SIDE = 2000;

/** Photo → JPEG of at most 2000 px (small enough to upload, big enough to read). Re-encoding also drops the EXIF block (GPS, camera). */
async function shrink(file: File): Promise<string> {
  const tr = translate;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => no(new Error(tr(`Không đọc được ảnh ${file.name}.`, `Could not read image ${file.name}.`)));
      el.src = url;
    });
    const scale = Math.min(1, SCAN_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(tr("Trình duyệt không xử lý được ảnh.", "The browser cannot process images."));
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.88);
    return data.slice(data.indexOf(",") + 1);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Upload a CSV/JSON question bank: these questions are used first in end-of-session quizzes, AI only fills what is missing. */
export function QuestionBankPanel({ course, courseName, provided, onChanged, chapters, placement, hasDocs, open, onOpenChange }: { course: string; courseName: string; provided: number; onChanged: () => void; chapters: { name: string | null; n: number }[]; placement: { total: number; placed: number; pending: number; running: boolean }; hasDocs: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { tr } = useLang();
  const input = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [tab, setTab] = useState<"csv" | "json" | "text" | "image">("csv");
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<{ name: string; added: number; rejected: number }[]>([]);

  const [listOpen, setListOpen] = useState(false);
  const [chapter, setChapter] = useState<ChapterChoice>({ mode: "none", name: "" });
  const [scan, setScan] = useState<(ScanResult & { label: string }) | null>(null);
  const [scannable, setScannable] = useState<File | null>(null); // a PDF the server found no text in
  const [placing, setPlacing] = useState(false);
  const [placedRuns, setPlacedRuns] = useState(0); // +1 whenever a placement run ends: the list of questions is read again
  const refresh = useRef(onChanged);
  refresh.current = onChanged;
  // New questions are placed in the documents in the background: look again every few seconds until that run ends.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !placement.running) setPlacedRuns((n) => n + 1);
    wasRunning.current = placement.running;
    if (!placement.running) return;
    const t = window.setInterval(() => refresh.current(), 3000);
    return () => window.clearInterval(t);
  }, [placement.running]);

  /** Finds where each question is taught in the course documents (again for all of them, so new documents count too). */
  async function place() {
    setPlacing(true);
    setError(null);
    const r = await apiOrError<{ total: number; placed: number }>("/study/bank/place", { method: "POST", body: { course, again: true } });
    setPlacing(false);
    if (!r.data) return setError(r.error ?? tr("Chưa xếp được câu hỏi vào tài liệu.", "Could not place the questions in the materials."));
    setPlacedRuns((n) => n + 1);
    onChanged();
  }

  /** Sends photos (or a scanned PDF) to the AI reader; nothing is saved until the student confirms the result. */
  async function scanFiles(files: File[]) {
    setResult(null);
    setError(null);
    setScannable(null);
    setBusy(true);
    try {
      const sent = await Promise.all(
        files.map(async (f) => (IMAGE_TYPES.includes(f.type) ? { filename: f.name, contentB64: await shrink(f) } : { filename: f.name, contentB64: toBase64(await f.arrayBuffer()) })),
      );
      const r = await apiOrError<ScanResult>("/study/bank/scan", { method: "POST", body: { course, files: sent } });
      if (!r.data) return setError(r.error ?? tr("Chưa quét được file.", "Could not scan the file."));
      if (r.data.questions.length === 0) return setError(r.data.errors[0]?.message ?? tr("AI không tìm thấy câu hỏi trắc nghiệm nào. Hãy chụp rõ hơn, và đảm bảo mỗi câu có 4–5 lựa chọn cùng đáp án.", "AI found no multiple-choice question. Take a clearer photo and make sure each question has 4–5 options and an answer."));
      if (r.data.questions.some((q) => /^\d+\.\d/.test(q.label ?? ""))) setChapter((c) => (c.mode === "none" ? { ...c, mode: "number" } : c)); // numbers like 2.5 → suggest chapters from them
      setScan({ ...r.data, label: files.length === 1 ? files[0].name : tr(`${files.length} ảnh`, `${files.length} images`) });
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("Chưa quét được file.", "Could not scan the file."));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function saveScan(questions: ScannedQuestion[]) {
    if (!scan) return;
    setBusy(true);
    const body = { course, ...chapterBody(chapter), questions: questions.map((q) => ({ stem: q.stem, options: q.options, key: q.key, hint: q.hint, whyCorrect: q.whyCorrect, topic: q.topic, label: q.label })) };
    const r = await apiOrError<UploadResult>("/study/bank/save", { method: "POST", body });
    setBusy(false);
    if (!r.data) return setError(r.error ?? tr("Chưa lưu được.", "Could not save."));
    setResult(r.data);
    setUploads((u) => [...u, { name: scan.label, added: r.data!.added, rejected: r.data!.rejected }]);
    setScan(null);
    onChanged();
  }

  async function pickMany(list: FileList | null | undefined) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
    if (images.length === 0) return files.length === 1 ? pick(files[0]) : uploadAll(files);
    setResult(null);
    setError(null);
    if (images.length !== files.length) return setError(tr("Hãy chọn riêng các ảnh, hoặc riêng các file CSV, JSON, PDF, DOCX, TXT; không chọn lẫn.", "Choose either images or CSV, JSON, PDF, DOCX and TXT files, not a mix."));
    if (files.length > MAX_SCAN_IMAGES) return setError(tr(`Mỗi lần quét tối đa ${MAX_SCAN_IMAGES} ảnh.`, `At most ${MAX_SCAN_IMAGES} images per scan.`));
    if (files.some((f) => f.size > 25_000_000)) return setError(tr("Có ảnh lớn hơn 25 MB.", "An image is larger than 25 MB."));
    await scanFiles(files);
  }

  async function send(file: File): Promise<{ data: UploadResult | null; error: string | null }> {
    const binary = /\.(pdf|docx)$/i.test(file.name);
    if (file.size > (binary ? 10_000_000 : 1_000_000)) return { data: null, error: binary ? tr("File lớn hơn 10 MB.", "The file is larger than 10 MB.") : tr("File lớn hơn 1 MB.", "The file is larger than 1 MB.") };
    try {
      // PDF/DOCX go as base64 (the server reads the text); CSV, JSON and TXT go as text.
      const body = { ...chapterBody(chapter), ...(binary ? { course, filename: file.name, contentB64: toBase64(await file.arrayBuffer()) } : { course, filename: file.name, content: await file.text() }) };
      const r = await apiOrError<UploadResult>("/study/bank", { method: "POST", body });
      return { data: r.data ?? null, error: r.error ?? null };
    } catch {
      return { data: null, error: tr("Không đọc được file.", "Could not read the file.") };
    }
  }

  /** Several files, one after another; each message says which file it is about. */
  async function uploadAll(files: File[]) {
    setResult(null);
    setError(null);
    setScannable(null);
    setBusy(true);
    const sum: UploadResult = { added: 0, rejected: 0, errors: [], total: 0 };
    const failed: string[] = [];
    for (const file of files) {
      const { data, error: why } = await send(file);
      if (!data) {
        failed.push(`${file.name}: ${why ?? tr("Chưa tải được file.", "Could not upload the file.")}`);
        continue;
      }
      sum.added += data.added;
      sum.rejected += data.rejected;
      sum.total = data.total;
      sum.errors.push(...data.errors.map((e) => ({ row: 0, message: `${file.name}: ${e.row > 0 ? tr(`Dòng ${e.row}: `, `Row ${e.row}: `) : ""}${e.message}` })));
      setUploads((u) => [...u, { name: file.name, added: data.added, rejected: data.rejected }]);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    if (failed.length) setError(failed.join("\n"));
    if (failed.length === files.length) return;
    setResult(sum);
    onChanged();
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setResult(null);
    setError(null);
    setScannable(null);
    setBusy(true);
    const r = await send(file);
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!r.data) {
      if (/\.pdf$/i.test(file.name) && /quét ảnh|lớp chữ/i.test(r.error ?? "")) setScannable(file); // offer the AI reader for a scanned PDF
      return setError(r.error ?? tr("Chưa tải được file.", "Could not upload the file."));
    }
    setResult(r.data);
    setUploads((u) => [...u, { name: file.name, added: r.data!.added, rejected: r.data!.rejected }]);
    onChanged();
  }

  async function clear() {
    if (!window.confirm(tr(`Xoá ${provided} câu bạn đã tải lên cho môn ${courseName}? Kết quả làm các câu này cũng bị xoá.`, `Delete the ${provided} questions you uploaded for ${courseName}? Your results for them are deleted too.`))) return;
    setBusy(true);
    const r = await apiOrError<{ deleted: number }>(`/study/bank?course=${encodeURIComponent(course)}`, { method: "DELETE" });
    setBusy(false);
    if (r.error) return setError(r.error);
    setResult(null);
    setUploads([]);
    onChanged();
  }

  function template() {
    const url = URL.createObjectURL(new Blob(["\uFEFF" + tr(TEMPLATE, TEMPLATE_EN)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = tr("mau-bo-cau-hoi.csv", "question-bank-template.csv");
    a.click();
    URL.revokeObjectURL(url);
  }

  const helpText: Record<typeof tab, JSX.Element> = {
    csv: (
      <>
        <p>
          {tr("Cột bắt buộc:", "Required columns:")} <code>{tr("Câu hỏi, A, B, C, D, Đáp án", "question, A, B, C, D, answer")}</code> (A–D).
        </p>
        <p>
          {tr("Tuỳ chọn:", "Optional:")} <code>E</code> {tr("(câu 5 lựa chọn, đáp án A–E),", "(5-option questions, answer A–E),")} <code>{tr("Giải thích, Gợi ý, Chủ đề", "explanation, hint, topic")}</code>.
        </p>
        <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline" onClick={template}>
          <Download className="h-4 w-4" aria-hidden /> {tr("Tải file mẫu CSV", "Download CSV template")}
        </button>
      </>
    ),
    json: (
      <>
        <p>
          {tr("Một mảng, mỗi câu là một đối tượng:", "An array, one object per question:")} <code>question</code>, <code>options</code> {tr("(4 hoặc 5 lựa chọn),", "(4 or 5 options),")} <code>answer</code> (A–D {tr("hoặc", "or")} A–E).
        </p>
        <p>
          {tr("Tuỳ chọn:", "Optional:")} <code>explanation</code>, <code>hint</code>, <code>topic</code>.
        </p>
      </>
    ),
    text: (
      <>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-ink-700">{tr("Câu 1. Khoá chính dùng để làm gì?\nA. Định danh duy nhất mỗi dòng\nB. Sắp xếp các dòng\nC. Nối hai CSDL\nD. Mã hoá dữ liệu\nĐáp án: A\nGiải thích: Khoá chính không trùng và không NULL.", "Question 1. What is a primary key for?\nA. Identifying each row uniquely\nB. Sorting the rows\nC. Joining two databases\nD. Encrypting data\nAnswer: A\nExplanation: A primary key is unique and not NULL.")}</pre>
        <p className="mt-2">{tr("Có thể gom đáp án ở cuối file (“Đáp án: 1-A 2-C 3-B …”). Câu không có đáp án bị bỏ qua, AI không tự đoán. PDF quét ảnh không đọc được.", "Answers may be listed at the end of the file (“Answer: 1-A 2-C 3-B …”). Questions without an answer are skipped; AI does not guess. Scanned PDFs cannot be read.")}</p>
      </>
    ),
    image: (
      <>
        <p>{tr(`Chụp hoặc chọn tối đa ${MAX_SCAN_IMAGES} ảnh JPG, PNG, WebP (một đề trải dài nhiều ảnh cũng được). PDF quét ảnh cũng đọc được.`, `Take or choose up to ${MAX_SCAN_IMAGES} JPG, PNG or WebP images (one test may span several). Scanned PDFs work too.`)}</p>
        <p>{tr("Mỗi câu cần số thứ tự (“Câu 3.”, “2.5.”), 4 hoặc 5 lựa chọn (A–D hay A–E, viết a–e cũng được) và đáp án: ghi thành chữ, bảng đáp án cuối đề, hoặc khoanh/tích đúng một lựa chọn. Câu không có đáp án sẽ bị bỏ, AI không tự giải.", "Each question needs a number (“Question 3.”, “2.5.”), 4 or 5 options (A–D or A–E, lowercase too) and an answer: written, in a key table at the end, or exactly one option circled/ticked. Questions without an answer are dropped; AI does not solve them.")}</p>
        <p className="mt-1">{tr("AI đọc xong, bạn xem và sửa lại các câu rồi mới bấm Lưu. Ảnh được gửi tới Claude (Anthropic) để đọc chữ và không được lưu lại. Tối đa 10 lần quét mỗi 24 giờ.", "You review and fix the questions before pressing Save. Images are sent to Claude (Anthropic) to read the text and are not stored. At most 10 scans per 24 hours.")}</p>
      </>
    ),
  };
  const tabs: { id: typeof tab; label: string }[] = [
    { id: "csv", label: "CSV" },
    { id: "json", label: "JSON" },
    { id: "text", label: "PDF, DOCX, TXT" },
    { id: "image", label: tr("Ảnh", "Images") },
  ];

  const placedNote = provided > 0 && hasDocs ? (placement.running || placing ? tr(" · đang xếp vào tài liệu…", " · placing in materials…") : tr(` · ${placement.placed}/${placement.total} câu đã xếp vào tài liệu`, ` · ${placement.placed}/${placement.total} placed in materials`)) : "";
  const summary = provided > 0 ? `${provided} ${tr("câu", "questions")}${chapters.filter((c) => c.name).length ? ` · ${chapters.filter((c) => c.name).length} ${tr("chương", "chapters")}` : ""} · ${tr("môn ", "")}${courseName}${placedNote}` : tr("Tải CSV, JSON, PDF, DOCX, TXT hoặc quét ảnh. Câu của bạn được dùng trước, AI chỉ soạn phần thiếu.", "Upload CSV, JSON, PDF, DOCX, TXT or scan images. Your questions are used first; AI only fills the gap.");

  return (
    <section aria-labelledby="question-bank" className="card p-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FolderOpen className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden />
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="question-bank" className="text-base font-semibold text-ink-900">
            {tr("Bộ câu hỏi của bạn", "Your question bank")}
          </h2>
          <p className="text-sm text-ink-500">{summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <IconButton label={tr("Tải file lên", "Upload a file")} disabled={busy} onClick={() => { onOpenChange(true); input.current?.click(); }}>
            <Upload className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
          <IconButton label={tr("Quét ảnh", "Scan images")} disabled={busy} onClick={() => { onOpenChange(true); photos.current?.click(); }}>
            <Camera className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
          {open && provided > 0 && (
            <IconButton label={listOpen ? tr("Ẩn danh sách câu hỏi", "Hide the list") : tr(`Xem danh sách (${provided} câu)`, `Show the list (${provided})`)} pressed={listOpen} onClick={() => setListOpen((v) => !v)}>
              <List className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && provided > 0 && hasDocs && (
            <IconButton label={placing || placement.running ? tr("Đang xếp câu hỏi vào tài liệu…", "Placing questions in materials…") : tr("Xếp câu hỏi theo tài liệu", "Place questions in materials")} disabled={busy || placing || placement.running} onClick={() => void place()}>
              <MapPin className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && (
            <IconButton label={helpOpen ? tr("Đóng phần định dạng file", "Close file formats") : tr("Xem định dạng file", "File formats")} pressed={helpOpen} onClick={() => setHelpOpen((v) => !v)}>
              <CircleHelp className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && provided > 0 && (
            <IconButton label={tr("Xoá cả bộ câu hỏi", "Delete the whole bank")} danger disabled={busy} onClick={() => void clear()}>
              <Trash2 className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" aria-expanded={open} aria-controls="bank-body" onClick={() => onOpenChange(!open)}>
            {open ? tr("Thu gọn", "Close") : tr("Quản lý", "Manage")}
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </button>
        </div>
      </div>

      <div id="bank-body" hidden={!open}>
      <input ref={input} type="file" accept=".csv,.json,.pdf,.docx,.txt,image/jpeg,image/png,image/webp" multiple className="sr-only" id="bank-file" tabIndex={-1} onChange={(e) => void pickMany(e.target.files)} />
      <input ref={photos} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pickMany(e.target.files)} />

      {helpOpen && (
        <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-ink-700">
          <div role="tablist" className="mb-3 inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`px-3 py-1.5 ${tab === t.id ? "bg-indigo-50 font-semibold text-indigo-600" : "text-ink-700"}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="space-y-1">{helpText[tab]}</div>
          <p className="mt-3 text-xs text-ink-500">{tr("Tối đa 200 câu mỗi lần · CSV/JSON/TXT ≤ 1 MB · PDF/DOCX ≤ 10 MB", "Up to 200 questions at a time · CSV/JSON/TXT ≤ 1 MB · PDF/DOCX ≤ 10 MB")}</p>
        </div>
      )}

      <ChapterPicker value={chapter} onChange={setChapter} disabled={busy} />

      {!scan && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy) void pickMany(e.dataTransfer.files);
          }}
          className={`mt-4 rounded-xl border-2 border-dashed px-4 py-6 text-center ${dragging ? "border-indigo-600 bg-indigo-50" : "border-slate-300 bg-slate-50"}`}
        >
          <Upload className="mx-auto h-6 w-6 text-ink-500" aria-hidden />
          <p className="mt-1 text-sm text-ink-900">{tr("Kéo thả file vào đây", "Drop a file here")}</p>
          <label htmlFor="bank-file" className={`btn-primary mt-3 cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
            {busy ? tr("Đang xử lý…", "Processing…") : tr("Chọn file", "Choose file")}
          </label>
          <p className="mt-3 text-xs text-ink-500">{tr("CSV, JSON, PDF, DOCX, TXT hoặc ảnh JPG, PNG, WebP", "CSV, JSON, PDF, DOCX, TXT, or JPG, PNG, WebP images")} · {courseName}</p>
        </div>
      )}

      {provided > 0 && uploads.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-200 border-t border-slate-200 text-sm">
          {uploads.map((u, i) => (
            <li key={i} className="flex items-center gap-2 py-2">
              <FileText className="h-4 w-4 shrink-0 text-ink-500" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{u.name}</span>
              <span className="text-xs text-ink-500">{u.added} {tr("câu", "questions")}</span>
            </li>
          ))}
        </ul>
      )}

      {provided > 0 && !scan && listOpen && <BankList course={course} version={provided * 1000 + (placedRuns % 1000)} chapters={chapters} onChanged={onChanged} />}

      {scan && <ScanReview initial={scan.questions} errors={scan.errors.map((e) => e.message)} warnings={scan.warnings} busy={busy} onSave={(q) => void saveScan(q)} onCancel={() => setScan(null)} />}

      {busy && !scan && <p className="mt-3 text-sm text-ink-500" role="status">{tr("Đang xử lý… quét ảnh bằng AI có thể mất vài chục giây.", "Processing… scanning images with AI may take tens of seconds.")}</p>}
      {scannable && (
        <button type="button" className="btn-ghost mt-2 px-3 py-1.5 text-sm" disabled={busy} onClick={() => void scanFiles([scannable])}>
          {tr("Quét file này bằng AI", "Scan this file with AI")}
        </button>
      )}
      {error && (
        <p className="mt-3 whitespace-pre-line text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-3 text-sm" role="status">
          <p className={result.added > 0 ? "text-emerald-700" : "text-ink-700"}>
            {tr(`Đã thêm ${result.added} câu${result.rejected > 0 ? `, bỏ qua ${result.rejected} câu` : ""}.`, `Added ${result.added} questions${result.rejected > 0 ? `, skipped ${result.rejected}` : ""}.`)}
          </p>
          {result.errors.length > 0 && (
            <details className="mt-1 text-xs text-rose-700">
              <summary className="cursor-pointer">{tr(`Xem ${result.errors.length} lỗi`, `Show ${result.errors.length} errors`)}</summary>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                {result.errors.map((e, i) => (
                  <li key={i}>{e.row > 0 ? tr(`Dòng ${e.row}: `, `Row ${e.row}: `) : ""}{e.message}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      </div>
    </section>
  );
}

/** Icon-only button: the name is in aria-label and in the tooltip. */
function IconButton({ label, children, onClick, disabled, danger, pressed }: { label: string; children: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; pressed?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`focus-ring grid h-9 w-9 place-items-center rounded-lg border transition disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? "border-rose-200 text-rose-600 hover:border-rose-600 hover:bg-rose-50" : pressed ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-line text-ink-700 hover:border-indigo-600 hover:text-indigo-600"
      }`}
    >
      {children}
    </button>
  );
}
