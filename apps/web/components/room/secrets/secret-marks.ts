"use client";

import { foldersUp, HIDDEN_MARK, isPrivateFile, knownSecrets, secretsInCode, type CodeSecret, type KnownSecrets } from "@codechatter/contracts";
import { createFileAtPath, findByPath, flatten, listTree, textOf } from "@codechatter/workspace-model";
import type * as monacoTypes from "monaco-editor";
import { toast } from "sonner";
import type * as Y from "yjs";

import { openRoomFile } from "@/components/room/editor/editor-opener";
import { roomPath } from "@/components/room/editor/room-path";
import { monaco } from "@/components/room/monaco-setup";

import { allowComment, moveToEnv, runsInBrowser, type EnvMove } from "./move-to-env";

type Model = monacoTypes.editor.ITextModel;

const OWNER = "cc-secrets";
/** Who says it, in the hover and the Problems tab. */
const SOURCE = "CodeChatter";
const PASTED = "cc-secret-pasted";
const MOVE = "cc.moveSecretToEnv";
const WAIT_MS = 500;
/** Longer files are data, not code someone writes a key in, and looking would hold typing up. */
const LONGEST = 400_000;

export type SecretWatch = {
  doc: Y.Doc;
  /** Who made a .env this makes. */
  userId: string;
  canEdit: boolean;
  /** Anyone signed in can read the room's files. */
  isPublic: boolean;
};

const reader = (doc: Y.Doc) => (path: string) => {
  const node = findByPath(doc, path);
  return node?.kind === "file" ? (textOf(doc, node.id)?.toString() ?? null) : null;
};

/** What the room's .env and key files keep, to notice when one of them is written somewhere else. */
export function roomSecrets(doc: Y.Doc): KnownSecrets {
  const read = reader(doc);
  return knownSecrets(flatten(listTree(doc)).flatMap(({ kind, path }) => (kind === "file" && isPrivateFile(path) ? [{ path, text: read(path) ?? "" }] : [])));
}

function look(model: Model, path: string, doc: Y.Doc): CodeSecret[] {
  if (isPrivateFile(path) || model.getValueLength() > LONGEST) return [];
  return secretsInCode(path, model.getValue(), roomSecrets(doc));
}

/** "GitHub token", "AWS access key ID" and "npm token" keep their capitals; "Password in a URL" doesn't. */
const called = ({ kind }: CodeSecret) => (kind === "Hard-coded secret" ? "password or key" : /^(?:Password|Private|Sign)/.test(kind) ? kind[0]!.toLowerCase() + kind.slice(1) : kind);

function whyItMatters(found: CodeSecret, path: string, text: string, watch: SecretWatch): string {
  const what = found.from ? `This is ${found.from}, which the room keeps in .env (${found.preview}).` : `This looks like ${/^[AEIOaeio]/.test(called(found)) ? "an" : "a"} ${called(found)} (${found.preview}).`;
  const read = reader(watch.doc);
  if (runsInBrowser(path, text, (one) => read(one) !== null)) return `${what} This code goes to everyone who opens the page, so they could read it. Call the service from a server instead.`;
  return `${what} ${watch.isPublic ? "This room is public: anyone signed in can read it here" : "Everyone in the room can read it here"}, and it goes wherever the code goes. Keep it in .env.`;
}

function mark(model: Model, path: string, watch: SecretWatch): void {
  const text = model.getValue();
  const at = (start: number, end: number) => {
    const [from, to] = [model.getPositionAt(start), model.getPositionAt(end)];
    return { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column };
  };
  const secrets = look(model, path, watch.doc).map((found) => ({
    ...at(found.start, found.end),
    severity: monaco.MarkerSeverity.Warning,
    source: SOURCE,
    code: "secret",
    message: whyItMatters(found, path, text, watch),
  }));
  const marks = text.length > LONGEST ? [] : [...text.matchAll(new RegExp(HIDDEN_MARK, "g"))].slice(0, 20).map((match) => ({
    ...at(match.index, match.index + match[0].length),
    severity: monaco.MarkerSeverity.Warning,
    source: SOURCE,
    code: "hidden-mark",
    message: "The AI was shown this in place of a secret, and wrote it here. It isn't the real value, so this won't work: read the value from .env.",
  }));
  monaco.editor.setModelMarkers(model, OWNER, [...secrets, ...marks]);
}

