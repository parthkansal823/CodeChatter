/** A page's content as Tiptap keeps it, turned into the blocks of published.ts: for a page that's published (collab) and one that's printed (the web app). */
import type { PublishedBlock, PublishedCell, PublishedText } from "./published.js";

/** One of Tiptap's nodes, as the shared page has it: anyone who may write there could have put anything in it. */
export type PageNode = {
  type?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each kind of block has its own
  attrs?: Record<string, any>;
  content?: PageNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
};

/** What only the room knows: what a page or a file is called now, and which picture a node shows. */
export type PageLookup = {
  mention: (attrs: Record<string, unknown>) => string;
  picture: (attrs: Record<string, unknown>) => PublishedBlock | null;
};

/** Blocks inside blocks further down than this are left out. The editor's own nesting never comes close. */
const DEEPEST = 40;
const OUTSIDE = /^(https?:\/\/|mailto:)/i;

const whole = (value: unknown, otherwise: number, most: number) => (Number.isInteger(Number(value)) && Number(value) >= 1 ? Math.min(Number(value), most) : otherwise);

/** Every kind of block there is, with only what's needed to draw it. Anything else is left out, or is just its words. */
export function pageBlocks(nodes: PageNode[], { mention, picture }: PageLookup): PublishedBlock[] {
  function words(some: PageNode[] = []): PublishedText[] {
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

  function blocks(some: PageNode[] = [], depth = 0): PublishedBlock[] {
    if (depth > DEEPEST) return [];
    const inside = (node: PageNode) => blocks(node.content, depth + 1);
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
        case "roomImage": {
          const shown = picture(node.attrs ?? {});
          return shown ? [shown] : [];
        }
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

  // Empty lines above the first words and below the last are only space.
  const all = blocks(nodes);
  const written = all.map((block) => block.kind !== "paragraph" || block.content.length > 0);
  const first = written.indexOf(true);
  return first === -1 ? [] : all.slice(first, written.lastIndexOf(true) + 1);
}
