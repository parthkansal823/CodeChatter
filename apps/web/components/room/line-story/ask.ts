"use client";

import { LINE_STORY_LIMITS, type LineStory, type LineStoryReply, type LineStoryRequest } from "@codechatter/contracts";
import { randomId, writtenRanges } from "@codechatter/workspace-model";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect } from "react";
import { toast } from "sonner";

import { getActiveEditor, setActiveEditor } from "@/components/room/editor/active-editor";
import { modelOwner } from "@/components/room/editor/file-models";
import { roomPath } from "@/components/room/editor/room-path";
import { useEditorUi } from "@/components/room/editor/ui-store";
import type { monaco } from "@/components/room/monaco-setup";
import { useRoom } from "@/components/room/room-context";

import { wordsIn, type AskedLines } from "./describe";

type Editor = monaco.editor.IStandaloneCodeEditor;

const MOST = LINE_STORY_LIMITS.lines;

/** "Why is this code here?" about the selected lines, or the one the cursor is on. */
export function askAboutLines(editor: Editor | null = getActiveEditor()): void {
  const model = editor?.getModel();
  const owner = modelOwner(model ?? null);
  const selection = editor?.getSelection();
  if (!editor || !model || !owner || !selection) return void toast.error("Open a file first, and put the cursor on the line.");
  const fromLine = selection.startLineNumber;
  // Ending at column 1 selects none of that line.
  const toLine = selection.endLineNumber > fromLine && selection.endColumn === 1 ? selection.endLineNumber - 1 : selection.endLineNumber;
  if (toLine - fromLine >= MOST) return void toast.error(`Pick ${MOST} lines or fewer.`);
  const from = model.getOffsetAt({ lineNumber: fromLine, column: 1 });
  const to = model.getOffsetAt({ lineNumber: toLine, column: model.getLineMaxColumn(toLine) });
  const text = owner.ytext.toString().slice(from, to);
  if (!text.trim()) return void toast.error("There's nothing on this line. Pick one with code on it.");
  const ranges = writtenRanges(owner.ytext, from, to);
  if (ranges.length > LINE_STORY_LIMITS.ranges) return void toast.error("Too many people's edits in there at once. Pick fewer lines.");
  setActiveEditor(editor);
  const path = roomPath(model.uri);
  if (!path) return;
  useEditorUi.getState().open({ kind: "lineStory", asked: { fileId: owner.fileId, path, fromLine, toLine, text, ranges } });
}

/** Whether you may ask here. In an interview's room only its interviewers may, and collab refuses the rest. */
export function useMayAskAboutLines(): boolean {
  const { room, can } = useRoom();
  return room.kind !== "interview" || can("interview.rubric");
}

/** "Why is this code here?" in an editor's menu. */
export function useLineStoryAction(editor: Editor | null): void {
  const allowed = useMayAskAboutLines();
  useEffect(() => {
    if (!editor || !allowed) return;
    const action = editor.addAction({
      id: "cc.lineStory",
      label: "Why is this code here?",
      contextMenuGroupId: "navigation",
      contextMenuOrder: 6,
      run: () => askAboutLines(editor),
    });
    return () => action.dispose();
  }, [editor, allowed]);
}

/** Collab is still answering this browser's last question (a window closed and opened again): worth asking again. */
export class StillLooking extends Error {}

/** The lines' story, from collab (apps/collab/src/extensions/line-story.ts), over the files document's connection. */
export function requestLineStory(provider: HocuspocusProvider, asked: AskedLines, timeoutMs = 30_000): Promise<LineStory> {
  const request = randomId();
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      provider.off("stateless", onMessage);
    };
    const onMessage = ({ payload }: { payload: string }) => {
      let reply: LineStoryReply;
      try {
        reply = JSON.parse(payload) as LineStoryReply;
      } catch {
        return;
      }
      if (reply.type !== "line-story" || reply.request !== request) return;
      done();
      if (reply.ok) resolve(reply.story);
      else reject(reply.busy ? new StillLooking(reply.error) : new Error(reply.error));
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error("No answer yet. A room with a long history takes a while the first time: try again in a moment."));
    }, timeoutMs);
    provider.on("stateless", onMessage);
    provider.sendStateless(JSON.stringify({ type: "line-story", request, path: asked.path, ranges: asked.ranges, words: wordsIn(asked.path, asked.text) } satisfies LineStoryRequest));
  });
}
