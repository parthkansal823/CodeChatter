import { z } from "zod";

import type { CheckpointKind } from "./history.js";

/**
 * "Why is this code here?": who wrote the selected lines and when, from the room's own saved
 * edits, with what was said in chat around then and the checkpoint from just before. The
 * browser names the characters by their Yjs ids (writtenRanges in workspace-model) in a
 * stateless message on the files document's connection; collab, which has the edits, answers
 * that connection.
 */
export const LINE_STORY_LIMITS = { lines: 200, ranges: 2000, words: 12, moments: 20 } as const;

const count = z.number().int().nonnegative();

export const LineStoryRequest = z.object({
  type: z.literal("line-story"),
  /** The asker's own id for the request, echoed in the answer. */
  request: z.string().min(1).max(64),
  /** The file's path now. */
  path: z.string().min(1).max(1024),
  /** The characters asked about, in order: who made them (a Yjs client), from which of theirs, how many. */
  ranges: z.array(z.tuple([count, count, count.min(1)])).min(1).max(LINE_STORY_LIMITS.ranges),
  /** The file's name and names in the code: chat that mentions one is about these lines. */
  words: z.array(z.string().min(3).max(80)).max(LINE_STORY_LIMITS.words).default([]),
});
export type LineStoryRequest = z.input<typeof LineStoryRequest>;

/** The browser telling collab which characters an AI wrote, when someone accepts its change. There's no answer. */
export const AiEditNote = z.object({ type: z.literal("ai-edit"), client: count, clock: count, length: count.min(1) });
export type AiEditNote = z.infer<typeof AiEditNote>;

export type LineStoryMessage = {
  id: string;
  by: string;
  at: number;
  text: string;
  /** It mentions the file or a name in the code; the others were only said around then. */
  about: boolean;
};

/** One person's (or a program's) writing of some of the characters, without a long pause in it. */
export type LineStoryMoment = {
  /** "start": there when the room was made. "program": something in the sandbox wrote it. "unknown": nothing says who. */
  kind: "person" | "start" | "program" | "unknown";
  /** Whose; null for a deleted account, and when it wasn't a person. */
  by: { id: string; name: string; image: string | null } | null;
  from: number;
  to: number;
  /** An AI wrote it, and they accepted it. */
  withAi: boolean;
  /** Which characters: [index in the asked ranges, from which character of it, how many]. */
  wrote: Array<[range: number, from: number, length: number]>;
  /** The files as they were before it. */
  before: { id: string; kind: CheckpointKind; label: string | null; at: number } | null;
  chat: LineStoryMessage[];
};

export type LineStory = {
  /** Oldest first. */
  moments: LineStoryMoment[];
  /** Moments left out of a long story (they come after the first one). */
  omitted: number;
  /** The room's first commit to GitHub after the last of them. */
  commit: { by: string | null; at: number; branch: string; commit: string } | null;
};

export type LineStoryReply =
  | { type: "line-story"; request: string; ok: true; story: LineStory }
  /** `busy`: this browser's last question isn't answered yet, so ask again in a moment. */
  | { type: "line-story"; request: string; ok: false; error: string; busy?: true };
