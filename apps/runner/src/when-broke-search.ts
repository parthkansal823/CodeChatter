/**
 * One search for "When did it break?": the versions worth trying, each tried once in the box
 * (when-broke-box.ts), and the answer with what changed. Says how it's going as it goes.
 */
import { WHEN_BROKE_LIMITS, type WhenBrokeChange, type WhenBrokeEvent, type WhenBrokeRunnerInput, type WhenBrokeSide, type WhenBrokeVersion } from "@codechatter/contracts";

import type { BoxFile } from "./judge-box.js";
import type { Tried } from "./when-broke-box.js";
import { findBreak, fingerprint, momentsOf, Versions, type VersionFile } from "./when-broke.js";

export type SearchDeps = {
  open: () => Promise<{ run: (files: BoxFile[], command: string, timeoutSeconds: number) => Promise<Tried>; close: () => Promise<void> }>;
  /** A binary file's bytes, or null when they're no longer stored. */
  blob: (sha256: string) => Promise<Buffer | null>;
  signal: AbortSignal;
  now?: () => number;
};

const side = (file: VersionFile | undefined): WhenBrokeSide => {
  if (!file) return null;
  if ("blob" in file) return { note: "binary" };
  return file.text.length > WHEN_BROKE_LIMITS.fileChars ? { note: "too-long" } : { text: file.text };
};

/** Files that differ between two versions. A renamed file is one gone and one new. */
export function changesBetween(before: VersionFile[], after: VersionFile[]): WhenBrokeChange[] {
  const was = new Map(before.map((file) => [file.path, file]));
  const is = new Map(after.map((file) => [file.path, file]));
  return [...new Set([...was.keys(), ...is.keys()])]
    .sort()
    .filter((path) => JSON.stringify(was.get(path)) !== JSON.stringify(is.get(path)))
    .map((path) => ({ path, before: side(was.get(path)), after: side(is.get(path)) }));
}

export async function searchBreak(input: WhenBrokeRunnerInput, deps: SearchDeps, say: (event: WhenBrokeEvent) => void): Promise<void> {
  const now = deps.now ?? Date.now;
  const until = now() + WHEN_BROKE_LIMITS.totalSeconds * 1000;
  const edits = input.edits.map((edit) => ({ ...edit, update: new Uint8Array(Buffer.from(edit.update, "base64")) }));
  const all = new Versions(input.base === null ? null : new Uint8Array(Buffer.from(input.base, "base64")), edits, momentsOf(edits));

  // Without a base, the first moment is the oldest version there is: before it, the room had no files.
  const first = input.base === null ? 0 : -1;
  if (all.moments.length + (first === -1 ? 1 : 0) === 0) return say({ type: "error", message: "This room has no edits to look through yet." });
  const last = all.moments.length - 1;
  const about = (moment: number): WhenBrokeVersion => {
    if (moment < 0) return { from: input.baseAt ?? 0, to: input.baseAt ?? 0, by: null };
    const { from, to, userId } = all.moments[moment]!;
    return { from, to, by: userId === null ? null : { id: userId, name: input.names[userId] ?? "Someone who has left" } };
  };
  say({ type: "started", versions: last - first + 1 });

  const box = await deps.open();
  try {
    /** By the files' fingerprint: a version with the same files as one tried needs no second run, unless it's to check for luck. */
    const known = new Map<string, Tried>();
    const checked = new Set<number>();
    const outputs = new Map<number, string>();
    const stopped = () => deps.signal.aborted || now() > until;

    const result = await findBreak(
      first,
      last,
      async (moment) => {
        const files = all.files(moment);
        const print = fingerprint(files);
        const before = checked.has(moment) ? undefined : known.get(print);
        checked.add(moment);
        if (before) {
          outputs.set(moment, before.output);
          return before.outcome;
        }
        say({ type: "trying", version: about(moment) });
        const contents: BoxFile[] = [];
        for (const file of files) {
          const data = "text" in file ? Buffer.from(file.text, "utf8") : await deps.blob(file.blob.sha256);
          if (data) contents.push({ path: file.path, data });
        }
        const tried = await box.run(contents, input.command, Math.max(1, Math.min(input.timeoutSeconds, Math.ceil((until - now()) / 1000))));
        known.set(print, tried);
        outputs.set(moment, tried.output);
        if (!stopped()) say({ type: "tried", version: about(moment), outcome: tried.outcome, ms: tried.ms });
        return tried.outcome;
      },
      stopped,
    );

    if (result.kind === "stopped") {
      if (!deps.signal.aborted) say({ type: "not-found", reason: "out-of-time", version: null, output: "" });
      return;
    }
    if (result.kind !== "found") {
      const at = "at" in result ? result.at : last;
      return say({ type: "not-found", reason: result.kind, version: about(at), output: outputs.get(at) ?? "" });
    }
    const changes = changesBetween(all.files(result.good), all.files(result.bad));
    say({
      type: "found",
      good: about(result.good),
      bad: about(result.bad),
      untried: result.bad - result.good - 1,
      changes: changes.slice(0, WHEN_BROKE_LIMITS.files),
      moreChanges: Math.max(0, changes.length - WHEN_BROKE_LIMITS.files),
      output: outputs.get(result.bad) ?? "",
    });
  } finally {
    await box.close();
  }
}
