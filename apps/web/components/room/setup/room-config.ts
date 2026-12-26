/** `.codechatter/room.json` from the web: how a room starts and runs its files, read and changed in the live document like any other file. */
import { howToRun, ROOM_CONFIG_PATH, RoomConfig } from "@codechatter/contracts";
import { createFileAtPath, findByPath, setText, textOf } from "@codechatter/workspace-model";
import { useCallback, useSyncExternalStore } from "react";
import type * as Y from "yjs";

type Raw = { exists: boolean; json: Record<string, unknown> | null };

function rawConfig(doc: Y.Doc): Raw {
  const node = findByPath(doc, ROOM_CONFIG_PATH);
  if (node?.kind !== "file") return { exists: false, json: {} };
  try {
    const json: unknown = JSON.parse(textOf(doc, node.id)?.toString() || "{}");
    return { exists: true, json: json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null };
  } catch {
    return { exists: true, json: null };
  }
}

/** The room's settings; null when it has none, or none that can be read. */
export function readRoomConfig(doc: Y.Doc): RoomConfig | null {
  const { exists, json } = rawConfig(doc);
  const parsed = exists && json ? RoomConfig.safeParse(json) : null;
  return parsed?.success ? parsed.data : null;
}

/** Whether Run knows what to do with a file: a language, its #! line, or the room's own command for it. */
export function canRunFile(doc: Y.Doc, file: { id: string; path: string } | null | undefined): boolean {
  if (!file) return false;
  // Most files are settled by their name; only the rest need the room's settings and their first line read.
  return Boolean(howToRun(file.path) ?? howToRun(file.path, readRoomConfig(doc), textOf(doc, file.id)?.toString().slice(0, 300) ?? ""));
}

/** The same, live: a first line typed or a command saved, by anyone, changes the Run button at once. */
export function useCanRun(doc: Y.Doc, file: { id: string; path: string } | null | undefined): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      doc.on("update", onChange);
      return () => doc.off("update", onChange);
    },
    [doc],
  );
  const read = () => canRunFile(doc, file);
  return useSyncExternalStore(subscribe, read, () => false);
}

/**
 * Change some of the settings and leave the rest, whatever else the file holds, as it was. An undefined or
 * empty value is taken out. Returns why it couldn't, or null.
 */
export function updateRoomConfig(doc: Y.Doc, change: Partial<RoomConfig>, userId: string): string | null {
  const { json } = rawConfig(doc);
  if (!json) return `${ROOM_CONFIG_PATH} isn't valid JSON. Fix it first, so nothing in it is lost.`;
  const next = { ...json };
  for (const [key, value] of Object.entries(change)) {
    const empty = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    if (empty) delete next[key];
    else next[key] = value;
  }
  const parsed = RoomConfig.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const [field, item] = issue?.path ?? [];
    // Name the value itself, not its place in the file: "--rm", not tools.0.
    const value = field === "tools" && typeof item === "number" ? change.tools?.[item] : field;
    return `"${String(value ?? "")}" ${issue?.message ?? "isn't valid"}`;
  }
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const node = findByPath(doc, ROOM_CONFIG_PATH);
  const current = node?.kind === "file" ? textOf(doc, node.id) : undefined;
  if (current) doc.transact(() => setText(current, text), userId);
  else createFileAtPath(doc, ROOM_CONFIG_PATH, text, userId);
  return null;
}

/** "julia, go=1.22" as a list, and back. */
export const toolsIn = (text: string): string[] => [...new Set(text.split(/[\s,]+/).filter(Boolean))];
