/** The console's query editor: Monaco with the database's own tables and columns as suggestions. Ctrl+Enter runs what's selected, or everything. */
"use client";

import type { DatabaseSchema } from "@codechatter/contracts";
import { useTheme } from "next-themes";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { monacoOptions } from "@/components/room/editor/settings";
import { currentSettings, useSettingsValues } from "@/components/room/editor/settings-store";
import { bindEditorChords } from "@/components/room/editor/shortcuts";
import { editorThemeId } from "@/components/room/editor/theme-id";
import { ensureMonaco, monaco, registerWorkspaceFile } from "@/components/room/monaco-setup";

import { suggest } from "./complete";
import type { Engine, QueryLanguage } from "./engines";
import { statementAt } from "./sql-text";

export type QueryEditorHandle = {
  /** What's selected; empty when nothing is. */
  selected: () => string;
  /** Where the cursor is, counted in characters. */
  cursor: () => number;
  /** Put a query in: in place of `instead` when that's still there, or of everything when it's empty or was put there too and not touched since; else under it, selected. Undo takes it back. */
  show: (text: string, instead?: string) => void;
  focus: () => void;
};

type Props = {
  /** Unique on the page: the room and the database. */
  address: string;
  engine: Engine;
  language: QueryLanguage;
  schema: DatabaseSchema | undefined;
  dataFiles: boolean;
  initial: string;
  onChange: (text: string) => void;
  onRun: () => void;
  onSelection: (some: boolean) => void;
  ref: Ref<QueryEditorHandle>;
};

type Source = { engine: Engine; schema: DatabaseSchema; dataFiles: boolean };
/** Which database each open query editor writes to, by its address. */
const sources = new Map<string, Source>();
let providing = false;

function provideSuggestions() {
  if (providing) return;
  providing = true;
  const kinds = {
    table: monaco.languages.CompletionItemKind.Struct,
    column: monaco.languages.CompletionItemKind.Field,
    keyword: monaco.languages.CompletionItemKind.Keyword,
    function: monaco.languages.CompletionItemKind.Function,
  };
  monaco.languages.registerCompletionItemProvider(["sql", "javascript", "plaintext"], {
    triggerCharacters: [".", " ", "$"],
    provideCompletionItems(model, position) {
      const source = sources.get(model.uri.toString());
      if (!source) return undefined;
      const text = model.getValue();
      const offset = model.getOffsetAt(position);
      const sql = source.engine !== "mongo" && source.engine !== "redis";
      const statement = sql ? statementAt(text, offset) : null;
      const from = statement && statement.start <= offset ? statement.start : 0;
      const found = suggest(source.engine, source.schema, text.slice(from, offset), statement?.text ?? text, source.dataFiles);
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return {
        suggestions: found.map((item, i) => ({
          label: item.label,
          kind: kinds[item.kind],
          insertText: item.insert ?? item.label,
          detail: item.detail ?? "",
          // As they're listed: this query's columns, then the tables, then the language's words.
          sortText: String(i).padStart(5, "0"),
          range,
        })),
      };
    },
  });
}

const OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  minimap: { enabled: false },
  stickyScroll: { enabled: false },
  scrollBeyondLastLine: false,
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  overviewRulerBorder: false,
  folding: false,
  glyphMargin: false,
  lineNumbersMinChars: 3,
  lineDecorationsWidth: 8,
  renderLineHighlight: "none",
  padding: { top: 8, bottom: 8 },
  fixedOverflowWidgets: true,
  wordBasedSuggestions: "off",
  // A space after FROM offers the tables; Enter still makes a new line unless a suggestion was moved to.
  acceptSuggestionOnEnter: "smart",
};

