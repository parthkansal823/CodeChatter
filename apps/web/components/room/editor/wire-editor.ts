"use client";

import type { HocuspocusProvider } from "@hocuspocus/provider";
import { parseDocName } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { attachBreakpoints } from "@/components/room/debug/breakpoint-gutter";
import { monaco } from "@/components/room/monaco-setup";

import {
  getActiveEditor,
  getPrimaryEditor,
  isActiveEditor,
  readInfo,
  registerPane,
  setActiveEditor,
  useEditorInfo,
  type PaneRole,
} from "./active-editor";
import { liveEditors, modelOwner } from "./file-models";
import { attachRemoteCursors } from "./remote-cursors";
import { applyPendingReveal } from "./reveal";
import { bindEditorChords } from "./shortcuts";
import { attachTourMarks } from "./tour-marks";
import { useEditorUi } from "./ui-store";

type Editor = monaco.editor.IStandaloneCodeEditor;

/**
 * What every Monaco editor in the room shares, whichever pane it sits in:
 * tell others which file and selection you are in (only from the pane you
 * last used), draw their carets and scrollbar marks, feed the status bar and
 * register our chords (Ctrl+K Z…), and show the room's breakpoints. Returns a refresh for
 * after theme changes.
 */
export function wireEditor(editor: Editor, role: PaneRole, provider: HocuspocusProvider) {
  const awareness = provider.awareness!;
  const doc = provider.document;
  liveEditors.add(editor);
  const unregister = registerPane(role, editor);
  const cursors = attachRemoteCursors(editor, doc, awareness);
  const breakpoints = attachBreakpoints(editor, doc);
  const roomId = parseDocName(provider.configuration.name)?.roomId;
  const tours = roomId ? attachTourMarks(editor, roomId, doc) : null;

  const announceFile = (source: Editor | null) =>
    provider.setAwarenessField("activeFileId", modelOwner(source?.getModel() ?? null)?.fileId ?? null);
  const publishSelection = () => {
    if (!isActiveEditor(editor)) return;
    const model = editor.getModel();
    const owner = modelOwner(model);
    const selection = editor.getSelection();
    if (!model || !owner || !selection) return;
    const at = (line: number, column: number) =>
      Y.createRelativePositionFromTypeIndex(owner.ytext, model.getOffsetAt({ lineNumber: line, column }));
    awareness.setLocalStateField("selection", {
      anchor: at(selection.selectionStartLineNumber, selection.selectionStartColumn),
      head: at(selection.positionLineNumber, selection.positionColumn),
    });
  };
  // The first line in view, for whoever follows you (present.ts): a position in the file's text, so it holds while others edit above.
  let viewportTimer: ReturnType<typeof setTimeout> | undefined;
  const publishViewport = () => {
    clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      if (!isActiveEditor(editor)) return;
      const model = editor.getModel();
      const owner = modelOwner(model);
      const line = editor.getVisibleRanges()[0]?.startLineNumber;
      if (!model || !owner || !line) return;
      awareness.setLocalStateField("viewport", {
        fileId: owner.fileId,
        top: Y.createRelativePositionFromTypeIndex(owner.ytext, model.getOffsetAt({ lineNumber: line, column: 1 })),
      });
    }, 80);
  };
  const refreshInfo = () => {
    if (isActiveEditor(editor)) useEditorInfo.setState({ info: readInfo(editor) });
  };

  const listeners = [
    editor.onDidFocusEditorText(() => {
      setActiveEditor(editor);
      announceFile(editor);
      publishSelection();
      publishViewport();
    }),
    editor.onDidScrollChange(publishViewport),
    editor.onDidChangeModel(() => {
      if (isActiveEditor(editor)) announceFile(editor);
      publishSelection();
      publishViewport();
      refreshInfo();
      // A search result opening this file: select the match once the file's saved place is restored.
      if (role === "primary") queueMicrotask(() => applyPendingReveal(editor));
    }),
    editor.onDidChangeCursorSelection(() => {
      publishSelection();
      refreshInfo();
    }),
    editor.onDidChangeModelOptions(refreshInfo),
    editor.onDidChangeModelLanguage(refreshInfo),
  ];

  // Our chords (Ctrl+K Z, Ctrl+K V…), kept up with your shortcuts: Monaco owns chords in here.
  listeners.push(bindEditorChords(editor));
  listeners.push(
    editor.addAction({
      id: "cc.drawDiagram",
      label: "Draw a diagram with the AI…",
      precondition: "editorHasSelection",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 5,
      run: () => {
        setActiveEditor(editor);
        useEditorUi.getState().open({ kind: "aiDiagram" });
      },
    }),
  );

  return {
    refreshMarks: cursors.refresh,
    dispose: () => {
      const wasActive = getActiveEditor() === editor;
      clearTimeout(viewportTimer);
      listeners.forEach((l) => l.dispose());
      cursors.dispose();
      breakpoints.dispose();
      tours?.dispose();
      liveEditors.delete(editor);
      unregister();
      // Closing the pane you were in puts you back in the main editor, and so does your presence.
      if (wasActive) announceFile(getPrimaryEditor());
    },
  };
}
