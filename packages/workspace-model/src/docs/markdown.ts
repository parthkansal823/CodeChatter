/** A page's content as Markdown, and a link's own attributes. */
import { imageMarkdown, linkPath, PAGE_IMAGE, pageImage, type PageImage } from "./images.js";

/** One block or piece of text, as Tiptap writes a page out as JSON. */
export type DocNode = {
  type?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each kind of block has its own
  attrs?: Record<string, any>;
  content?: DocNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
};

/** A [[link]] to a page or a file of the room. */
export type WikiAttrs = { kind: "page" | "file"; target: string; path: string | null; label: string };

export type Resolve = {
  pageTitle: (id: string) => string | null;
  filePath: (id: string) => string | null;
  /** Where a picture is, as its link says it. Without this, its path in the room. */
  image?: (image: PageImage) => string | null;
};

/** Names for [[links]] from the tool's live state. */
export const resolverFor = (docs: { byId: Map<string, { title: string }>; files: Array<{ id: string; path: string }> }): Resolve => ({
  pageTitle: (id) => {
    const page = docs.byId.get(id);
    return page ? page.title.trim() || "Untitled" : null;
  },
  filePath: (id) => docs.files.find((file) => file.id === id)?.path ?? null,
});

// Also what would read as a tag ("<div>") or a character's name ("&lt;").
const escapeText = (text: string) => text.replace(/([\\`*[\]]|<(?=[a-z/!?])|&(?=#?[a-z\d]+;))/gi, "\\$1");
/** A paragraph that starts like a heading, a list, a quote or a line. */
const escapeStart = (text: string) => text.replace(/^(\s*)(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|-{3,}$|={3,}$|~{3,})/, "$1\\$2").replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

/** A formula in a line of text. */
const maths = (node: DocNode) => {
  const tex = typeof node.attrs?.tex === "string" ? node.attrs.tex.replace(/\s+/g, " ").trim() : "";
  return tex && `$${tex}$`;
};

/** A picture's place in the text. One nobody has chosen a file for yet isn't there. */
function picture(node: DocNode, resolve: Resolve): string {
  const image = pageImage(node.attrs);
  const path = (image.fileId && resolve.filePath(image.fileId)) ?? image.path;
  const src = resolve.image ? resolve.image(image) : path && linkPath(path);
  return src ? imageMarkdown(src, image.alt, image.width) : "";
}

/** A details summary is HTML, so escape text and use HTML for its inline formatting. */
function summaryHtml(nodes: DocNode[] | undefined, resolve: Resolve): string {
  return (nodes ?? []).map((node) => {
    if (node.type === "hardBreak") return "<br>";
    if (node.type === "wikiLink") {
      const attrs = node.attrs as WikiAttrs;
      const label = attrs.kind === "page" ? (resolve.pageTitle(attrs.target) ?? attrs.label) : (resolve.filePath(attrs.target) ?? attrs.path ?? attrs.label);
      return escapeHtml(`[[${label}]]`);
    }
    if (node.type === "inlineMath") return escapeHtml(maths(node));
    if (node.type !== "text" || !node.text) return "";
    let text = escapeHtml(node.text);
    for (const mark of node.marks ?? []) {
      if (mark.type === "bold") text = `<strong>${text}</strong>`;
      if (mark.type === "italic") text = `<em>${text}</em>`;
      if (mark.type === "strike") text = `<s>${text}</s>`;
      if (mark.type === "code") text = `<code>${text}</code>`;
      if (mark.type === "link" && typeof mark.attrs?.href === "string" && /^(https?:\/\/|mailto:|\/|#)/i.test(mark.attrs.href) && !mark.attrs.href.startsWith("//")) text = `<a href="${escapeHtml(mark.attrs.href)}">${text}</a>`;
    }
    return text;
  }).join("");
}

/** Wrap text in a Markdown delimiter, keeping edge spaces outside it (`** bold**` isn't bold). */
function wrap(text: string, open: string, close = open): string {
  const core = text.trim();
  if (!core) return text;
  const from = text.length - text.trimStart().length;
  return `${text.slice(0, from)}${open}${core}${close}${text.slice(from + core.length)}`;
}

function inline(nodes: DocNode[] | undefined, resolve: Resolve): string {
  // Two dollars in a line could be read as a formula.
  const dollars = (nodes ?? []).reduce((count, node) => count + (node.type === "inlineMath" ? 2 : (node.text?.split("$").length ?? 1) - 1), 0);
  const escape = (text: string) => (dollars > 1 ? escapeText(text).replace(/\$/g, "\\$") : escapeText(text));
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "hardBreak") return "\\\n";
      if (node.type === "wikiLink") {
        const attrs = node.attrs as WikiAttrs;
        const label = attrs.kind === "page" ? (resolve.pageTitle(attrs.target) ?? attrs.label) : (resolve.filePath(attrs.target) ?? attrs.path ?? attrs.label);
        return `[[${label}]]`;
      }
      if (node.type === "inlineMath") return maths(node);
      if (node.type !== "text" || !node.text) return "";
      const marks = new Set((node.marks ?? []).map((mark) => mark.type));
      let text = marks.has("code") ? `\`${node.text.replace(/`/g, "\\`")}\`` : escape(node.text);
      if (marks.has("bold")) text = wrap(text, "**");
      if (marks.has("italic")) text = wrap(text, "_");
      if (marks.has("strike")) text = wrap(text, "~~");
      const link = node.marks?.find((mark) => mark.type === "link");
      if (typeof link?.attrs?.href === "string") text = `[${text}](${link.attrs.href})`;
      return text;
    })
    .join("");
}

