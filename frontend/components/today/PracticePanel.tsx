"use client";

import { CheckCircle2, ChevronDown, Database, Eye, Lightbulb, Loader2, Play, RotateCw, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiOrError } from "@/lib/api";
import { useDemo } from "@/lib/demo";
import { useLang } from "@/lib/i18n";
import { keepLab, readLab } from "@/lib/kept";
import { serverText } from "@/lib/serverText";
import { CodeEditor } from "@/components/practice/CodeEditor";
import { BusyElsewhere } from "@/components/practice/BusyElsewhere";
import { ExercisePills } from "@/components/practice/ExercisePills";
import { Workspace, type WorkView } from "@/components/practice/Workspace";

type Status = "Đạt" | "Chưa đạt" | "Chưa làm";
type Ex = { id: number; title: string; topic: string; level: string | null; kind: "sql_select" | "sql_dml"; prompt: string; attempts: number; status: Status };
type Table = { columns: string[]; rows: string[][]; truncated?: boolean };
/** `asked` = exercises the task wants, `fitting` = those of the list about exactly what it names; null outside a task. */
type ListRes = { taskId: number | null; finished?: boolean; asked?: number | null; fitting?: number | null; schema: { name: string; columns: string[] }[]; exercises: Ex[] };
type Result =
  | ({ kind: "rows"; ms: number } & Table)
  | { kind: "changed"; rowCount: number; ms: number; after: Table | null }
  | { kind: "error"; message: string; counted?: boolean }
  | { kind: "pass"; ms: number }
  | { kind: "fail"; diff: string; exampleColumns: string[]; examples: string[][] };
/** What the student wrote for one exercise and what came back for it. */
type Output = { sql?: string; result?: Result; hint?: string; solution?: string };

const PASS_RATE = 0.8;