export function QueryEditor({ address, engine, language, schema, dataFiles, initial, onChange, onRun, onSelection, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [ready, setReady] = useState(false);
  const { resolvedTheme } = useTheme();
  const settings = useSettingsValues();
  /** The text last put in by `show`, to tell whether someone has changed it since. */
  const shown = useRef<string | null>(null);
  /** Shown before Monaco was up. */
  const waiting = useRef<string | null>(null);
  // The latest handlers, read when something happens (the editor is made once).
  const latest = useRef({ onChange, onRun, onSelection });
  useEffect(() => {
    latest.current = { onChange, onRun, onSelection };
  });
  const uriText = `file:///database-queries/${encodeURIComponent(address)}.${language === "sql" ? "sql" : language === "javascript" ? "js" : "txt"}`;

  const show = (text: string, instead?: string) => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) {
      waiting.current = text;
      return;
    }
    const now = model.getValue();
    const old = instead?.trim() ? now.indexOf(instead) : -1;
    if (old >= 0 && now.trim() !== instead!.trim()) {
      const start = model.getPositionAt(old);
      editor.pushUndoStop();
      editor.executeEdits("show", [{ range: monaco.Range.fromPositions(start, model.getPositionAt(old + instead!.length)), text }]);
      editor.pushUndoStop();
      editor.setSelection(monaco.Range.fromPositions(start, model.getPositionAt(old + text.length)));
      editor.revealPositionInCenterIfOutsideViewport(start);
      editor.focus();
      return;
    }
    const replace = !now.trim() || old >= 0 || now === shown.current || now.trim() === text.trim();
    const line = model.getLineCount();
    const range = replace ? model.getFullModelRange() : new monaco.Range(line, model.getLineMaxColumn(line), line, model.getLineMaxColumn(line));
    const gap = replace ? "" : now.endsWith("\n\n") ? "" : now.endsWith("\n") ? "\n" : "\n\n";
    editor.pushUndoStop();
    editor.executeEdits("show", [{ range, text: gap + text }]);
    editor.pushUndoStop();
    if (replace) {
      shown.current = model.getValue();
      editor.setSelection(new monaco.Range(1, 1, 1, 1));
    } else {
      const start = model.getPositionAt(now.length + gap.length);
      const end = model.getPositionAt(model.getValueLength());
      editor.setSelection(monaco.Range.fromPositions(start, end));
      editor.revealPositionInCenterIfOutsideViewport(start);
    }
    editor.focus();
  };

  useImperativeHandle(ref, () => ({
    selected: () => {
      const editor = editorRef.current;
      const selection = editor?.getSelection();
      return (selection && !selection.isEmpty() && editor?.getModel()?.getValueInRange(selection)) || "";
    },
    cursor: () => {
      const position = editorRef.current?.getPosition();
      return (position && editorRef.current?.getModel()?.getOffsetAt(position)) ?? 0;
    },
    show,
    focus: () => editorRef.current?.focus(),
  }));

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    void ensureMonaco().then(() => {
      if (disposed || !host.current) return;
      provideSuggestions();
      const fontFamily = getComputedStyle(document.documentElement).getPropertyValue("--font-neon").trim();
      // A registered file:// address, as notebook cells have (cell-editor.tsx says why).
      const uri = monaco.Uri.parse(uriText);
      monaco.editor.getModel(uri)?.dispose();
      const mirror = registerWorkspaceFile(uri, initial);
      const model = monaco.editor.createModel(initial, language, uri);
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
      const editor = monaco.editor.create(host.current, {
        model,
        ...monacoOptions(currentSettings()),
        ...OPTIONS,
        automaticLayout: true,
        fontFamily: `${fontFamily}, ui-monospace, monospace`,
        ariaLabel: "Query",
        theme: editorThemeId(document.documentElement.classList.contains("dark")),
      });
      editorRef.current = editor;
      const listeners = [
        model.onDidChangeContent(() => latest.current.onChange(model.getValue())),
        editor.onDidChangeCursorSelection(({ selection }) => latest.current.onSelection(!selection.isEmpty())),
        editor.onKeyDown((event) => {
          // Ctrl+Enter is the console's here (the root is data-own-run-key).
          if (event.keyCode !== monaco.KeyCode.Enter || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
          event.preventDefault();
          event.stopPropagation();
          latest.current.onRun();
        }),
        bindEditorChords(editor),
      ];
      setReady(true);
      if (waiting.current !== null) show(waiting.current);
      waiting.current = null;
      cleanup = () => {
        for (const listener of listeners) listener.dispose();
        editor.dispose();
        model.dispose();
        mirror.dispose();
      };
    });
    return () => {
      disposed = true;
      cleanup();
      editorRef.current = null;
    };
    // The editor is made once per database; its schema, theme and settings follow below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uriText]);

  useEffect(() => {
    const uri = monaco.Uri.parse(uriText).toString();
    sources.set(uri, { engine, schema: schema ?? { tables: [] }, dataFiles });
    return () => void sources.delete(uri);
  }, [uriText, engine, schema, dataFiles]);

  const themeSetting = settings.editorTheme;
  useEffect(() => {
    if (ready) monaco.editor.setTheme(editorThemeId(resolvedTheme === "dark", themeSetting));
  }, [ready, resolvedTheme, themeSetting]);
  useEffect(() => {
    if (ready) editorRef.current?.updateOptions({ ...monacoOptions(settings), ...OPTIONS });
  }, [settings, ready]);

  return <div ref={host} className="absolute inset-0" />;
}
