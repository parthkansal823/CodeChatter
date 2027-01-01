/**
 * Letting an agent of your own into your rooms: n8n's Nod, or anything else that speaks MCP. A token says which rooms and how much it
 * may do; it can never do more than its person can. And what the API asks the runner to do with a room's files for it.
 */
import { z } from "zod";

import { BlobRef } from "./blobs.js";

/** Each includes the ones before it. */
export const AGENT_ACCESS = ["read", "edit", "run"] as const;
export type AgentAccess = (typeof AGENT_ACCESS)[number];
export const agentMay = (has: AgentAccess, needs: AgentAccess): boolean => AGENT_ACCESS.indexOf(has) >= AGENT_ACCESS.indexOf(needs);

export const AGENT_TOKEN_PREFIX = "ccagent_";
export const AGENT_LIMITS = { tokens: 20, nameChars: 60, rooms: 50, readChars: 60_000, writeChars: 400_000, files: 2_000, filesAtOnce: 200, answerChars: 1_000_000, matches: 100, commandChars: 8_000, commandSeconds: 120, commandsAtOnce: 3, outputChars: 30_000, liveChars: 5_000_000, chatChars: 4_000, messages: 50 } as const;

export const CreateAgentToken = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the agent this is for.")
    .max(AGENT_LIMITS.nameChars)
    // It's shown in the chat before what the agent says: one line, with nothing hidden in it.
    .refine((name) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name), "Use only letters, numbers and ordinary signs in the name."),
  access: z.enum(AGENT_ACCESS).default("read"),
  /** Null for every room you're in, now or later. */
  rooms: z.array(z.string().regex(/^[A-Z0-9]{6}$/)).min(1, "Choose at least one room.").max(AGENT_LIMITS.rooms).nullable().default(null),
  days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(90),
});
export type CreateAgentToken = z.infer<typeof CreateAgentToken>;

export type AgentTokenView = { id: string; name: string; access: AgentAccess; rooms: string[] | null; createdAt: string; expiresAt: string; lastUsedAt: string | null };
/** The token itself is told once, when it's made: only its hash is kept. */
export type CreatedAgentToken = { token: string; agent: AgentTokenView };

/**
 * A path in the room: no way out of it, and none that isn't what it seems. Names with one / between them, none of them . or .., and it may start
 * with / or ./ and end with /. As a pattern, so the API's description says it too.
 */
// eslint-disable-next-line no-control-regex
const ROOM_PATH = /^(?:\.?\/+)?(?!\.{1,2}(?:\/|$))[^/\\\u0000-\u001f]+(?:\/(?!\.{1,2}(?:\/|$))[^/\\\u0000-\u001f]+)*\/*$/;
export const RoomPath = z
  .string()
  .min(1, "A path is needed.")
  .max(500)
  .regex(ROOM_PATH, "That isn't a path in the room.")
  .transform((path) => path.replace(/^\.?\/+/, "").replace(/\/+$/, ""));

/** For words that mustn't be only spaces: `trim().min(1)` checks it, and this puts it in the API's description. */
export const SOME_TEXT = { pattern: "\\S" };

/** A file as it was when someone last saw it: the SHA-256 of its text, or null for "it wasn't there". A change that says so is refused if the file isn't like that now. */
const Was = z.string().regex(/^[0-9a-f]{64}$/, "isn't a file's version").nullable().optional();
const Content = z.string().max(AGENT_LIMITS.writeChars, "That's too long for one file.");

/** Several files at once, for a program that syncs a folder (/api/v1): all of the change, or none of it. */
export const ReadFiles = z.object({ paths: z.array(RoomPath).min(1).max(AGENT_LIMITS.filesAtOnce) });
export type ReadFiles = z.input<typeof ReadFiles>;
export const ChangeFiles = z
  .object({
    write: z.array(z.object({ path: RoomPath, content: Content, was: Was })).max(AGENT_LIMITS.filesAtOnce).default([]),
    remove: z.array(z.object({ path: RoomPath, was: Was })).max(AGENT_LIMITS.filesAtOnce).default([]),
  })
  .refine(({ write, remove }) => write.length + remove.length > 0, "Say what to change.")
  .refine(({ write, remove }) => new Set([...write, ...remove].map(({ path }) => path)).size === write.length + remove.length, "The same file is there twice.")
  // The first of those, for the API's description. The second can only be said in words.
  .meta({ description: "At least one file, and none of them twice.", anyOf: [{ required: ["write"], properties: { write: { minItems: 1 } } }, { required: ["remove"], properties: { remove: { minItems: 1 } } }] });
