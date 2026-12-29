/**
 * A page of a room that anyone with its link can read (Docs, Share). Collab reads the page itself and gives only what's below: no comments, no ids of people
 * or blocks, and nothing it doesn't know. The API hides what looks like a key, and the web app draws it.
 */
import { z } from "zod";

import { RoomCode } from "./rooms.js";
import { redactSecrets } from "./secrets.js";
import { redactSvg } from "./svg-secrets.js";

export type PublishedText =
  | { text: string; bold?: true; italic?: true; strike?: true; code?: true; href?: string }
  | { tex: string }
  /** The name of a page or a file of the room. It leads nowhere here. */
  | { mention: string }
  | { newLine: true };

export type PublishedCell = { heading: boolean; columns: number; rows: number; blocks: PublishedBlock[] };
export type PublishedBlock =
  | { kind: "paragraph"; content: PublishedText[] }
  | { kind: "heading"; level: 1 | 2 | 3; content: PublishedText[] }
  | { kind: "quote"; blocks: PublishedBlock[] }
  | { kind: "callout"; warning: boolean; blocks: PublishedBlock[] }
  | { kind: "toggle"; summary: PublishedText[]; blocks: PublishedBlock[] }
  | { kind: "bullets"; items: PublishedBlock[][] }
  | { kind: "numbers"; start: number; items: PublishedBlock[][] }
  | { kind: "tasks"; items: { done: boolean; blocks: PublishedBlock[] }[] }
  | { kind: "code"; language: string; code: string }
  | { kind: "maths"; tex: string }
  /** `file` is what the picture's bytes hash to, for its address; `svg` is the drawing itself, as SVGs are text in a room. */
  | { kind: "picture"; file: string | null; svg: string | null; alt: string; width: number | null }
  | { kind: "table"; rows: PublishedCell[][] }
  | { kind: "line" };

export type PublishedPage = { title: string; icon: string; updatedAt: number; blocks: PublishedBlock[] };

export const PageLink = z.object({
  roomId: RoomCode,
  pageId: z.string().regex(/^[\w-]{1,64}$/),
  token: z.string().regex(/^[0-9a-f]{32}$/),
});
export type PageLink = z.infer<typeof PageLink>;

/** What a token for collab's own route is about. */
export const publishedSubject = (roomId: string, pageId: string) => `published:${roomId}:${pageId}`;

/** The pictures on the page that are files of the room: the only files its link opens. */
export function publishedFiles(blocks: readonly PublishedBlock[]): Set<string> {
  const found = new Set<string>();
  const walk = (some: readonly PublishedBlock[]): void => {
    for (const block of some) {
      if (block.kind === "picture" && block.file) found.add(block.file);
      if ("blocks" in block) walk(block.blocks);
      if (block.kind === "bullets" || block.kind === "numbers") block.items.forEach(walk);
      if (block.kind === "tasks") block.items.forEach((item) => walk(item.blocks));
      if (block.kind === "table") block.rows.forEach((row) => row.forEach((cell) => walk(cell.blocks)));
    }
  };
  walk(blocks);
  return found;
}

/** The page with whatever looks like a key or a password taken out of its words, its code, its links and its drawings. */
export function withoutSecrets(page: PublishedPage): PublishedPage {
  const clean = <T>(value: T, name?: string): T => {
    if (typeof value === "string") return (name === "file" || name === "kind" ? value : name === "svg" ? redactSvg(value) : redactSecrets(value)) as T;
    if (Array.isArray(value)) return value.map((one) => clean(one)) as T;
    if (value === null || typeof value !== "object") return value;
    const cleaned = Object.fromEntries(Object.entries(value).map(([key, one]) => [key, clean(one, key)]));
    // Half an address goes somewhere else.
    if ("href" in value && cleaned.href !== value.href) delete cleaned.href;
    return cleaned as T;
  };
  return clean(page);
}
