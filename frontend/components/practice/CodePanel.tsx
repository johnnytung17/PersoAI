"use client";

import { CheckCircle2, Lightbulb, Loader2, Lock, MessageSquare, Play, RotateCw, Send, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiOrError } from "@/lib/api";
import { useLang } from "@/lib/i18n";
import { CodeEditor } from "./CodeEditor";
import { BusyElsewhere } from "./BusyElsewhere";
import { ExercisePills, type ExerciseStatus } from "./ExercisePills";
import { Workspace, type WorkView } from "./Workspace";

export type CodeLanguage = "python" | "java" | "cpp";
export const LANGUAGE_NAME: Record<CodeLanguage, string> = { python: "Python", java: "Java", cpp: "C++" };

type Ex = { id: number; title: string; level: string | null; prompt: string; examples: { stdin: string; expected: string }[]; hiddenTests: number; attempts: number; status: ExerciseStatus };
type ListRes = { taskId: number | null; exercises: Ex[] };
type TestRes = { n: number; status: "ok" | "wrong" | "error" | "timeout" | "output" | "skipped"; hidden: boolean; stdin?: string; expected?: string; stdout?: string; stderr?: string };
type Result =
  | { kind: "run"; compileError: string | null; status?: string; stdout?: string; stderr?: string; ms?: number }
  | { kind: "submit"; passed: boolean; compileError: string | null; tests: TestRes[] }
  | { kind: "error"; message: string };
/** What came back for one exercise in one language. */
type Output = { result?: Result; hint?: string; review?: { summary: string; comments: string[] } | null };

const FILE_NAME: Record<CodeLanguage, string> = { python: "main.py", java: "Main.java", cpp: "main.cpp" };

const STARTER: Record<CodeLanguage, string> = {
  python: "# Đọc dữ liệu bằng input(), in kết quả bằng print()\n",
  java: "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner in = new Scanner(System.in);\n        \n    }\n}\n",
  cpp: "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}\n",
};

// Unfinished code stays in this browser, per exercise and language.
const draftKey = (id: number, lang: CodeLanguage) => `persoai.code.${id}.${lang}`;
function readDraft(id: number, lang: CodeLanguage) {
  try {
    return window.localStorage.getItem(draftKey(id, lang)) ?? STARTER[lang];
  } catch {
    return STARTER[lang];
  }
}

function Block({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <p className="text-xs font-semibold text-ink-500">{title}</p>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 font-mono text-[13px] leading-5 text-ink-900">{text.replace(/\n$/, "") || " "}</pre>
    </div>
  );
}

