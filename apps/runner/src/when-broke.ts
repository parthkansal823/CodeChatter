/**
 * "When did it break?": finds the edit after which a command stopped working, by trying
 * the room's earlier versions, halving what's left each time (as git bisect does, but on
 * the live edits, so nobody needs to have committed anything).
 *  - `momentsOf` groups the saved edits into moments: one person's edits with no long pause.
 *  - `Versions` rebuilds the files as they were after a moment.
 *  - `findBreak` picks which moments to try. It knows nothing of containers, so it's tested alone.
 */
import { createHash } from "node:crypto";

import { flatten, listTree, maps, textOf, blobOf, type BlobRef } from "@codechatter/workspace-model";
import * as Y from "yjs";

/** One saved edit of the files document, oldest first. */
export type SavedEdit = { seq: number; at: number; userId: string | null; update: Uint8Array };

/** One person's edits in a row. `last` is the index of its last edit. */
export type Moment = { userId: string | null; from: number; to: number; last: number };

/** A pause this long starts a new moment. Halving makes many moments cheap, so they're short: long enough that few end halfway through a word. */
export const PAUSE_MS = 10_000;
/** Someone typing without a pause still gets a new moment this often. */
export const LONGEST_MS = 2 * 60_000;

export function momentsOf(edits: SavedEdit[]): Moment[] {
  const moments: Moment[] = [];
  for (const [index, edit] of edits.entries()) {
    const open = moments.at(-1);
    // Edits saved without a name (a catch-up save) belong with whoever was editing.
    const same = open && (edit.userId === null || edit.userId === open.userId);
    if (same && edit.at - open.to <= PAUSE_MS && edit.at - open.from <= LONGEST_MS) {
      open.to = edit.at;
      open.last = index;
    } else {
      moments.push({ userId: edit.userId, from: edit.at, to: edit.at, last: index });
    }
  }
  return moments;
}

export type VersionFile = { path: string; text: string } | { path: string; blob: BlobRef };

/** The files after any moment. The base is the state before the first edit (a checkpoint's), or null for none. */
export class Versions {
  constructor(
    private readonly base: Uint8Array | null,
    private readonly edits: SavedEdit[],
    readonly moments: Moment[],
  ) {}

  /** -1 is the base, before every moment. */
  files(moment: number): VersionFile[] {
    const doc = new Y.Doc();
    try {
      const last = moment < 0 ? -1 : this.moments[moment]!.last;
      Y.transact(doc, () => {
        if (this.base) Y.applyUpdate(doc, this.base);
        for (let index = 0; index <= last; index++) Y.applyUpdate(doc, this.edits[index]!.update);
      });
      maps(doc);
      const files: VersionFile[] = [];
      for (const node of flatten(listTree(doc))) {
        if (node.kind !== "file") continue;
        const blob = blobOf(doc, node.id);
        files.push(blob ? { path: node.path, blob } : { path: node.path, text: textOf(doc, node.id)?.toString() ?? "" });
      }
      return files.sort((a, b) => (a.path < b.path ? -1 : 1));
    } finally {
      doc.destroy();
    }
  }
}

/** The same for two versions with the same files, so one that changed nothing isn't run again. */
export function fingerprint(files: VersionFile[]): string {
  const hash = createHash("sha256");
  for (const file of files) hash.update(JSON.stringify(file));
  return hash.digest("hex");
}

/** How a version did. "skip": it couldn't be tried (it ran out of time, or its files couldn't be read). */
export type Outcome = "pass" | "fail" | "skip";

export type BreakResult =
  /** It works at `good` and fails at `bad`. Between them, only versions that couldn't be tried. */
  | { kind: "found"; good: number; bad: number }
  | { kind: "works-now" }
  /** None of the versions tried works, back to the oldest: it never did, or it broke before the history we have. */
  | { kind: "always-failed" }
  /** The same version passed once and failed once. */
  | { kind: "flaky"; at: number }
  | { kind: "cannot-run"; at: number }
  | { kind: "stopped" };

/**
 * Find neighbouring versions, the first working and the second failing, between `first` and `last`.
 * It looks back from now, twice as far each time, for one that works: the oldest version is often
 * from before the project could run at all. Then it halves what's between.
 * Each side of the answer is run a second time: a test that passes only sometimes would blame anyone.
 */
export async function findBreak(
  first: number,
  last: number,
  run: (version: number) => Promise<Outcome>,
  stopped: () => boolean = () => false,
): Promise<BreakResult> {
  const now = await run(last);
  if (stopped()) return { kind: "stopped" };
  if (now === "pass") return { kind: "works-now" };
  if (now === "skip") return { kind: "cannot-run", at: last };
  let good: number | null = null;
  let bad = last;
  const skipped = new Set<number>();
  for (let back = 1; good === null; back *= 2) {
    const at = Math.max(first, last - back);
    if (at === last) return { kind: "always-failed" };
    const outcome = await run(at);
    if (stopped()) return { kind: "stopped" };
    if (outcome === "pass") good = at;
    else if (outcome === "fail") bad = at;
    else skipped.add(at);
    if (good === null && at === first) return { kind: "always-failed" };
  }
  for (;;) {
    const next = middle(good, bad, skipped);
    if (next === null) break;
    const outcome = await run(next);
    if (stopped()) return { kind: "stopped" };
    if (outcome === "skip") skipped.add(next);
    else if (outcome === "pass") good = next;
    else bad = next;
  }
  for (const [version, expected] of [[good, "pass"], [bad, "fail"]] as const) {
    const again = await run(version);
    if (stopped()) return { kind: "stopped" };
    if (again !== expected) return { kind: "flaky", at: version };
  }
  return { kind: "found", good, bad };
}

/** The version nearest the middle that hasn't been skipped, or null when none is left. */
function middle(good: number, bad: number, skipped: Set<number>): number | null {
  const centre = Math.floor((good + bad) / 2);
  for (let away = 0; away <= bad - good; away++) {
    for (const version of [centre - away, centre + away]) {
      if (version > good && version < bad && !skipped.has(version)) return version;
    }
  }
  return null;
}