function ResultTable({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="scrollbar-thin max-h-64 overflow-auto rounded-lg border border-line">
      <table className="w-max min-w-full text-left text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {columns.map((c, i) => (
              <th key={`${c}-${i}`} scope="col" className="max-w-[20rem] border-b border-line px-3 py-2 font-semibold text-ink-700 [overflow-wrap:anywhere]">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {r.map((v, j) => (
                <td key={j} className={`max-w-[20rem] px-3 py-1.5 align-top font-mono text-[13px] [overflow-wrap:anywhere] ${v === "NULL" ? "italic text-ink-400" : "text-ink-900"}`}>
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
// `extra`: optional practice on a task that has not reached SQL; it has no pass mark.
// A passed exercise is not set again; the student can still ask to redo it.
export function PracticePanel({ task, onPassedChange, review, extra }: { task?: string; onPassedChange?: (passed: number, total: number) => void; review?: boolean; extra?: boolean }) {
  const { lang, tr } = useLang();
  const { email } = useDemo().user;
  const [data, setData] = useState<ListRes | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [list, setList] = useState<Ex[]>([]);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [outputs, setOutputs] = useState<Record<number, Output>>({}); // per exercise, as a reply may come after the student moved on
  const [working, setWorking] = useState<{ id: number; what: "run" | "submit" | "hint" | "solution" } | null>(null);
  const [schemaOpen, setSchemaOpen] = useState(true);
  const [view, setView] = useState<WorkView>("problem");
  const [again, setAgain] = useState<number | null>(null); // the passed exercise being solved again
  const [redo, setRedo] = useState(false); // everything passed, and the student asked for it back

  const load = useCallback(async () => {
    setLoadError(null);
    const query = new URLSearchParams(review ? { review: "1" } : { ...(task ? { task } : {}), ...(extra ? { extra: "1" } : {}), ...(redo ? { redo: "1" } : {}) }).toString();
    const res = await apiOrError<ListRes>(`/practice/exercises${query ? `?${query}` : ""}`);
    if (!res.data) {
      setLoadError(res.error ?? tr("Không tải được bài Lab.", "Could not load the Lab exercises."));
      return;
    }
    setData(res.data);
    setList(res.data.exercises);
    const first = res.data.exercises.find((e) => e.status !== "Đạt") ?? res.data.exercises[0];
    setCurrentId(first?.id ?? null);
    setOutputs({});
    setAgain(redo ? (first?.id ?? null) : null);
  }, [review, task, extra, redo]);

  useEffect(() => {
    void load();
  }, [load]);

  const passed = list.filter((e) => e.status === "Đạt").length;
  // The parent passes a new function each render, so keep it in a ref; otherwise reporting the count re-renders the parent forever.
  const open = useRef(currentId);
  open.current = currentId;
  const report = useRef(onPassedChange);
  report.current = onPassedChange;
  useEffect(() => {
    if (list.length) report.current?.(passed, list.length);
  }, [passed, list.length]);

  if (loadError) {
    return (
      <div role="alert" className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <p className="font-semibold">{tr("Chưa mở được phần Lab SQL", "The SQL Lab could not be opened")}</p>
        <p className="mt-1">{loadError}</p>
        <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>
          <RotateCw className="h-4 w-4" aria-hidden />
          {tr("Thử lại", "Try again")}
        </button>
      </div>
    );
  }
  const ex = list.find((e) => e.id === currentId);
  if (data?.finished && !list.length) {
    return (
      <div className="rounded-lg border border-line p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden />
          {extra ? tr("Bạn đã làm hết bài SQL.", "You have passed every SQL exercise.") : tr("Bạn đã làm hết bài SQL của chủ đề này.", "You have passed every SQL exercise of this topic.")}
        </p>
        <button type="button" className="btn-secondary mt-3" onClick={() => setRedo(true)}>
          <RotateCw className="h-4 w-4" aria-hidden />
          {tr("Làm lại", "Redo")}
        </button>
      </div>
    );
  }
  if (data && !list.length) return <p className="text-sm text-ink-700">{tr("Hôm nay không còn bài SQL nào cần làm lại.", "No SQL exercise left to redo today.")}</p>;
  if (!data || !ex) {
    return (
      <p className="flex items-center gap-2 text-sm text-ink-500" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {tr("Đang tải bài Lab…", "Loading the Lab…")}
      </p>
    );
  }

  const taskId = data.taskId ?? undefined;
  const { sql = readLab(email, `sql.${ex.id}`) ?? (ex.kind === "sql_dml" ? "" : "SELECT "), result, hint, solution } = outputs[ex.id] ?? {};
  const busy = working?.id === ex.id ? working.what : null;
  const put = (id: number, change: Output) => setOutputs((all) => ({ ...all, [id]: { ...all[id], ...change } }));
  // Said before the student starts: the bank has fewer exercises than the task wants, or only related ones.
  const fitting = data.fitting ?? null;
  const notes = [
    fitting === 0 && tr("Chưa có bài SQL riêng cho phần này; dưới đây là các bài gần nhất.", "There is no SQL exercise for exactly this part; these are the closest ones."),
    fitting !== null && fitting > 0 && fitting < list.length && tr(`${fitting} bài đầu đúng phần của nhiệm vụ, các bài sau là bài cùng nhóm để luyện thêm.`, `The first ${fitting} are about exactly this task; the others are related practice.`),
    !!data.asked && list.length < data.asked && tr(`Nhiệm vụ cần ${data.asked} bài, kho hiện chỉ có ${list.length} bài phù hợp mà bạn chưa đạt.`, `The task asks for ${data.asked} exercises; only ${list.length} suitable ones are left that you have not passed.`),
  ].filter(Boolean);
  const failedSubmits = ex.status === "Chưa đạt" ? ex.attempts : 0;
  const locked = ex.status === "Đạt" && again !== ex.id;

  function select(id: number) {
    setCurrentId(id);
    setView("problem");
    setAgain(null);
  }

  function startAgain() {
    select(ex!.id);
    keepLab(email, `sql.${ex!.id}`, null);
    setOutputs((all) => ({ ...all, [ex!.id]: {} }));
    setAgain(ex!.id);
    setView("code");
  }

  function bump(id: number, status: Status) {
    setList((l) => l.map((e) => (e.id === id ? { ...e, status, attempts: e.attempts + 1 } : e)));
  }

  async function run(action: "run" | "submit") {
    const { id, status } = ex!;
    setWorking({ id, what: action });
    const res = await apiOrError<Result>(`/practice/${action}`, { method: "POST", body: { exerciseId: id, taskId, sql, hintLevel: hint ? 2 : 0 } });
    setWorking(null);
    if (open.current === id) setView("result"); // otherwise the result waits at its own exercise
    if (!res.data) {
      put(id, { result: { kind: "error", message: res.error ?? tr("Không chạy được câu lệnh.", "Could not run the statement.") } });
      return;
    }
    put(id, { result: res.data });
    if (action === "submit") {
      if (res.data.kind === "pass") bump(id, "Đạt");
      else if (res.data.kind === "fail" || (res.data.kind === "error" && res.data.counted)) bump(id, status === "Đạt" ? "Đạt" : "Chưa đạt");
    }
  }

  async function showHint() {
    const { id } = ex!;
    setWorking({ id, what: "hint" });
    const res = await apiOrError<{ available: boolean; text: string }>("/practice/hint", { method: "POST", body: { exerciseId: id, level: 2 } });
    setWorking(null);
    put(id, { hint: res.data?.text ?? res.error ?? tr("Chưa lấy được gợi ý.", "No hint available right now.") });
  }

  async function showSolution() {
    const { id } = ex!;
    setWorking({ id, what: "solution" });
    const res = await apiOrError<{ solution: string; counted: boolean }>("/practice/solution", { method: "POST", body: { exerciseId: id, taskId } });
    setWorking(null);
    if (!res.data) {
      put(id, { result: { kind: "error", message: res.error ?? tr("Chưa lấy được lời giải.", "No solution available right now.") } });
      return;
    }
    put(id, { solution: res.data.solution });
    if (res.data.counted) bump(id, "Chưa đạt");
  }

  return (
    <Workspace
        view={view}
        onView={setView}
        header={
          <>
            <ExercisePills list={list} currentId={currentId} onPick={select} label={review ? tr("Bài SQL cần làm lại", "SQL exercises to redo") : tr("Bài Lab của nhiệm vụ", "This task's Lab exercises")} />
            <p className="text-sm text-ink-500">
              {!review && !extra && !redo && tr(`Hoàn thành khi đạt ≥ ${Math.ceil(list.length * PASS_RATE)}/${list.length} bài · `, `Done at ≥ ${Math.ceil(list.length * PASS_RATE)}/${list.length} passed · `)}
              <span className="font-semibold text-ink-900">
                {tr("đang đạt", "passed")} {passed}/{list.length}
              </span>
            </p>
            {notes.length > 0 && <p className="text-sm text-ink-500">{notes.join(" ")}</p>}
          </>
        }
        problem={
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold text-ink-900">{ex.topic}</h3>
              {ex.attempts > 0 && <span className="text-xs text-ink-500">{tr(`${ex.attempts} lần nộp`, `${ex.attempts} submissions`)}</span>}
            </div>
            <p className="text-[15px] text-ink-700">{ex.prompt}</p>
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
          </>
        }
        code={
          <>
            <CodeEditor language="sql" value={sql} onChange={(text) => {
                keepLab(email, `sql.${ex.id}`, text);
                put(ex.id, { sql: text });
              }} label={tr("Câu SQL của bạn", "Your SQL")} hint={ex.kind === "sql_dml" ? tr("INSERT, UPDATE hoặc DELETE", "INSERT, UPDATE or DELETE") : "SELECT …"} />
          </>
        }
        result={
          <>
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
                    <button type="button" className="btn-ghost px-3 py-1.5" onClick={() => void showHint()} disabled={working !== null}>
                      <Lightbulb className="h-4 w-4" aria-hidden />
                      {tr("Gợi ý", "Hint")}
                    </button>
                  )}
                  <button type="button" className="btn-ghost px-3 py-1.5 text-ink-500" onClick={() => void showSolution()} disabled={working !== null}>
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
          </>
        }
        actions={
          <>
            {working && !busy && <BusyElsewhere number={list.findIndex((e) => e.id === working.id) + 1} />}
            <span className="mr-auto text-xs text-ink-400">{tr("1 lệnh · tối đa 2 giây, 200 dòng · luôn ROLLBACK", "1 statement · max 2 s, 200 rows · always ROLLBACK")}</span>
            {locked && (
              <button type="button" className="btn-secondary" onClick={startAgain}>
                <RotateCw className="h-4 w-4" aria-hidden />
                {tr("Làm lại", "Redo")}
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={() => void run("run")} disabled={working !== null || !sql.trim()}>
              {busy === "run" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
              {tr("Chạy", "Run")}
            </button>
            <button type="button" className="btn-primary" onClick={() => void run("submit")} disabled={working !== null || !sql.trim() || locked}>
              {busy === "submit" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
              {tr("Nộp", "Submit")}
            </button>
          </>
        }
      />
  );
}
