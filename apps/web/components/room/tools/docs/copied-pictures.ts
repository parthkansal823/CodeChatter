/**
 * A page's picture is a file of its room, so one that's pasted into another room has to come along. Which room it's from is kept in this browser, not in
 * what's copied: that goes to other programs too, and a room's code can be enough to join it.
 */
import type { PageImage } from "@codechatter/workspace-model/docs/images";
import { useSyncExternalStore } from "react";

export type CopiedPicture = {
  room: string;
  /** Its bytes now: the file may have changed since it was put on the page. */
  sha256: string | null;
  /** An SVG is text in the room, and what's stored of it is as it was when it was put on the page. */
  svg: string | null;
  at: number;
};

const KEY = "cc-copied-pictures";
const MOST = 60;
const MOST_SVG = 100_000;
const KEEP_MS = 24 * 3600 * 1000;
const nameOf = ({ fileId, sha256 }: Pick<PageImage, "fileId" | "sha256">) => `${fileId ?? ""}:${sha256 ?? ""}`;

function kept(now: number): Record<string, CopiedPicture> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!list || typeof list !== "object") return {};
    return Object.fromEntries(Object.entries(list as Record<string, CopiedPicture>).filter(([, each]) => typeof each?.room === "string" && now - each.at < KEEP_MS));
  } catch {
    return {};
  }
}

/** Pictures copied or cut from a page of this room. */
export function rememberPictures(room: string, pictures: Array<{ image: PageImage; sha256: string | null; svg: string | null }>, now = Date.now()): void {
  if (pictures.length === 0) return;
  const list = kept(now);
  for (const { image, sha256, svg } of pictures) {
    const name = nameOf(image);
    // The newest are last.
    delete list[name];
    list[name] = { room, sha256, svg: svg !== null && svg.length <= MOST_SVG ? svg : null, at: now };
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(list).slice(-MOST))));
  } catch {
    // Storage blocked or full: pasted in another room, the picture says it isn't there.
  }
}

export const copiedFrom = (image: Pick<PageImage, "fileId" | "sha256">, now = Date.now()): CopiedPicture | null => kept(now)[nameOf(image)] ?? null;

// Those on their way from another room now, so that they don't say they're missing.
let coming: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
export function setComing(images: PageImage[], on: boolean): void {
  const next = new Set(coming);
  for (const image of images) {
    if (on) next.add(nameOf(image));
    else next.delete(nameOf(image));
  }
  coming = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export function useComing(image: PageImage): boolean {
  return useSyncExternalStore(subscribe, () => coming.has(nameOf(image)), () => false);
}
