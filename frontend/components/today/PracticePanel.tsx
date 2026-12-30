"use client";

import { CheckCircle2, ChevronDown, Circle, Database, Eye, Lightbulb, Loader2, Play, RotateCw, Send, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";
import { serverText } from "@/lib/serverText";

type Status = "Đạt" | "Chưa đạt" | "Chưa làm";
type Ex = { id: number; title: string; topic: string; level: string | null; kind: "sql_select" | "sql_dml"; prompt: string; attempts: number; status: Status };
type Table = { columns: string[]; rows: string[][]; truncated?: boolean };
type ListRes = { taskId: number | null; schema: { name: string; columns: string[] }[]; exercises: Ex[] };
type Result =
  | ({ kind: "rows"; ms: number } & Table)
  | { kind: "changed"; rowCount: number; ms: number; after: Table | null }
  | { kind: "error"; message: string; counted?: boolean }
  | { kind: "pass"; ms: number }
  | { kind: "fail"; diff: string; exampleColumns: string[]; examples: string[][] };

const PASS_RATE = 0.8;

function ResultTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="scrollbar-thin max-h-64 overflow-auto rounded-lg border border-line">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {columns.map((c, i) => (
              <th key={`${c}-${i}`} scope="col" className="border-b border-line px-3 py-2 font-semibold text-ink-700">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {r.map((v, j) => (
                <td key={j} className={`px-3 py-1.5 font-mono text-[13px] ${v === "NULL" ? "italic text-ink-400" : "text-ink-900"}`}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Every run and submission goes to the NestJS sandbox (single statement, 2 s, 200 rows, always rolled back) and is graded there by
// comparing result sets, not by AI (BR-13). Nothing here is simulated: when the server is unreachable the panel says so.
// `task`: the open task, whose exercises are listed and whose attempts are recorded.
// `review`: the exercises due for review today instead of those of a task.
export function PracticePanel({ task, onPassedChange, review }: { task?: string; onPassedChange?: (passed: number, total: number) => void; review?: boolean }) {
  const { lang, tr } = useLang();
  const [data, setData] = useState<ListRes | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [list, setList] = useState<Ex[]>([]);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"run" | "submit" | "hint" | "solution" | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [solution, setSolution] = useState<string | null>(null);
  const [schemaOpen, setSchemaOpen] = useState(true);

  const load = useCallback(async () => {
    setLoadError(null);
    const res = await apiOrError<ListRes>(`/practice/exercises${review ? "?review=1" : task ? `?task=${encodeURIComponent(task)}` : ""}`);
    if (!res.data) {
      setLoadError(res.error ?? tr("Không tải được bài thực hành.", "Could not load the exercises."));
      return;
    }
    setData(res.data);
    setList(res.data.exercises);
    const first = res.data.exercises.find((e) => e.status !== "Đạt") ?? res.data.exercises[0];
    setCurrentId(first?.id ?? null);
    setSql(first?.kind === "sql_dml" ? "" : "SELECT ");
  }, [review, task]);

  useEffect(() => {
    void load();
  }, [load]);

  const passed = list.filter((e) => e.status === "Đạt").length;
  // The parent passes a new function each render, so keep it in a ref; otherwise reporting the count re-renders the parent forever.
  const report = useRef(onPassedChange);
  report.current = onPassedChange;
  useEffect(() => {
    if (list.length) report.current?.(passed, list.length);
  }, [passed, list.length]);

  if (loadError) {
    return (
      <div role="alert" className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <p className="font-semibold">{tr("Chưa mở được phần thực hành SQL", "SQL practice could not be opened")}</p>
        <p className="mt-1">{loadError}</p>
        <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>
          <RotateCw className="h-4 w-4" aria-hidden />
          {tr("Thử lại", "Try again")}
        </button>
      </div>
    );
  }
  const ex = list.find((e) => e.id === currentId);
  if (data && !list.length) return <p className="text-sm text-ink-700">{tr("Hôm nay không còn bài SQL nào cần làm lại.", "No SQL exercise left to redo today.")}</p>;
  if (!data || !ex) {
    return (
      <p className="flex items-center gap-2 text-sm text-ink-500" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {tr("Đang tải bài thực hành…", "Loading exercises…")}
      </p>
    );
  }

  const taskId = data.taskId ?? undefined;
  const failedSubmits = ex.status === "Chưa đạt" ? ex.attempts : 0;

  function select(id: number) {
    const e = list.find((x) => x.id === id)!;
    setCurrentId(id);
    setSql(e.kind === "sql_dml" ? "" : "SELECT ");
    setResult(null);
    setHint(null);
    setSolution(null);
  }

  function bump(id: number, status: Status) {
    setList((l) => l.map((e) => (e.id === id ? { ...e, status, attempts: e.attempts + 1 } : e)));
  }

  async function run(action: "run" | "submit") {
    setBusy(action);
    const res = await apiOrError<Result>(`/practice/${action}`, { method: "POST", body: { exerciseId: ex!.id, taskId, sql, hintLevel: hint ? 2 : 0 } });
    setBusy(null);
    if (!res.data) {
      setResult({ kind: "error", message: res.error ?? tr("Không chạy được câu lệnh.", "Could not run the statement.") });
      return;
    }
    setResult(res.data);
    if (action === "submit") {
      if (res.data.kind === "pass") bump(ex!.id, "Đạt");
      else if (res.data.kind === "fail" || (res.data.kind === "error" && res.data.counted)) bump(ex!.id, ex!.status === "Đạt" ? "Đạt" : "Chưa đạt");
    }
  }

  async function showHint() {
    setBusy("hint");
    const res = await apiOrError<{ available: boolean; text: string }>("/practice/hint", { method: "POST", body: { exerciseId: ex!.id, level: 2 } });
    setBusy(null);
    setHint(res.data?.text ?? res.error ?? tr("Chưa lấy được gợi ý.", "No hint available right now."));
  }

  async function showSolution() {
    setBusy("solution");
    const res = await apiOrError<{ solution: string; counted: boolean }>("/practice/solution", { method: "POST", body: { exerciseId: ex!.id, taskId } });
    setBusy(null);
    if (!res.data) {
      setResult({ kind: "error", message: res.error ?? tr("Chưa lấy được lời giải.", "No solution available right now.") });
      return;
    }
    setSolution(res.data.solution);
    if (res.data.counted) bump(ex!.id, "Chưa đạt");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ol className="flex flex-wrap gap-2" aria-label={review ? tr("Bài SQL cần làm lại", "SQL exercises to redo") : tr("Bài thực hành của nhiệm vụ", "This task's exercises")}>
          {list.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => select(e.id)}
                aria-current={e.id === currentId ? "step" : undefined}
                className={`focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors ${
                  e.id === currentId ? "border-indigo-600 bg-indigo-600 text-white" : "border-line-strong text-ink-700 hover:border-ink-500"
                }`}
              >
                {e.status === "Đạt" ? (
                  <CheckCircle2 className={`h-4 w-4 ${e.id === currentId ? "text-white" : "text-emerald-600"}`} aria-label={tr("Đạt", "Passed")} />
                ) : e.status === "Chưa đạt" ? (
                  <XCircle className={`h-4 w-4 ${e.id === currentId ? "text-white" : "text-rose-600"}`} aria-label={tr("Chưa đạt", "Not passed")} />
                ) : (
                  <Circle className="h-4 w-4" aria-label={tr("Chưa làm", "Not started")} />
                )}
                {e.title}
              </button>
            </li>
          ))}
        </ol>
        <p className="text-sm text-ink-500">
          {!review && tr(`Hoàn thành khi đạt ≥ ${Math.ceil(list.length * PASS_RATE)}/${list.length} bài · `, `Done at ≥ ${Math.ceil(list.length * PASS_RATE)}/${list.length} passed · `)}
          <span className="font-semibold text-ink-900">
            {tr("đang đạt", "passed")} {passed}/{list.length}
          </span>
        </p>
      </div>

      <div className="space-y-5">
        <div className="min-w-0 space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold text-ink-900">
                {ex.title} · {ex.topic}
              </h3>
              {ex.attempts > 0 && <span className="text-xs text-ink-500">{tr(`${ex.attempts} lần nộp`, `${ex.attempts} submissions`)}</span>}
            </div>
            <p className="mt-1 text-[15px] text-ink-700">{ex.prompt}</p>
          </div>

          <div>
            <label htmlFor="sql-editor" className="text-sm font-semibold text-ink-700">
              {tr("Câu SQL của bạn", "Your SQL")}
            </label>
            <textarea
              id="sql-editor"
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              spellCheck={false}
              rows={6}
              placeholder={ex.kind === "sql_dml" ? tr("INSERT, UPDATE hoặc DELETE", "INSERT, UPDATE or DELETE") : "SELECT …"}
              className="focus-ring mt-1.5 w-full resize-y rounded-lg border border-line-strong bg-muted px-3 py-2.5 font-mono text-[13px] leading-6 text-ink-900"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary" onClick={() => void run("run")} disabled={busy !== null || !sql.trim()}>
                {busy === "run" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                {tr("Chạy", "Run")}
              </button>
              <button type="button" className="btn-primary" onClick={() => void run("submit")} disabled={busy !== null || !sql.trim() || ex.status === "Đạt"}>
                {busy === "submit" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                {tr("Nộp", "Submit")}
              </button>
              <span className="ml-auto text-xs text-ink-400">{tr("1 lệnh · tối đa 2 giây, 200 dòng · luôn ROLLBACK", "1 statement · max 2 s, 200 rows · always ROLLBACK")}</span>
            </div>
          </div>

          <div aria-live="polite" className="space-y-3">
            {result?.kind === "rows" && (
              <>
                <p className="text-xs text-ink-500">
                  {result.rows.length}
                  {result.truncated ? "+" : ""} {tr("dòng", "rows")} · {result.ms} ms · {tr("đã hoàn tác (ROLLBACK)", "rolled back (ROLLBACK)")}
                  {result.truncated ? tr(" · chỉ hiện 200 dòng đầu", " · first 200 rows only") : ""}
                </p>
                <ResultTable columns={result.columns} rows={result.rows} />
              </>
            )}
            {result?.kind === "changed" && (
              <>
                <p className="text-xs text-ink-500">
                  {tr(`Đã thay đổi ${result.rowCount} dòng · ${result.ms} ms · đã hoàn tác (ROLLBACK), dữ liệu gốc không đổi`, `${result.rowCount} rows changed · ${result.ms} ms · rolled back, the original data is unchanged`)}
                </p>
                {result.after && (
                  <>
                    <p className="text-xs font-semibold text-ink-500">{tr("Bảng ngay sau lệnh của bạn (trước khi hoàn tác)", "The table right after your statement (before rollback)")}</p>
                    <ResultTable columns={result.after.columns} rows={result.after.rows} />
                  </>
                )}
              </>
            )}
            {result?.kind === "error" && (
              <p className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                {result.message}
                {result.counted && <span className="mt-1 block text-xs text-rose-800">{tr("Lần nộp này được tính là chưa đạt.", "This submission counts as not passed.")}</span>}
              </p>
            )}
            {result?.kind === "pass" && (
              <p className="flex items-center gap-2 rounded-lg border-l-4 border-emerald-600 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
                <CheckCircle2 className="h-5 w-5" aria-hidden />
                {review ? tr("Đạt, kết quả khớp đáp án.", "Passed: the result matches the answer.") : tr("Đạt — kết quả khớp đáp án. Bài được tính vào tiêu chí của nhiệm vụ.", "Passed — the result matches. It counts towards the task criteria.")}
              </p>
            )}
            {result?.kind === "fail" && (
              <div className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm">
                <p className="font-semibold text-rose-900">{tr("Chưa đạt", "Not passed")} · {serverText(result.diff, lang)}</p>
                {result.examples.length > 0 && (
                  <>
                    <p className="mt-2 text-xs font-semibold text-ink-500">{tr("Ví dụ dòng còn thiếu", "Examples of missing rows")}</p>
                    <div className="mt-1">
                      <ResultTable columns={result.exampleColumns} rows={result.examples} />
                    </div>
                  </>
                )}
              </div>
            )}

            {ex.status !== "Đạt" && !solution && (result?.kind === "fail" || ex.status === "Chưa đạt") && (
              <div className="rounded-lg border border-line p-4">
                <p className="text-sm font-semibold text-ink-900">{tr("Gợi ý theo bậc", "Step-by-step hints")}</p>
                {hint && (
                  <p className="mt-2 flex gap-2 text-sm text-ink-700">
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                    <span>
                      <span className="font-semibold">{tr("Khái niệm: ", "Concept: ")}</span>
                      {hint}
                    </span>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {!hint && (
                    <button type="button" className="btn-ghost px-3 py-1.5" onClick={() => void showHint()} disabled={busy !== null}>
                      <Lightbulb className="h-4 w-4" aria-hidden />
                      {tr("Gợi ý", "Hint")}
                    </button>
                  )}
                  <button type="button" className="btn-ghost px-3 py-1.5 text-ink-500" onClick={() => void showSolution()} disabled={busy !== null}>
                    <Eye className="h-4 w-4" aria-hidden />
                    {tr("Xem lời giải", "Show solution")}{failedSubmits < 3 ? tr(" (tính chưa đạt)", " (counts as not passed)") : ""}
                  </button>
                </div>
              </div>
            )}

            {solution && (
              <div className="rounded-lg border border-line p-4">
                <p className="text-sm font-semibold text-ink-900">{tr("Lời giải tham khảo", "Reference solution")}</p>
                <pre className="mt-2 overflow-x-auto rounded bg-ink-900 px-3 py-2 font-mono text-[12.5px] leading-5 text-white">{solution}</pre>
                <p className="mt-2 text-xs text-ink-500">{tr("Bài xem lời giải khi chưa làm đúng được tính chưa đạt và sẽ hỏi lại từ ngày mai.", "Viewing the solution before solving counts as not passed; it comes back from tomorrow.")}</p>
              </div>
            )}
          </div>
        </div>

        <aside className="rounded-lg border border-line" aria-labelledby="schema-heading">
          <button
            type="button"
            onClick={() => setSchemaOpen((v) => !v)}
            aria-expanded={schemaOpen}
            className="focus-ring flex w-full items-center gap-2 px-4 py-3 text-left"
          >
            <Database className="h-4 w-4 text-indigo-600" aria-hidden />
            <span id="schema-heading" className="flex-1 text-sm font-semibold text-ink-900">
              {tr("Lược đồ CSDL mẫu", "Sample database schema")}
            </span>
            <ChevronDown className={`h-4 w-4 text-ink-500 transition-transform ${schemaOpen ? "rotate-180" : ""}`} aria-hidden />
          </button>
          {schemaOpen && (
            <ul className="space-y-3 border-t border-line px-4 py-3">
              {data.schema.map((t) => (
                <li key={t.name}>
                  <p className="font-mono text-sm font-semibold text-ink-900">{t.name}</p>
                  <ul className="mt-1 space-y-0.5">
                    {t.columns.map((c) => (
                      <li key={c} className="font-mono text-xs text-ink-500">
                        {c}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
