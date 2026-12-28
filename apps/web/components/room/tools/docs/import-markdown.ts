/** Markdown as a page: the headings, lists, tables, callouts, toggles, code, diagrams, formulas and pictures the editor has, the way our own export writes them. */
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { imageFromHtml, PAGE_IMAGE, type PageImage } from "@codechatter/workspace-model/docs/images";
import type { DocNode, WikiAttrs } from "@codechatter/workspace-model/docs/markdown";
import { mathsAsCode, mathsIn } from "@codechatter/workspace-model/docs/maths";

/** What the text's links and pictures are in this room. */
export type ImportLookup = {
  /** A [[link]], or a relative link to a file. Null leaves it as text. */
  link: (text: string) => WikiAttrs | null;
  /** A picture by its address in the Markdown, if it's one of the room's files. */
  picture: (src: string) => Omit<PageImage, "alt" | "width"> | null;
};

/** The parts of a parsed Markdown tree this reads (mdast). */
type Md = {
  type: string;
  children?: Md[];
  value?: string;
  depth?: number;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  lang?: string | null;
  url?: string;
  alt?: string | null;
  label?: string | null;
  identifier?: string;
};
type Marks = NonNullable<DocNode["marks"]>;

/** Links the editor follows. Anything else ("javascript:", a file beside the text) stays words. */
const OPENS = /^(https?:\/\/|mailto:|#)/i;

function parse(markdown: string): Md {
  let tree: Md = { type: "root", children: [] };
  const capture = () => (parsed: Md) => void (tree = parsed);
  Markdown({ children: mathsAsCode(markdown), remarkPlugins: [remarkGfm, capture] });
  return tree;
}

const paragraph = (content: DocNode[]): DocNode => (content.length ? { type: "paragraph", content } : { type: "paragraph" });
const text = (value: string, marks: Marks): DocNode => ({ type: "text", text: value, ...(marks.length && { marks }) });

/** Words have one link: the outer one, for a picture inside a link. */
const withLink = (marks: Marks, href: string): Marks => (marks.some((mark) => mark.type === "link") ? marks : [...marks, { type: "link", attrs: { href } }]);

class Reader {
  private readonly definitions = new Map<string, string>();
  constructor(private readonly lookup: ImportLookup) {}

  collect(node: Md): void {
    if (node.type === "definition" && node.identifier) this.definitions.set(node.identifier, node.url ?? "");
    node.children?.forEach((child) => this.collect(child));
  }

  /** Text with its [[links]]. */
  private words(value: string, marks: Marks): DocNode[] {
    const out: DocNode[] = [];
    let last = 0;
    for (const match of value.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
      const attrs = this.lookup.link(match[1]!.trim());
      if (!attrs) continue;
      if (match.index > last) out.push(text(value.slice(last, match.index), marks));
      out.push({ type: "wikiLink", attrs });
      last = match.index + match[0].length;
    }
    if (last < value.length) out.push(text(value.slice(last), marks));
    return out;
  }

  private linked(url: string, children: Md[], marks: Marks): DocNode[] {
    if (OPENS.test(url)) return this.inline(children, withLink(marks, url));
    const file = /^[a-z][a-z\d+.-]*:/i.test(url) ? null : this.lookup.link(decode(url).replace(/^(\.{0,2}\/)+/, ""));
    return file ? [{ type: "wikiLink", attrs: file }] : this.inline(children, marks);
  }

  /** A picture of the room, or a link to one that's elsewhere: a page never loads another site's pictures. */
  private picture(src: string, alt: string, width: number | null, marks: Marks): DocNode[] {
    const file = this.lookup.picture(src);
    if (file) return [{ type: PAGE_IMAGE, attrs: { ...file, alt, width } }];
    if (/^https?:\/\//i.test(src)) return [text(alt || src, withLink(marks, src))];
    const name = alt || (src.startsWith("data:") ? "" : decode(src));
    return name ? [text(`(Picture: ${name})`, marks)] : [];
  }

  /** Line breaks in Markdown's source are spaces; only a hard break is a new line. */
  inline(nodes: Md[] = [], marks: Marks = []): DocNode[] {
    const and = (type: string) => (marks.some((mark) => mark.type === type) ? marks : [...marks, { type }]);
    return nodes.flatMap((node): DocNode[] => {
      switch (node.type) {
        case "text":
          return this.words((node.value ?? "").replace(/\s*\n\s*/g, " "), marks);
        case "strong":
          return this.inline(node.children, and("bold"));
        case "emphasis":
          return this.inline(node.children, and("italic"));
        case "delete":
          return this.inline(node.children, and("strike"));
        case "inlineCode": {
          const tex = mathsIn(node.value ?? "");
          if (tex !== null) return [{ type: "inlineMath", attrs: { tex } }];
          // Code takes no other marks but a link in the editor.
          return node.value ? [text(node.value, [...marks.filter((mark) => mark.type === "link"), { type: "code" }])] : [];
        }
        case "break":
          return [{ type: "hardBreak" }];
        case "link":
          return this.linked(node.url ?? "", node.children ?? [], marks);
        case "linkReference":
          return this.linked(this.definitions.get(node.identifier ?? "") ?? "", node.children ?? [], marks);
        case "image":
          return this.picture(node.url ?? "", node.alt ?? "", null, marks);
        case "imageReference":
          return this.picture(this.definitions.get(node.identifier ?? "") ?? "", node.alt ?? "", null, marks);
        case "footnoteReference":
          return [text(`[${node.label ?? node.identifier}]`, marks)];
        case "html": {
          const html = node.value ?? "";
          if (/^<br\s*\/?>$/i.test(html)) return [{ type: "hardBreak" }];
          const image = imageFromHtml(html);
          return image ? this.picture(image.src, image.alt, image.width, marks) : [];
        }
        default:
          return node.children ? this.inline(node.children, marks) : [];
      }
    });
  }

  /** Text that may have pictures in it, which are blocks of their own here. */
  private paragraphs(content: DocNode[]): DocNode[] {
    const out: DocNode[] = [];
    let line: DocNode[] = [];
    const flush = () => {
      if (line.some((node) => node.type !== "hardBreak" && (node.type !== "text" || node.text!.trim()))) out.push(paragraph(line));
      line = [];
    };
    for (const node of content) {
      if (node.type !== PAGE_IMAGE) line.push(node);
      else {
        flush();
        out.push(node);
      }
    }
    flush();
    return out;
  }

  private listItem(node: Md, task: boolean): DocNode {
    const content = this.blocks(node.children);
    // An item starts with text in the editor.
    if (content[0]?.type !== "paragraph") content.unshift(paragraph([]));
    return { type: task ? "taskItem" : "listItem", ...(task && { attrs: { checked: node.checked === true } }), content };
  }

  private table(node: Md): DocNode {
    const width = Math.max(1, ...(node.children ?? []).map((row) => row.children?.length ?? 0));
    return {
      type: "table",
      content: (node.children ?? []).map((row, at) => ({
        type: "tableRow",
        content: Array.from({ length: width }, (_, column) => {
          const content = this.paragraphs(this.inline(row.children?.[column]?.children));
          return { type: at === 0 ? "tableHeader" : "tableCell", content: content.length ? content : [paragraph([])] };
        }),
      })),
    };
  }

  private quote(node: Md): DocNode {
    const [first, ...rest] = node.children ?? [];
    const [words, ...others] = first?.type === "paragraph" ? (first.children ?? []) : [];
    const kind = words?.type === "text" ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][^\S\n]*(?:\n|$)/i.exec(words.value ?? "") : null;
    if (!kind) return { type: "blockquote", content: this.some(node.children) };
    const after = { ...words!, value: words!.value!.slice(kind[0].length) };
    return {
      type: "callout",
      attrs: { kind: /warning|caution/i.test(kind[1]!) ? "warning" : "note" },
      content: this.some([{ ...first!, children: [...(after.value ? [after] : []), ...others] }, ...rest]),
    };
  }

  /** <details>, its blocks and </details>, as our export and GitHub write a part that opens. Null if this isn't the start of one. */
  private toggle(nodes: Md[], at: number): { node: DocNode; end: number } | null {
    const start = /^<details\b[^>]*>\s*(?:<summary\b[^>]*>([\s\S]*?)<\/summary>)?([\s\S]*)$/i.exec(nodes[at]!.value ?? "");
    if (!start) return null;
    const [, summary = "", inside = ""] = start;
    let end = at;
    let body: DocNode[];
    if (/<\/details>\s*$/i.test(inside)) body = this.paragraphs(this.summary(inside.replace(/<\/details>\s*$/i, "")));
    else {
      for (let depth = 1; depth > 0; ) {
        end += 1;
        if (end >= nodes.length) return null;
        const html = nodes[end]!.type === "html" ? (nodes[end]!.value ?? "") : "";
        depth += (html.match(/<details\b/gi)?.length ?? 0) - (html.match(/<\/details>/gi)?.length ?? 0);
      }
      body = this.blocks(nodes.slice(at + 1, end));
    }
    return {
      end,
      node: {
        type: "toggle",
        content: [
          { type: "toggleSummary", content: this.summary(summary).filter((node) => node.type !== PAGE_IMAGE) },
          { type: "toggleBody", content: body.length ? body : [paragraph([])] },
        ],
      },
    };
  }

  /** A summary's HTML: the few tags our export writes, and the words of any others. */
  private summary(html: string): DocNode[] {
    const NAMES: Record<string, string> = { strong: "bold", b: "bold", em: "italic", i: "italic", s: "strike", del: "strike", code: "code" };
    const out: DocNode[] = [];
    let marks: Marks = [];
    for (const [piece, name] of html.trim().matchAll(/<\/?([a-z][a-z\d]*)\b[^>]*>|[^<]+|</gi)) {
      if (!name) {
        const words = unescape(piece).replace(/\s+/g, " ");
        // Formulas were made code before parsing, in HTML too.
        for (const part of words.split(/(`+\uE0F0.*?\uE0F1`+)/)) {
          const tex = mathsIn(part.replace(/^`+|`+$/g, ""));
          if (tex !== null) out.push({ type: "inlineMath", attrs: { tex } });
          else if (part) out.push(...this.words(part, marks));
        }
      } else if (name.toLowerCase() === "br") out.push({ type: "hardBreak" });
      else {
        const type = NAMES[name.toLowerCase()] ?? (name.toLowerCase() === "a" ? "link" : null);
        if (!type) continue;
        marks = marks.filter((mark) => mark.type !== type);
        const href = type === "link" ? unescape(/\bhref\s*=\s*"([^"]*)"/i.exec(piece)?.[1] ?? "") : "";
        if (!piece.startsWith("</") && (type !== "link" || OPENS.test(href))) marks = [...marks, { type, ...(href && { attrs: { href } }) }];
      }
    }
    return out;
  }

  private some(nodes: Md[] | undefined): DocNode[] {
    const content = this.blocks(nodes);
    return content.length ? content : [paragraph([])];
  }

  blocks(nodes: Md[] = []): DocNode[] {
    const out: DocNode[] = [];
    for (let at = 0; at < nodes.length; at += 1) {
      const node = nodes[at]!;
      switch (node.type) {
        case "paragraph":
          out.push(...this.paragraphs(this.inline(node.children)));
          break;
        case "heading": {
          const content = this.inline(node.children);
          const words = content.filter((each) => each.type !== PAGE_IMAGE);
          if (words.length) out.push({ type: "heading", attrs: { level: Math.min(node.depth ?? 1, 3) }, content: words });
          out.push(...content.filter((each) => each.type === PAGE_IMAGE));
          break;
        }
        case "blockquote":
          out.push(this.quote(node));
          break;
        case "list": {
          const task = !node.ordered && (node.children ?? []).some((item) => typeof item.checked === "boolean");
          const type = task ? "taskList" : node.ordered ? "orderedList" : "bulletList";
          out.push({ type, ...(node.ordered && { attrs: { start: node.start ?? 1 } }), content: (node.children ?? []).map((item) => this.listItem(item, task)) });
          break;
        }
        case "code":
          out.push({ type: "codeBlock", attrs: { language: node.lang?.toLowerCase() || null }, ...(node.value && { content: [{ type: "text", text: node.value }] }) });
          break;
        case "table":
          out.push(this.table(node));
          break;
        case "thematicBreak":
          out.push({ type: "horizontalRule" });
          break;
        case "footnoteDefinition": {
          const content = this.some(node.children);
          if (content[0]!.type === "paragraph") content[0] = paragraph([text(`[${node.label ?? node.identifier}] `, []), ...(content[0]!.content ?? [])]);
          out.push(...content);
          break;
        }
        case "html": {
          const toggle = this.toggle(nodes, at);
          if (toggle) {
            out.push(toggle.node);
            at = toggle.end;
            break;
          }
          const image = imageFromHtml(node.value ?? "");
          if (image) out.push(...this.paragraphs(this.picture(image.src, image.alt, image.width, [])));
          else {
            const words = unescape((node.value ?? "").replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>|<[^>]*>/gi, " ")).replace(/\s+/g, " ").trim();
            if (words) out.push(paragraph([text(words, [])]));
          }
          break;
        }
        case "definition":
          break;
        default:
          if (node.children) out.push(...this.blocks(node.children));
      }
    }
    return out;
  }
}

const unescape = (value: string) => value.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[name]!);

function decode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

const plain = (nodes: DocNode[]): string => nodes.map((node) => node.text ?? (node.type === "wikiLink" ? String(node.attrs?.label ?? "") : node.type === "inlineMath" ? `$${node.attrs?.tex}$` : " ")).join("");

/** The page in some Markdown. A first "# heading" is its title; without one, the title is null. */
export function fromMarkdown(markdown: string, lookup: ImportLookup): { title: string | null; doc: DocNode } {
  // The mark some editors put first, and the settings (front matter) some tools do.
  const source = markdown.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)\n/, "");
  const tree = parse(source);
  const reader = new Reader(lookup);
  reader.collect(tree);
  const nodes = tree.children ?? [];
  const titled = nodes[0]?.type === "heading" && nodes[0].depth === 1;
  const title = titled ? plain(reader.inline(nodes[0]!.children)).trim() : "";
  const content = reader.blocks(title ? nodes.slice(1) : nodes);
  return { title: title || null, doc: { type: "doc", content: content.length ? content : [paragraph([])] } };
}
