"use client";

import { indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";

export type EditorLanguage = "sql" | "python" | "java" | "cpp";

const SUPPORT = { sql: () => sql({ dialect: PostgreSQL }), python, java, cpp };
// Keys that are slow to reach on a phone keyboard.
const KEYS: Record<EditorLanguage, string[]> = {
  sql: ["(", ")", "'", "=", ",", "*", ";"],
  python: ["(", ")", "[", "]", ":", "=", "\"", "_"],
  java: ["{", "}", "(", ")", ";", "=", "\"", "<", ">"],
  cpp: ["{", "}", "(", ")", ";", "=", "<", ">", "&"],
};

const theme = EditorView.theme({
  "&": { fontSize: "13px", backgroundColor: "#fff" },
  "&.cm-focused": { outline: "2px solid #0056D2", outlineOffset: "-1px" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", lineHeight: "1.6", minHeight: "220px", maxHeight: "440px" },
  ".cm-gutters": { backgroundColor: "#F5F7FA", border: "none" },
});

export function CodeEditor({ value, onChange, language, label, hint }: { value: string; onChange: (v: string) => void; language: EditorLanguage; label: string; hint?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        selection: { anchor: value.length }, // typing continues after the text already there
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]), // Esc then Tab still leaves the editor
          SUPPORT[language](),
          theme,
          placeholder(hint ?? ""),
          EditorView.contentAttributes.of({ "aria-label": label }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) change.current(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // The text is synced below; only a new language needs a new editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, selection: { anchor: value.length } });
  }, [value, language]);

  function type(text: string) {
    const v = view.current;
    if (!v) return;
    v.dispatch(v.state.replaceSelection(text));
    v.focus();
  }

  return (
    <div>
      <div ref={host} className="overflow-hidden rounded-lg border border-line-strong" />
      <div className="mt-1.5 flex flex-wrap gap-1.5 lg:hidden">
        {KEYS[language].map((k) => (
          <button key={k} type="button" className="focus-ring min-w-9 rounded-lg border border-line-strong px-2.5 py-1.5 font-mono text-sm text-ink-900" onClick={() => type(k)}>
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}