/** The secret in a file that a marker or a paste is about, as the file is now, and how to move it. */
function moveAt(model: Model, path: string, range: monacoTypes.IRange, doc: Y.Doc): { found: CodeSecret; move: EnvMove | null } | null {
  const [from, to] = [model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn }), model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn })];
  const found = look(model, path, doc).find((one) => one.start < to && one.end > from);
  return found ? { found, move: moveToEnv(path, model.getValue(), found, reader(doc)) } : null;
}

/** The key into .env first, then the code that reads it: at no moment is it in neither. */
function carryOut(model: Model, move: EnvMove, watch: SecretWatch): void {
  const { doc, userId } = watch;
  if (move.envAdd) {
    const env = findByPath(doc, move.envPath);
    const ytext = env?.kind === "file" ? textOf(doc, env.id) : undefined;
    if (ytext) ytext.insert(ytext.length, move.envAdd);
    else createFileAtPath(doc, move.envPath, move.envAdd, userId);
    keepOutOfGit(doc, move.envPath, userId);
  }
  const range = (start: number, end: number) => monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(end));
  model.pushStackElement();
  model.pushEditOperations(
    [],
    [{ range: range(move.start, move.end), text: move.text }, ...(move.needs ? [{ range: range(move.needs.at, move.needs.at), text: move.needs.text }] : [])],
    () => null,
  );
  model.pushStackElement();
  toast.success(`Moved to ${move.envPath} as ${move.name}`, {
    description: "Run gives it to your program. The room's History still has the key: if anyone else could have seen it, make a new one.",
    duration: 10_000,
    action: { label: `Open ${move.envPath}`, onClick: () => openRoomFile(move.envPath, { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 }) },
  });
}

/** The nearest .gitignore gets a line for .env if it hasn't one; without any, one is made beside it. */
function keepOutOfGit(doc: Y.Doc, envPath: string, userId: string): void {
  for (const folder of foldersUp(envPath)) {
    const node = findByPath(doc, `${folder}.gitignore`);
    const ytext = node?.kind === "file" ? textOf(doc, node.id) : undefined;
    if (!ytext) continue;
    const text = ytext.toString();
    if (!/^\s*(?:\*\*\/|\/)?\.env(?:\*|\s*$)/m.test(text)) ytext.insert(ytext.length, `${text && !text.endsWith("\n") ? "\n" : ""}.env\n`);
    return;
  }
  createFileAtPath(doc, envPath.replace(/\.env$/, ".gitignore"), ".env\n", userId);
}