// Code runs on the server in an isolated container and is graded there by test cases; nothing here is simulated.
export function CodePanel({ task, language, onLanguage, onPassedChange }: { task?: string; language: CodeLanguage; onLanguage: (l: CodeLanguage) => void; onPassedChange?: (passed: number, total: number) => void }) {
  const { tr } = useLang();
  const [list, setList] = useState<Ex[] | null>(null);
  const [taskId, setTaskId] = useState<number | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [source, setSource] = useState("");
  const [stdin, setStdin] = useState("");
  const [outputs, setOutputs] = useState<Record<string, Output>>({}); // per exercise and language, as a reply may come after the student moved on
  const [working, setWorking] = useState<{ on: string; id: number; what: "run" | "submit" | "hint" | "review" } | null>(null);
  const [view, setView] = useState<WorkView>("problem");

  const load = useCallback(async () => {
    setLoadError(null);
    const res = await apiOrError<ListRes>(`/practice/code/exercises${task ? `?task=${encodeURIComponent(task)}` : ""}`);
    if (!res.data) return setLoadError(res.error ?? tr("Không tải được bài Lab.", "Could not load the Lab exercises."));
    setList(res.data.exercises);
    setTaskId(res.data.taskId ?? undefined);
    setCurrentId((res.data.exercises.find((e) => e.status !== "Đạt") ?? res.data.exercises[0])?.id ?? null);
  }, [task]);

  useEffect(() => {
    void load();
  }, [load]);

  const ex = list?.find((e) => e.id === currentId);
  const exId = ex?.id;
  useEffect(() => {
    if (exId === undefined) return;
    setSource(readDraft(exId, language));
    setStdin(list?.find((e) => e.id === exId)?.examples[0]?.stdin ?? "");
    // Only another exercise or language resets the editor; a new attempt count must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exId, language]);

  const passed = list?.filter((e) => e.status === "Đạt").length ?? 0;
  const on = `${currentId}.${language}`;
  const open = useRef(on);
  open.current = on;
  const { result, hint, review } = outputs[on] ?? {};
  const busy = working?.on === on ? working.what : null;
  const report = useRef(onPassedChange);
  report.current = onPassedChange;
  useEffect(() => {
    if (list?.length) report.current?.(passed, list.length);
  }, [passed, list?.length]);

  if (loadError) {
    return (
      <div role="alert" className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <p>{loadError}</p>
        <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>
          <RotateCw className="h-4 w-4" aria-hidden />
          {tr("Thử lại", "Try again")}
        </button>
      </div>
    );
  }
  if (!list || !ex) {
    return (
      <p className="flex items-center gap-2 text-sm text-ink-500" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {tr("Đang tải bài Lab…", "Loading the Lab…")}
      </p>
    );
  }

  function edit(text: string) {
    setSource(text);
    try {
      window.localStorage.setItem(draftKey(ex!.id, language), text);
    } catch {
      /* storage blocked: the draft is not kept */
    }
  }

  const put = (key: string, change: Output) => setOutputs((all) => ({ ...all, [key]: { ...all[key], ...change } }));

  /** The reply is there. Its result is shown only if that exercise is still the open one; otherwise it waits there. */
  function done(key: string) {
    setWorking(null);
    if (open.current === key) setView("result");
  }

  async function send(action: "run" | "submit") {
    const id = ex!.id;
    setWorking({ on, id, what: action });
    put(on, { review: null });
    const res = await apiOrError<Record<string, unknown>>(`/practice/code/${action}`, { method: "POST", body: { exerciseId: id, taskId, language, source, ...(action === "run" ? { stdin } : {}) } });
    done(on);
    if (!res.data) return put(on, { result: { kind: "error", message: res.error ?? tr("Không chạy được code.", "Could not run the code.") } });
    const r = { kind: action, ...res.data } as Result;
    put(on, { result: r });
    if (r.kind === "submit") setList((l) => l!.map((e) => (e.id === id ? { ...e, attempts: e.attempts + 1, status: r.passed || e.status === "Đạt" ? "Đạt" : "Chưa đạt" } : e)));
  }

  async function ask(what: "hint" | "review") {
    setWorking({ on, id: ex!.id, what });
    const res = await apiOrError<{ text?: string; summary?: string; comments?: string[] }>(`/practice/code/${what}`, { method: "POST", body: { exerciseId: ex!.id, language, source } });
    done(on);
    if (!res.data) return put(on, { result: { kind: "error", message: res.error ?? tr("Chưa lấy được.", "Not available right now.") } });
    put(on, what === "hint" ? { hint: res.data.text ?? "" } : { review: { summary: res.data.summary ?? "", comments: res.data.comments ?? [] } });
  }

  const statusText: Record<TestRes["status"], string> = {
    ok: tr("Đúng", "Correct"),
    wrong: tr("Sai kết quả", "Wrong output"),
    error: tr("Lỗi khi chạy", "Runtime error"),
    timeout: tr("Quá thời gian", "Time limit exceeded"),
    output: tr("In ra quá nhiều", "Too much output"),
    skipped: tr("Chưa chạy", "Not run"),
  };

  return (
    <Workspace
        view={view}
        onView={setView}
        header={
          <>
            <ExercisePills list={list} currentId={currentId} onPick={(id) => { setCurrentId(id); setView("problem"); }} label={tr("Bài Lab của nhiệm vụ", "This task's Lab exercises")} />
            <p className="text-sm text-ink-500">
              {tr("Đang đạt", "Passed")} <span className="font-semibold text-ink-900">{passed}/{list.length}</span>
            </p>
          </>
        }
        problem={
          <>
            <h3 className="text-lg font-semibold text-ink-900">{ex.title}</h3>
            {ex.level && <p className="text-xs text-ink-500">{ex.level}</p>}
            <p className="text-[15px] text-ink-700">{ex.prompt}</p>
            {ex.examples.map((t, i) => (
              <div key={i} className="grid grid-cols-2 gap-2">
                <Block title={tr(`Ví dụ ${i + 1}: vào`, `Example ${i + 1}: input`)} text={t.stdin} />
                <Block title={tr("Ra", "Output")} text={t.expected} />
              </div>
            ))}
            {ex.hiddenTests > 0 && <p className="text-xs text-ink-500">{tr(`Khi nộp còn ${ex.hiddenTests} bộ kiểm thử ẩn.`, `${ex.hiddenTests} hidden tests also run when you submit.`)}</p>}
          </>
        }
        code={
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[13px] text-ink-500">{FILE_NAME[language]}</span>
            <label className="flex items-center gap-2 text-sm font-semibold text-ink-700">
              {tr("Ngôn ngữ", "Language")}
              <select className="focus-ring rounded-lg border border-line-strong bg-white px-2 py-1.5 text-sm" value={language} onChange={(e) => onLanguage(e.target.value as CodeLanguage)} disabled={working !== null}>
                {(Object.keys(LANGUAGE_NAME) as CodeLanguage[]).map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_NAME[l]}
                  </option>
                ))}
              </select>
              {language === "java" && <span className="text-xs font-normal text-ink-500">{tr("Lớp chính phải tên Main", "The main class must be Main")}</span>}
            </label>
            </div>
            <CodeEditor key={language} language={language} value={source} onChange={edit} label={tr("Code của bạn", "Your code")} />
            <label className="block text-xs font-semibold text-ink-500">
              {tr("Dữ liệu vào khi chạy thử", "Input for a test run")}
              <textarea value={stdin} onChange={(e) => setStdin(e.target.value)} rows={2} spellCheck={false} className="focus-ring mt-1 w-full resize-y rounded-lg border border-line-strong px-3 py-2 font-mono text-[13px] font-normal text-ink-900" />
            </label>
          </>
        }
        result={
          <>
            {!result && !hint && !review && <p className="text-sm text-ink-500 lg:hidden">{tr("Chưa chạy lần nào.", "Nothing run yet.")}</p>}
            {result?.kind === "error" && <p className="rounded-lg border-l-4 border-rose-600 bg-rose-50 px-4 py-3 text-sm text-rose-900">{result.message}</p>}
            {result && result.kind !== "error" && result.compileError !== null && <Block title={tr("Lỗi biên dịch", "Compile error")} text={result.compileError} />}
            {result?.kind === "run" && result.compileError === null && (
              <>
                <p className="text-xs text-ink-500">
                  {result.status === "ok" ? tr("Chạy xong", "Finished") : statusText[result.status as TestRes["status"]]} · {result.ms} ms
                </p>
                <Block title={tr("Kết quả in ra", "Output")} text={result.stdout ?? ""} />
                {result.stderr && <Block title={tr("Thông báo lỗi", "Errors")} text={result.stderr} />}
              </>
            )}
            {result?.kind === "submit" && result.compileError === null && (
              <>
                <p className={`text-sm font-semibold ${result.passed ? "text-emerald-700" : "text-rose-700"}`}>
                  {result.passed ? tr("Đạt", "Passed") : tr("Chưa đạt", "Not passed")} · {result.tests.filter((t) => t.status === "ok").length}/{result.tests.length} {tr("bộ kiểm thử", "tests")}
                </p>
                <ul>
                  {result.tests.map((t) => (
                    <li key={t.n} className="border-t border-line py-2 text-sm">
                      <p className="flex items-center gap-2">
                        {t.status === "ok" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden /> : <XCircle className="h-4 w-4 text-rose-600" aria-hidden />}
                        <span>
                          {tr(`Bộ ${t.n}`, `Test ${t.n}`)} · {statusText[t.status]}
                        </span>
                        {t.hidden && <Lock className="h-3.5 w-3.5 text-ink-400" aria-label={tr("Bộ ẩn", "Hidden")} />}
                      </p>
                      {!t.hidden && t.status !== "ok" && t.status !== "skipped" && (
                        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                          <Block title={tr("Vào", "Input")} text={t.stdin ?? ""} />
                          <Block title={tr("Mong đợi", "Expected")} text={t.expected ?? ""} />
                          <Block title={tr("Nhận được", "Got")} text={t.stdout || t.stderr || ""} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {hint && (
              <p className="flex gap-2 text-sm text-ink-700">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                {hint}
              </p>
            )}
            {review && (
              <div className="border-t border-line pt-3 text-sm text-ink-700">
                <p className="font-semibold text-ink-900">{tr("AI nhận xét (không chấm điểm)", "AI review (not a grade)")}</p>
                <p className="mt-1">{review.summary}</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {review.comments.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        }
        actions={
          <>
            {working && !busy && <BusyElsewhere number={list.findIndex((e) => e.id === working.id) + 1} />}
            <button type="button" className="btn-ghost px-2 py-1.5 text-sm" onClick={() => void ask("hint")} disabled={working !== null}>
              <Lightbulb className="h-4 w-4" aria-hidden />
              {tr("Gợi ý", "Hint")}
            </button>
            <button type="button" className="btn-ghost mr-auto px-2 py-1.5 text-sm" onClick={() => void ask("review")} disabled={working !== null || !source.trim()}>
              {busy === "review" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MessageSquare className="h-4 w-4" aria-hidden />}
              {tr("AI nhận xét", "AI review")}
            </button>
            <button type="button" className="btn-secondary" onClick={() => void send("run")} disabled={working !== null || !source.trim()}>
              {busy === "run" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
              {tr("Chạy thử", "Run")}
            </button>
            <button type="button" className="btn-primary" onClick={() => void send("submit")} disabled={working !== null || !source.trim()}>
              {busy === "submit" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
              {tr("Nộp", "Submit")}
            </button>
          </>
        }
      />
  );
}
