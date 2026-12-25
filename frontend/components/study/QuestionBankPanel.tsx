"use client";

import { Camera, ChevronDown, CircleHelp, Download, FileText, FolderOpen, List, MapPin, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";
import { apiOrError } from "@/lib/api";
import { ChapterPicker, chapterBody, type ChapterChoice } from "@/components/study/ChapterPicker";
import { BankList } from "@/components/study/BankList";
import { ScanReview, type ScannedQuestion } from "@/components/study/ScanReview";

type ScanResult = { questions: ScannedQuestion[]; errors: { message: string }[]; warnings: string[]; scansLeft: number };
type UploadResult = { added: number; rejected: number; errors: { row: number; message: string }[]; total: number };

const TEMPLATE = [
  "Câu hỏi,A,B,C,D,Đáp án,Giải thích,Gợi ý,Chủ đề",
  '"Khoá chính của một bảng dùng để làm gì?","Định danh duy nhất mỗi dòng","Sắp xếp các dòng","Nối hai CSDL","Mã hoá dữ liệu",A,"Khoá chính không trùng và không NULL.","Nghĩ đến việc phân biệt hai dòng",',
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
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const el = new Image();
      el.onload = () => ok(el);
      el.onerror = () => no(new Error(`Không đọc được ảnh ${file.name}.`));
      el.src = url;
    });
    const scale = Math.min(1, SCAN_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Trình duyệt không xử lý được ảnh.");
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
    if (!r.data) return setError(r.error ?? "Chưa xếp được câu hỏi vào tài liệu.");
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
      if (!r.data) return setError(r.error ?? "Chưa quét được file.");
      if (r.data.questions.length === 0) return setError(r.data.errors[0]?.message ?? "AI không tìm thấy câu hỏi trắc nghiệm nào. Hãy chụp rõ hơn, và đảm bảo mỗi câu có 4–5 lựa chọn cùng đáp án.");
      if (r.data.questions.some((q) => /^\d+\.\d/.test(q.label ?? ""))) setChapter((c) => (c.mode === "none" ? { ...c, mode: "number" } : c)); // numbers like 2.5 → suggest chapters from them
      setScan({ ...r.data, label: files.length === 1 ? files[0].name : `${files.length} ảnh` });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Chưa quét được file.");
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
    if (!r.data) return setError(r.error ?? "Chưa lưu được.");
    setResult(r.data);
    setUploads((u) => [...u, { name: scan.label, added: r.data!.added, rejected: r.data!.rejected }]);
    setScan(null);
    onChanged();
  }

  async function pickMany(list: FileList | null | undefined) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
    if (images.length === 0) return pick(files[0]);
    setResult(null);
    setError(null);
    if (images.length !== files.length) return setError("Hãy chọn các ảnh với nhau, hoặc một file CSV, JSON, PDF, DOCX, TXT; không chọn lẫn.");
    if (files.length > MAX_SCAN_IMAGES) return setError(`Mỗi lần quét tối đa ${MAX_SCAN_IMAGES} ảnh.`);
    if (files.some((f) => f.size > 25_000_000)) return setError("Có ảnh lớn hơn 25 MB.");
    await scanFiles(files);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setResult(null);
    setError(null);
    setScannable(null);
    const binary = /\.(pdf|docx)$/i.test(file.name);
    if (file.size > (binary ? 10_000_000 : 1_000_000)) return setError(binary ? "File lớn hơn 10 MB." : "File lớn hơn 1 MB.");
    setBusy(true);
    // PDF/DOCX go as base64 (the server reads the text); CSV, JSON and TXT go as text.
    const body = { ...chapterBody(chapter), ...(binary ? { course, filename: file.name, contentB64: toBase64(await file.arrayBuffer()) } : { course, filename: file.name, content: await file.text() }) };
    const r = await apiOrError<UploadResult>("/study/bank", { method: "POST", body });
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!r.data) {
      if (/\.pdf$/i.test(file.name) && /quét ảnh|lớp chữ/i.test(r.error ?? "")) setScannable(file); // offer the AI reader for a scanned PDF
      return setError(r.error ?? "Chưa tải được file.");
    }
    setResult(r.data);
    setUploads((u) => [...u, { name: file.name, added: r.data!.added, rejected: r.data!.rejected }]);
    onChanged();
  }

  async function clear() {
    if (!window.confirm(`Xoá ${provided} câu bạn đã tải lên cho môn ${courseName}? Kết quả làm các câu này cũng bị xoá.`)) return;
    setBusy(true);
    const r = await apiOrError<{ deleted: number }>(`/study/bank?course=${encodeURIComponent(course)}`, { method: "DELETE" });
    setBusy(false);
    if (r.error) return setError(r.error);
    setResult(null);
    setUploads([]);
    onChanged();
  }

  function template() {
    const url = URL.createObjectURL(new Blob(["\uFEFF" + TEMPLATE], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "mau-bo-cau-hoi.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const helpText: Record<typeof tab, JSX.Element> = {
    csv: (
      <>
        <p>
          Cột bắt buộc: <code>Câu hỏi, A, B, C, D, Đáp án</code> (A–D).
        </p>
        <p>
          Tuỳ chọn: <code>E</code> (câu 5 lựa chọn, đáp án A–E), <code>Giải thích, Gợi ý, Chủ đề</code>.
        </p>
        <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline" onClick={template}>
          <Download className="h-4 w-4" aria-hidden /> Tải file mẫu CSV
        </button>
      </>
    ),
    json: (
      <>
        <p>
          Một mảng, mỗi câu là một đối tượng: <code>question</code>, <code>options</code> (4 hoặc 5 lựa chọn), <code>answer</code> (A–D hoặc A–E).
        </p>
        <p>
          Tuỳ chọn: <code>explanation</code>, <code>hint</code>, <code>topic</code>.
        </p>
      </>
    ),
    text: (
      <>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-ink-700">{"Câu 1. Khoá chính dùng để làm gì?\nA. Định danh duy nhất mỗi dòng\nB. Sắp xếp các dòng\nC. Nối hai CSDL\nD. Mã hoá dữ liệu\nĐáp án: A\nGiải thích: Khoá chính không trùng và không NULL."}</pre>
        <p className="mt-2">Có thể gom đáp án ở cuối file (“Đáp án: 1-A 2-C 3-B …”). Câu không có đáp án bị bỏ qua, AI không tự đoán. PDF quét ảnh không đọc được.</p>
      </>
    ),
    image: (
      <>
        <p>Chụp hoặc chọn tối đa {MAX_SCAN_IMAGES} ảnh JPG, PNG, WebP (một đề trải dài nhiều ảnh cũng được). PDF quét ảnh cũng đọc được.</p>
        <p>Mỗi câu cần số thứ tự (“Câu 3.”, “2.5.”), 4 hoặc 5 lựa chọn (A–D hay A–E, viết a–e cũng được) và đáp án: ghi thành chữ, bảng đáp án cuối đề, hoặc khoanh/tích đúng một lựa chọn. Câu không có đáp án sẽ bị bỏ, AI không tự giải.</p>
        <p className="mt-1">AI đọc xong, bạn xem và sửa lại các câu rồi mới bấm Lưu. Ảnh được gửi tới Claude (Anthropic) để đọc chữ và không được lưu lại. Tối đa 10 lần quét mỗi 24 giờ.</p>
      </>
    ),
  };
  const tabs: { id: typeof tab; label: string }[] = [
    { id: "csv", label: "CSV" },
    { id: "json", label: "JSON" },
    { id: "text", label: "PDF, DOCX, TXT" },
    { id: "image", label: "Ảnh" },
  ];

  const placedNote = provided > 0 && hasDocs ? (placement.running || placing ? " · đang xếp vào tài liệu…" : ` · ${placement.placed}/${placement.total} câu đã xếp vào tài liệu`) : "";
  const summary = provided > 0 ? `${provided} câu${chapters.filter((c) => c.name).length ? ` · ${chapters.filter((c) => c.name).length} chương` : ""} · môn ${courseName}${placedNote}` : "Tải CSV, JSON, PDF, DOCX, TXT hoặc quét ảnh. Câu của bạn được dùng trước, AI chỉ soạn phần thiếu.";

  return (
    <section aria-labelledby="question-bank" className="card p-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FolderOpen className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden />
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="question-bank" className="text-base font-semibold text-ink-900">
            Bộ câu hỏi của bạn
          </h2>
          <p className="text-sm text-ink-500">{summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <IconButton label="Tải file lên" disabled={busy} onClick={() => { onOpenChange(true); input.current?.click(); }}>
            <Upload className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
          <IconButton label="Quét ảnh" disabled={busy} onClick={() => { onOpenChange(true); photos.current?.click(); }}>
            <Camera className="h-[18px] w-[18px]" aria-hidden />
          </IconButton>
          {open && provided > 0 && (
            <IconButton label={listOpen ? "Ẩn danh sách câu hỏi" : `Xem danh sách (${provided} câu)`} pressed={listOpen} onClick={() => setListOpen((v) => !v)}>
              <List className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && provided > 0 && hasDocs && (
            <IconButton label={placing || placement.running ? "Đang xếp câu hỏi vào tài liệu…" : "Xếp câu hỏi theo tài liệu"} disabled={busy || placing || placement.running} onClick={() => void place()}>
              <MapPin className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && (
            <IconButton label={helpOpen ? "Đóng phần định dạng file" : "Xem định dạng file"} pressed={helpOpen} onClick={() => setHelpOpen((v) => !v)}>
              <CircleHelp className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          {open && provided > 0 && (
            <IconButton label="Xoá cả bộ câu hỏi" danger disabled={busy} onClick={() => void clear()}>
              <Trash2 className="h-[18px] w-[18px]" aria-hidden />
            </IconButton>
          )}
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" aria-expanded={open} aria-controls="bank-body" onClick={() => onOpenChange(!open)}>
            {open ? "Thu gọn" : "Quản lý"}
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
          <p className="mt-3 text-xs text-ink-500">Tối đa 200 câu mỗi lần · CSV/JSON/TXT ≤ 1 MB · PDF/DOCX ≤ 10 MB</p>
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
          <p className="mt-1 text-sm text-ink-900">Kéo thả file vào đây</p>
          <label htmlFor="bank-file" className={`btn-primary mt-3 cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
            {busy ? "Đang xử lý…" : "Chọn file"}
          </label>
          <p className="mt-3 text-xs text-ink-500">CSV, JSON, PDF, DOCX, TXT hoặc ảnh JPG, PNG, WebP · {courseName}</p>
        </div>
      )}

      {provided > 0 && uploads.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-200 border-t border-slate-200 text-sm">
          {uploads.map((u, i) => (
            <li key={i} className="flex items-center gap-2 py-2">
              <FileText className="h-4 w-4 shrink-0 text-ink-500" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{u.name}</span>
              <span className="text-xs text-ink-500">{u.added} câu</span>
            </li>
          ))}
        </ul>
      )}

      {provided > 0 && !scan && listOpen && <BankList course={course} version={provided * 1000 + (placedRuns % 1000)} chapters={chapters} onChanged={onChanged} />}

      {scan && <ScanReview initial={scan.questions} errors={scan.errors.map((e) => e.message)} warnings={scan.warnings} busy={busy} onSave={(q) => void saveScan(q)} onCancel={() => setScan(null)} />}

      {busy && !scan && <p className="mt-3 text-sm text-ink-500" role="status">Đang xử lý… quét ảnh bằng AI có thể mất vài chục giây.</p>}
      {scannable && (
        <button type="button" className="btn-ghost mt-2 px-3 py-1.5 text-sm" disabled={busy} onClick={() => void scanFiles([scannable])}>
          Quét file này bằng AI
        </button>
      )}
      {error && (
        <p className="mt-3 text-sm text-rose-700" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-3 text-sm" role="status">
          <p className={result.added > 0 ? "text-emerald-700" : "text-ink-700"}>
            Đã thêm {result.added} câu{result.rejected > 0 ? `, bỏ qua ${result.rejected} câu` : ""}.
          </p>
          {result.errors.length > 0 && (
            <details className="mt-1 text-xs text-rose-700">
              <summary className="cursor-pointer">Xem {result.errors.length} lỗi</summary>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                {result.errors.map((e, i) => (
                  <li key={i}>{e.row > 0 ? `Dòng ${e.row}: ` : ""}{e.message}</li>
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
