"use client";

import { Download, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { apiOrError } from "@/lib/api";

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

/** Upload a CSV/JSON question bank: these questions are used first in end-of-session quizzes, AI only fills what is missing. */
export function QuestionBankPanel({ course, courseName, provided, onChanged }: { course: string; courseName: string; provided: number; onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setResult(null);
    setError(null);
    const binary = /\.(pdf|docx)$/i.test(file.name);
    if (file.size > (binary ? 10_000_000 : 1_000_000)) return setError(binary ? "File lớn hơn 10 MB." : "File lớn hơn 1 MB.");
    setBusy(true);
    // PDF/DOCX go as base64 (the server reads the text); CSV, JSON and TXT go as text.
    const body = binary ? { course, filename: file.name, contentB64: toBase64(await file.arrayBuffer()) } : { course, filename: file.name, content: await file.text() };
    const r = await apiOrError<UploadResult>("/study/bank", { method: "POST", body });
    setBusy(false);
    if (input.current) input.current.value = "";
    if (!r.data) return setError(r.error ?? "Chưa tải được file.");
    setResult(r.data);
    onChanged();
  }

  async function clear() {
    if (!window.confirm(`Xoá ${provided} câu bạn đã tải lên cho môn ${courseName}? Kết quả làm các câu này cũng bị xoá.`)) return;
    setBusy(true);
    const r = await apiOrError<{ deleted: number }>(`/study/bank?course=${encodeURIComponent(course)}`, { method: "DELETE" });
    setBusy(false);
    if (r.error) return setError(r.error);
    setResult(null);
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

  return (
    <section aria-labelledby="question-bank" className="card mb-6 p-5 sm:p-6">
      <h2 id="question-bank" className="text-base font-semibold text-ink-900">
        Bộ câu hỏi của bạn
      </h2>
      <p className="mt-1 text-sm text-ink-700">
        Tải file CSV, JSON, PDF, DOCX hoặc TXT gồm câu hỏi trắc nghiệm (A–D) của môn {courseName}. Bài luyện cuối buổi dùng câu của bạn trước; AI chỉ soạn thêm phần còn thiếu.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input ref={input} type="file" accept=".csv,.json,.pdf,.docx,.txt" className="sr-only" id="bank-file" onChange={(e) => void pick(e.target.files?.[0])} />
        <label htmlFor="bank-file" className={`btn-primary cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Upload className="h-4 w-4" aria-hidden />
          {busy ? "Đang xử lý…" : "Tải file lên"}
        </label>
        <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={template}>
          <Download className="h-4 w-4" aria-hidden /> Tải file mẫu (CSV)
        </button>
        {provided > 0 && (
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs text-rose-700" disabled={busy} onClick={() => void clear()}>
            <Trash2 className="h-4 w-4" aria-hidden /> Xoá {provided} câu đã tải
          </button>
        )}
      </div>
      <p className="mt-3 text-xs text-ink-500">
        Hiện có {provided} câu của bạn cho môn này. CSV cần các cột: Câu hỏi, A, B, C, D, Đáp án (A–D); tuỳ chọn: Giải thích, Gợi ý, Chủ đề. Tối đa 200 câu mỗi lần; CSV/JSON/TXT tối đa 1 MB, PDF/DOCX tối đa 10 MB.
      </p>
      <details className="mt-2 text-xs text-ink-500">
        <summary className="cursor-pointer text-ink-700">Mẫu cho PDF, DOCX, TXT</summary>
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-ink-700">{"Câu 1. Khoá chính dùng để làm gì?\nA. Định danh duy nhất mỗi dòng\nB. Sắp xếp các dòng\nC. Nối hai CSDL\nD. Mã hoá dữ liệu\nĐáp án: A\nGiải thích: Khoá chính không trùng và không NULL."}</pre>
        <p className="mt-2">Có thể gom đáp án ở cuối file (“Đáp án: 1-A 2-C 3-B …”). Câu không có đáp án trong file bị bỏ qua, AI không tự đoán. PDF quét ảnh không đọc được.</p>
      </details>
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
            <ul className="mt-2 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-rose-700">
              {result.errors.map((e, i) => (
                <li key={i}>{e.row > 0 ? `Dòng ${e.row}: ` : ""}{e.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
