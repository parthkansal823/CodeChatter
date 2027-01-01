/** "When did it break?": the edit after which a command stopped working (runner: when-broke*.ts), and how the search is going. */
import { z } from "zod";

import { WorkspacePath } from "./run.js";

export const WHEN_BROKE_LIMITS = {
  command: 500,
  /** For one version; the person picks up to this. */
  timeoutSeconds: 120,
  /** For the whole search. */
  totalSeconds: 15 * 60,
  edits: 50_000,
  bytes: 24 * 1024 * 1024,
  /** Files shown in the answer, and how much of each side of one. */
  files: 30,
  fileChars: 100_000,
  /** A test's input, and what it should print: as for Run tests (run.ts). */
  testChars: 256 * 1024,
} as const;

/** A file that fails when it's run as Run does, or one of its tests, checked as Run tests does. The runner knows how: what a run shows as its command is only a name for it. */
export const WhenBrokeFile = z.object({
  path: WorkspacePath,
  test: z.object({ input: z.string().max(WHEN_BROKE_LIMITS.testChars), expected: z.string().max(WHEN_BROKE_LIMITS.testChars), timeLimitMs: z.number().int().min(500).max(20_000) }).optional(),
});
export type WhenBrokeFile = z.infer<typeof WhenBrokeFile>;

const oneOfThem = [(input: { command?: string; file?: WhenBrokeFile }) => (input.command === undefined) !== (input.file === undefined), "Say either a command or a file."] as const;

/** What the browser asks for: a command, or a file. */
export const WhenBrokeInput = z
  .object({
    command: z.string().trim().min(1, "Type the command that fails.").max(WHEN_BROKE_LIMITS.command).optional(),
    file: WhenBrokeFile.optional(),
    /** The checkpoint to look back to; without one, as far as the history goes. */
    since: z.uuid().nullish(),
    timeoutSeconds: z.number().int().min(5).max(WHEN_BROKE_LIMITS.timeoutSeconds).default(60),
  })
  .refine(...oneOfThem);
export type WhenBrokeInput = z.infer<typeof WhenBrokeInput>;

/** What the API hands the runner: the edits themselves, as the runner has no database. Bytes are base64. */
export const WhenBrokeRunnerInput = z
  .object({
    command: z.string().min(1).max(WHEN_BROKE_LIMITS.command).optional(),
    file: WhenBrokeFile.optional(),
    timeoutSeconds: z.number().int().min(1).max(WHEN_BROKE_LIMITS.timeoutSeconds),
    base: z.string().nullable(),
    baseAt: z.number().nullable(),
    edits: z.array(z.object({ seq: z.number(), at: z.number(), userId: z.string().nullable(), update: z.string() })).max(WHEN_BROKE_LIMITS.edits),
    names: z.record(z.string(), z.string()),
  })
  .refine(...oneOfThem);
export type WhenBrokeRunnerInput = z.infer<typeof WhenBrokeRunnerInput>;

/** A version of the files. `by` is null for the one the search started from, and for edits nobody's name is on. */
export type WhenBrokeVersion = { from: number; to: number; by: { id: string; name: string } | null };

/** Null: there was no such file. Binary files, and those too long to show, say so instead of their text. */
export type WhenBrokeSide = { text: string } | { note: "binary" | "too-long" } | null;
export type WhenBrokeChange = { path: string; before: WhenBrokeSide; after: WhenBrokeSide };

export type WhenBrokeEvent =
  | { type: "started"; versions: number }
  | { type: "trying"; version: WhenBrokeVersion }
  | { type: "tried"; version: WhenBrokeVersion; outcome: "pass" | "fail" | "skip"; ms: number }
  | {
      type: "found";
      good: WhenBrokeVersion;
      bad: WhenBrokeVersion;
      /** Versions between the two that couldn't be tried: the break may be in any of them. */
      untried: number;
      changes: WhenBrokeChange[];
      /** Changed files past the ones listed. */
      moreChanges: number;
      output: string;
    }
  | { type: "not-found"; reason: "works-now" | "always-failed" | "flaky" | "cannot-run" | "out-of-time"; version: WhenBrokeVersion | null; output: string }
  | { type: "error"; message: string };