/** A warning on every key written in the room's open files, with what to do about it, and a word at once when one is pasted. */
export function watchSecrets(watch: SecretWatch): () => void {
  const stops: Array<{ dispose(): void }> = [];
  const models = new Map<Model, { path: string; timer?: ReturnType<typeof setTimeout>; stop: { dispose(): void } }>();
  const soon = (model: Model) => {
    const entry = models.get(model);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => !model.isDisposed() && mark(model, entry.path, watch), WAIT_MS);
  };
  const add = (model: Model) => {
    const path = roomPath(model.uri);
    if (!path || models.has(model)) return;
    models.set(model, { path, stop: model.onDidChangeContent(() => {
      // What's in .env says what to look for in the rest.
      if (isPrivateFile(path)) for (const other of models.keys()) soon(other);
      else soon(model);
    }) });
    soon(model);
  };
  monaco.editor.getModels().forEach(add);
  stops.push(
    monaco.editor.onDidCreateModel(add),
    monaco.editor.onWillDisposeModel((model) => {
      const entry = models.get(model);
      clearTimeout(entry?.timer);
      entry?.stop.dispose();
      models.delete(model);
    }),
    monaco.editor.registerCommand(MOVE, (_accessor, uri: string, range: monacoTypes.IRange) => {
      const model = monaco.editor.getModel(monaco.Uri.parse(uri));
      const path = model && roomPath(model.uri);
      if (!model || !path || !watch.canEdit) return;
      const move = moveAt(model, path, range, watch.doc)?.move;
      if (move) carryOut(model, move, watch);
      else toast.error("The code changed, so this can't be moved by itself any more.");
    }),
    monaco.languages.registerCodeActionProvider("*", {
      provideCodeActions(model, _range, { markers }) {
        const path = roomPath(model.uri);
        const mine = path && watch.canEdit ? markers.filter((marker) => marker.source === SOURCE && marker.code === "secret") : [];
        const actions = mine.flatMap((marker): monacoTypes.languages.CodeAction[] => {
          const move = moveAt(model, path!, marker, watch.doc)?.move;
          const comment = allowComment(path!);
          const end = model.getLineMaxColumn(marker.startLineNumber);
          return [
            ...(move
              ? [{ title: `Move it to ${move.envPath} as ${move.name}`, kind: "quickfix", isPreferred: true, diagnostics: [marker], command: { id: MOVE, title: "Move to .env", arguments: [model.uri.toString(), rangeOf(marker)] } }]
              : []),
            ...(comment
              ? [
                  {
                    title: "Not a secret: stop warning",
                    kind: "quickfix",
                    diagnostics: [marker],
                    edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: { startLineNumber: marker.startLineNumber, startColumn: end, endLineNumber: marker.startLineNumber, endColumn: end }, text: comment } }] },
                  },
                ]
              : []),
          ];
        });
        return { actions, dispose: () => {} };
      },
    }),
  );
  // The question about a paste goes when there's nothing left to ask: somebody moved it, or took it out.
  let asked: { model: Model; path: string; found: CodeSecret } | null = null;
  stops.push(
    monaco.editor.onDidChangeMarkers(() => {
      if (!asked || (!asked.model.isDisposed() && rangeOfFound(asked.model, asked.path, asked.found, watch.doc))) return;
      asked = null;
      toast.dismiss(PASTED);
    }),
  );
  const pastes = new Map<monacoTypes.editor.ICodeEditor, { dispose(): void }>();
  const listen = (editor: monacoTypes.editor.ICodeEditor) => {
    pastes.set(
      editor,
      editor.onDidPaste(({ range }) => {
        const model = editor.getModel();
        const path = model && roomPath(model.uri);
        if (!model || !path || !watch.canEdit) return;
        const pasted = moveAt(model, path, range, watch.doc);
        if (!pasted) return;
        const { found, move } = pasted;
        asked = { model, path, found };
        toast.warning(found.from ? `You pasted ${found.from}, which the room keeps in .env` : `What you pasted looks like ${/^[AEIOaeio]/.test(called(found)) ? "an" : "a"} ${called(found)}`, {
          id: PASTED,
          description: watch.isPublic ? "This room is public: anyone signed in can read this file." : "Everyone in the room can read this file, and it goes wherever the code goes.",
          duration: 12_000,
          ...(move && { action: { label: "Move to .env", onClick: () => {
            if (model.isDisposed()) return;
            const now = moveAt(model, path, rangeOfFound(model, path, found, watch.doc) ?? range, watch.doc)?.move;
            if (now) carryOut(model, now, watch);
          } } }),
        });
      }),
    );
    editor.onDidDispose(() => pastes.delete(editor));
  };
  monaco.editor.getEditors().forEach(listen);
  stops.push(monaco.editor.onDidCreateEditor(listen));
  return () => {
    for (const stop of stops) stop.dispose();
    for (const paste of pastes.values()) paste.dispose();
    for (const [model, entry] of models) {
      clearTimeout(entry.timer);
      entry.stop.dispose();
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, OWNER, []);
    }
    models.clear();
  };
}

const rangeOf = ({ startLineNumber, startColumn, endLineNumber, endColumn }: monacoTypes.IRange): monacoTypes.IRange => ({ startLineNumber, startColumn, endLineNumber, endColumn });

/** Where the same secret is now: people may have typed above it since. */
function rangeOfFound(model: Model, path: string, found: CodeSecret, doc: Y.Doc): monacoTypes.IRange | null {
  const now = look(model, path, doc).find((one) => one.preview === found.preview && one.kind === found.kind);
  return now ? monaco.Range.fromPositions(model.getPositionAt(now.start), model.getPositionAt(now.end)) : null;
}