const indent = (text: string, prefix: string, first = prefix) =>
  text
    .split("\n")
    .map((line, i) => (i === 0 ? first : line ? prefix : prefix.trimEnd()) + line)
    .join("\n");

function listItems(node: DocNode, marker: (index: number, item: DocNode) => string, resolve: Resolve): string {
  return (node.content ?? [])
    .map((item, index) => {
      const bullet = marker(index, item);
      return indent(blocks(item.content, resolve, "\n"), " ".repeat(bullet.length), bullet);
    })
    .join("\n");
}

function cell(node: DocNode, resolve: Resolve): string {
  return (node.content ?? [])
    .map((child) => (child.type === PAGE_IMAGE ? picture(child, resolve) : inline(child.content, resolve)))
    .join("<br>")
    .replace(/\|/g, "\\|")
    .replace(/\\?\n/g, "<br>");
}

function table(node: DocNode, resolve: Resolve): string {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map((c) => cell(c, resolve)));
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [line(head), line(Array.from({ length: width }, () => "---")), ...body.map(line)].join("\n");
}

function block(node: DocNode, resolve: Resolve): string {
  switch (node.type) {
    case "paragraph":
      return escapeStart(inline(node.content, resolve));
    case "heading":
      return `${"#".repeat(Number(node.attrs?.level) || 1)} ${inline(node.content, resolve)}`;
    case "blockquote":
      return indent(blocks(node.content, resolve), "> ");
    case "callout": {
      const kind = node.attrs?.kind === "warning" ? "WARNING" : "NOTE";
      return indent(`[!${kind}]\n${blocks(node.content, resolve)}`, "> ");
    }
    case "toggle": {
      const summary = node.content?.find((child) => child.type === "toggleSummary");
      const body = node.content?.find((child) => child.type === "toggleBody");
      return `<details>\n<summary>${summaryHtml(summary?.content, resolve)}</summary>\n\n${blocks(body?.content, resolve)}\n\n</details>`;
    }
    case "bulletList":
      return listItems(node, () => "- ", resolve);
    case "orderedList": {
      const start = Number(node.attrs?.start) || 1;
      return listItems(node, (i) => `${start + i}. `, resolve);
    }
    case "taskList":
      return listItems(node, (_, item) => (item.attrs?.checked ? "- [x] " : "- [ ] "), resolve);
    case "codeBlock": {
      const code = (node.content ?? []).map((child) => child.text ?? "").join("");
      if (node.attrs?.language === "math" && !code.includes("$$")) return `$$\n${code}\n$$`;
      const fence = "`".repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map((run) => run.length + 1)));
      return `${fence}${node.attrs?.language ?? ""}\n${code}\n${fence}`;
    }
    case PAGE_IMAGE:
      return picture(node, resolve);
    case "horizontalRule":
      return "---";
    case "table":
      return table(node, resolve);
    default:
      return node.content ? blocks(node.content, resolve) : inline([node], resolve);
  }
}

function blocks(nodes: DocNode[] | undefined, resolve: Resolve, gap = "\n\n"): string {
  return (nodes ?? [])
    .map((node) => block(node, resolve))
    .filter(Boolean)
    .join(gap);
}

/** A page as GitHub-flavoured Markdown, with [[wiki links]] kept as text. */
export function toMarkdown(title: string, doc: DocNode, resolve: Resolve): string {
  const body = blocks(doc.content, resolve).trim();
  return `# ${escapeText(title)}\n\n${body}\n`;
}
