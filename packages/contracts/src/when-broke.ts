/** "When did it break?": the edit after which a command stopped working (runner: when-broke*.ts), and how the search is going. */
import { z } from "zod";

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
} as const;

/** What the browser asks for. */
export const WhenBrokeInput = z.object({
  command: z.string().trim().min(1, "Type the command that fails.").max(WHEN_BROKE_LIMITS.command),
  /** The checkpoint to look back to; without one, as far as the history goes. */
  since: z.uuid().nullish(),
  timeoutSeconds: z.number().int().min(5).max(WHEN_BROKE_LIMITS.timeoutSeconds).default(60),
});
export type WhenBrokeInput = z.infer<typeof WhenBrokeInput>;

/** What the API hands the runner: the edits themselves, as the runner has no database. Bytes are base64. */
export const WhenBrokeRunnerInput = z.object({
  command: z.string().min(1).max(WHEN_BROKE_LIMITS.command),
  timeoutSeconds: z.number().int().min(1).max(WHEN_BROKE_LIMITS.timeoutSeconds),
  base: z.string().nullable(),
  baseAt: z.number().nullable(),
  edits: z.array(z.object({ seq: z.number(), at: z.number(), userId: z.string().nullable(), update: z.string() })).max(WHEN_BROKE_LIMITS.edits),
  names: z.record(z.string(), z.string()),
});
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