export type ChangeFiles = z.input<typeof ChangeFiles>;

/** One file as its bytes (PUT /api/v1/rooms/…/file). `was` as above, with "none" for "it wasn't there", as an address can't say null. */
export const PutFile = z.object({ path: RoomPath, was: z.string().regex(/^(?:[0-9a-f]{64}|none)$/, "isn't a file's version, or none").optional() });
export type PutFile = z.input<typeof PutFile>;

export const RoomFilesInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list"), details: z.boolean().default(false) }),
  z.object({ op: z.literal("readMany"), ...ReadFiles.shape }),
  // `stored`: binary files whose bytes the API has put in the object store already. Nobody outside can say so: ChangeFiles hasn't it.
  z.object({ op: z.literal("change"), ...ChangeFiles.shape, stored: z.array(z.object({ path: RoomPath, blob: BlobRef, was: Was })).max(AGENT_LIMITS.filesAtOnce).default([]) }),
  z.object({ op: z.literal("read"), path: RoomPath, line: z.number().int().min(1).default(1), lines: z.number().int().min(1).max(5000).default(1000) }),
  z.object({ op: z.literal("search"), query: z.string().min(1, "Say what to look for.").max(500), matchCase: z.boolean().default(false) }),
  z.object({ op: z.literal("write"), path: RoomPath, content: z.string().max(AGENT_LIMITS.writeChars, "That's too long for one file.") }),
  z.object({ op: z.literal("edit"), path: RoomPath, oldText: z.string().min(1, "Say which text to replace.").max(AGENT_LIMITS.writeChars), newText: z.string().max(AGENT_LIMITS.writeChars), all: z.boolean().default(false) }),
  z.object({ op: z.literal("delete"), path: RoomPath }),
  // The API's own, for an organisation's export: every file in full, a page at a time. No agent's tool asks for it.
  // Or only the files that hold secrets, to know what to keep from an AI.
  z.object({ op: z.literal("export"), after: z.string().max(20_000).optional(), only: z.literal("private").optional() }),
  z.object({ op: z.literal("command"), command: z.string().trim().min(1, "Say what to run.").max(AGENT_LIMITS.commandChars), folder: RoomPath.optional(), /** Answered with LiveCommandLines, as it prints. */ live: z.boolean().optional() }),
]);
export type RoomFilesInput = z.infer<typeof RoomFilesInput>;
/** What came of it, in words for the agent to read. */
export type RoomFilesOutput = {
  ok: boolean;
  text: string;
  /** Why not, for a program. */
  reason?: "missing" | "conflict" | "busy";
  /** The same answer for a program, for the ops that a program uses. */
  data?: RoomFilesData;
};
/** A command's output as it comes, a line of JSON for each. Empty lines between them only keep the connection open. `cut`: it printed more than was sent. */
export type LiveCommandLine = { type: "output"; text: string } | { type: "end"; exitCode: number | null; timedOut: boolean; cut: boolean };
/** A page of a room's files. `text`, or `blob` (its bytes are in the object store); neither for a text too long to send. `next` asks for the page after. */
export type RoomExportPage = { files: { path: string; size: number; text?: string; blob?: string }[]; next: string | null };
export type RoomFileInfo = { path: string; size: number; version: string; binary?: true };
export type RoomFilesData = {
  list?: { files: RoomFileInfo[]; /** Files past the limit, which aren't in the list. */ more: number };
  read?: { files: { path: string; content: string; version: string }[]; /** Asked for, and not here: gone, binary, or for the next request, as an answer has a size. */ left: { path: string; why: "missing" | "binary" | "next"; /** Of a binary one, as in the list. */ version?: string }[] };
  change?: { versions: Record<string, string> };
  export?: RoomExportPage;
  conflicts?: string[];
  command?: { exitCode: number | null; output: string; timedOut: boolean };
};
