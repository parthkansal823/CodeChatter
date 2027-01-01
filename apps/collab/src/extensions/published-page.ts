/** A page as strangers may see it: every kind of block it knows, with only what's needed to draw it. Anything else is left out, or is just its words. */
import { pageBlocks, type PublishedBlock, type PublishedPage } from "@codechatter/contracts";
import { pathOf } from "@codechatter/workspace-model";
import { docNodes } from "@codechatter/workspace-model/docs/fragment";
import { PAGE_IMAGE } from "@codechatter/workspace-model/docs/images";
import type { DocNode } from "@codechatter/workspace-model/docs/markdown";
import { pagePicture } from "@codechatter/workspace-model/docs/page-picture";
import { allPages, getPage, isLive, titleOf, type PageRecord } from "@codechatter/workspace-model/docs/pages-model";
import { createHash, timingSafeEqual } from "node:crypto";
import type * as Y from "yjs";

/** An SVG is sent inside the page. */
const LONGEST_SVG = 1024 * 1024;

const digest = (text: string) => createHash("sha256").update(text).digest();

/** The page's entry, if it's published with this token and isn't in the bin. */
/** `token` is null for a page that was asked for by the address its author chose: it only has to be published. */
export function publishedEntry(index: Y.Doc, pageId: string, token: string | null): PageRecord | null {
  const page = getPage(index, pageId);
  if (!page?.publishToken || (token !== null && !timingSafeEqual(digest(page.publishToken), digest(token)))) return null;
  return isLive(page, new Map(allPages(index).map((one) => [one.id, one]))) ? page : null;
}

/** `files` is only asked for by a page that names one. */
export async function publishedPage(entry: PageRecord, page: Y.Doc, index: Y.Doc, files: () => Promise<Y.Doc | null>): Promise<PublishedPage> {
  const nodes = docNodes(page.getXmlFragment("content"));
  const namesFiles = (some: DocNode[]): boolean => some.some((node) => node.type === PAGE_IMAGE || (node.type === "wikiLink" && node.attrs?.kind === "file") || namesFiles(node.content ?? []));
  const tree = namesFiles(nodes) ? await files() : null;

  const mention = (attrs: Record<string, unknown>): string => {
    const target = String(attrs.target ?? "");
    const now = attrs.kind === "file" ? tree && pathOf(tree, target) : (() => { const found = getPage(index, target); return found && titleOf(found); })();
    return String(now || attrs.path || attrs.label || "");
  };

  const picture = (attrs: Record<string, unknown>): PublishedBlock | null => {
    const shown = pagePicture(attrs, tree);
    return shown && (shown.svg === null || shown.svg.length <= LONGEST_SVG) ? { kind: "picture", ...shown } : null;
  };

  return { title: titleOf(entry), icon: entry.icon.slice(0, 16), updatedAt: entry.updatedAt, blocks: pageBlocks(nodes, { mention, picture }) };
}
