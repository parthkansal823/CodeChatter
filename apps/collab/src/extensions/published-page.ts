/** A page as strangers may see it: every kind of block it knows, with only what's needed to draw it. Anything else is left out, or is just its words. */
import type { PublishedBlock, PublishedCell, PublishedPage, PublishedText } from "@codechatter/contracts";
import { blobOf, getNode, pathOf, textOf } from "@codechatter/workspace-model";
import { docNodes } from "@codechatter/workspace-model/docs/fragment";
import { PAGE_IMAGE, pageImage } from "@codechatter/workspace-model/docs/images";
import type { DocNode } from "@codechatter/workspace-model/docs/markdown";
import { allPages, getPage, isLive, titleOf, type PageRecord } from "@codechatter/workspace-model/docs/pages-model";
import { createHash, timingSafeEqual } from "node:crypto";
import type * as Y from "yjs";

/** Blocks inside blocks further down than this are left out. The editor's own nesting never comes close. */
const DEEPEST = 40;
/** An SVG is sent inside the page. */
const LONGEST_SVG = 1024 * 1024;
const OUTSIDE = /^(https?:\/\/|mailto:)/i;

const digest = (text: string) => createHash("sha256").update(text).digest();

/** The page's entry, if it's published with this token and isn't in the bin. */
/** `token` is null for a page that was asked for by the address its author chose: it only has to be published. */
export function publishedEntry(index: Y.Doc, pageId: string, token: string | null): PageRecord | null {
  const page = getPage(index, pageId);
  if (!page?.publishToken || (token !== null && !timingSafeEqual(digest(page.publishToken), digest(token)))) return null;
  return isLive(page, new Map(allPages(index).map((one) => [one.id, one]))) ? page : null;
}

const whole = (value: unknown, otherwise: number, most: number) => (Number.isInteger(Number(value)) && Number(value) >= 1 ? Math.min(Number(value), most) : otherwise);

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

  function words(some: DocNode[] = []): PublishedText[] {
    return some.flatMap((node): PublishedText[] => {
      if (node.type === "hardBreak") return [{ newLine: true }];
      if (node.type === "inlineMath") return [{ tex: String(node.attrs?.tex ?? "") }];
      if (node.type === "wikiLink") return [{ mention: mention(node.attrs ?? {}) }];
      if (typeof node.text !== "string") return words(node.content);
      const marks = new Map((node.marks ?? []).map((mark) => [mark.type, mark.attrs]));
      const href = marks.get("link")?.href;
      return [{
        text: node.text,
        ...(marks.has("bold") && { bold: true as const }),
        ...(marks.has("italic") && { italic: true as const }),
        ...(marks.has("strike") && { strike: true as const }),
        ...(marks.has("code") && { code: true as const }),
        // An address inside CodeChatter needs signing in, and says which room it's in.
        ...(typeof href === "string" && OUTSIDE.test(href) && URL.canParse(href) && { href }),
      }];
    });
  }

  function picture(node: DocNode): PublishedBlock[] {
    const { fileId, sha256, alt, width } = pageImage(node.attrs);
    // The file as it is now, as the page shows it to the room.
    const file = tree && fileId ? getNode(tree, fileId) : null;
    const svg = file && !file.blob ? (textOf(tree!, fileId!)?.toString() ?? null) : null;
    if (svg !== null) return svg.length <= LONGEST_SVG && /<svg[\s>]/i.test(svg) ? [{ kind: "picture", file: null, svg, alt, width }] : [];
    const hash = (tree && fileId && blobOf(tree, fileId)?.sha256) || sha256;
    return hash ? [{ kind: "picture", file: hash, svg: null, alt, width }] : [];
  }

  function blocks(some: DocNode[] = [], depth = 0): PublishedBlock[] {
    if (depth > DEEPEST) return [];
    const inside = (node: DocNode) => blocks(node.content, depth + 1);
    return some.flatMap((node): PublishedBlock[] => {
      switch (node.type) {
        case "paragraph":
          return [{ kind: "paragraph", content: words(node.content) }];
        case "heading":
          return [{ kind: "heading", level: whole(node.attrs?.level, 1, 3) as 1 | 2 | 3, content: words(node.content) }];
        case "blockquote":
          return [{ kind: "quote", blocks: inside(node) }];
        case "callout":
          return [{ kind: "callout", warning: node.attrs?.kind === "warning", blocks: inside(node) }];
        case "toggle": {
          const part = (type: string) => node.content?.find((child) => child.type === type);
          return [{ kind: "toggle", summary: words(part("toggleSummary")?.content), blocks: blocks(part("toggleBody")?.content, depth + 1) }];
        }
        case "bulletList":
          return [{ kind: "bullets", items: (node.content ?? []).map(inside) }];
        case "orderedList":
          return [{ kind: "numbers", start: whole(node.attrs?.start, 1, 1_000_000), items: (node.content ?? []).map(inside) }];
        case "taskList":
          return [{ kind: "tasks", items: (node.content ?? []).map((item) => ({ done: item.attrs?.checked === true || item.attrs?.checked === "true", blocks: inside(item) })) }];
        case "codeBlock": {
          const code = (node.content ?? []).map((child) => child.text ?? "").join("");
          const language = String(node.attrs?.language ?? "").slice(0, 40);
          return [language === "math" ? { kind: "maths", tex: code } : { kind: "code", language, code }];
        }
        case PAGE_IMAGE:
          return picture(node);
        case "table":
          return [{
            kind: "table",
            rows: (node.content ?? []).map((row) =>
              (row.content ?? []).map((cell): PublishedCell => ({ heading: cell.type === "tableHeader", columns: whole(cell.attrs?.colspan, 1, 100), rows: whole(cell.attrs?.rowspan, 1, 1000), blocks: inside(cell) })),
            ),
          }];
        case "horizontalRule":
          return [{ kind: "line" }];
        case "text":
          return [{ kind: "paragraph", content: words([node]) }];
        default:
          return inside(node);
      }
    });
  }

  return { title: titleOf(entry), icon: entry.icon.slice(0, 16), updatedAt: entry.updatedAt, blocks: blocks(nodes) };
}
