/**
 * What a page in the room's browser says of itself (apps/api/src/preview/preview-bridge.ts), checked before anything is drawn from it. The page is whatever
 * someone in the room wrote, or a repository brought in: a message of another shape would otherwise take the whole room's screen down with it.
 */
import { z } from "zod";

import type { DomNode, PageStorage, Vitals } from "./devtools-panels";
import type { PageSeo } from "./seo";
import type { InspectedElement } from "./source-map";

const text = z.string();
const maybe = text.nullable();
const count = z.number();
const pairs = z.array(z.tuple([text, text]));
const texts = z.record(text, text);

const Seo = z.object({
  url: text,
  title: text,
  description: maybe,
  canonical: maybe,
  robots: maybe,
  lang: maybe,
  viewport: maybe,
  charset: text,
  favicon: maybe,
  headings: z.array(z.object({ level: count, text })),
  images: z.object({ total: count, withoutAlt: z.array(text) }),
  links: z.object({ total: count, nofollow: count, withoutText: count, external: count }),
  openGraph: texts,
  twitter: texts,
  jsonLd: z.array(text),
  words: count,
});
const Storage = z.object({ local: pairs, session: pairs, cookies: pairs });
const some = count.optional();
const Measured = z.object({ lcp: some, lcpElement: maybe.optional(), cls: some, inp: some, interactions: some, fcp: some, ttfb: some, longTasks: some, longestTask: some });
const Element = z.object({
  tag: text,
  id: maybe,
  classes: z.array(text),
  text,
  selector: text,
  size: z.object({ width: count, height: count }),
  styles: texts,
  attributes: pairs,
  page: text,
  // Read from what a build left on the element, so a part that isn't as expected is left out rather than all of it.
  source: z
    .object({ framework: maybe.optional().catch(null), component: maybe.optional().catch(null), file: text.optional().catch(undefined), line: some.catch(undefined), column: some.catch(undefined) })
    .nullable()
    .catch(null),
});
const Node = z.object({ tag: text, id: maybe, classes: z.array(text), text, children: z.array(z.unknown()) });
/** Deeper than the bridge goes. */
const MOST_DEEP = 60;

const taken = <T>(schema: z.ZodType<T>, said: unknown): T | null => schema.safeParse(said).data ?? null;

export const seoOf = (said: unknown): PageSeo | null => taken(Seo, said);
export const storageOf = (said: unknown): PageStorage | null => taken(Storage, said);
export const vitalsOf = (said: unknown): Vitals | null => taken(Measured, said) as Vitals | null;
export const elementOf = (said: unknown): InspectedElement | null => taken(Element, said) as InspectedElement | null;

function nodeOf(said: unknown, depth: number): DomNode | null {
  const node = depth < MOST_DEEP ? taken(Node, said) : null;
  return node && { ...node, children: node.children.flatMap((child) => nodeOf(child, depth + 1) ?? []) };
}

export function domOf(said: unknown): { root: DomNode; cut: boolean } | null {
  const { root, cut } = (said ?? {}) as { root?: unknown; cut?: unknown };
  const found = nodeOf(root, 0);
  return found && { root: found, cut: cut === true };
}
