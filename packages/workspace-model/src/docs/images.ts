/** A picture on a page: always a file of the room, never an address elsewhere, and how one is written in Markdown. */

/** What a page keeps about a picture. The file is found by its id; the hash is its bytes as they were when it was put here, for when the file is gone. */
export type PageImage = { fileId: string | null; path: string | null; sha256: string | null; type: string | null; alt: string; width: number | null };

/** The node's name in a page. */
export const PAGE_IMAGE = "roomImage";

const HASH = /^[0-9a-f]{64}$/;
const text = (value: unknown, longest: number) => (typeof value === "string" && value ? value.slice(0, longest) : null);

/** A picture as the shared page has it: anyone who may write there could have put anything in it. */
export function pageImage(attrs: Record<string, unknown> | null | undefined): PageImage {
  const width = Number(attrs?.width);
  const sha256 = text(attrs?.sha256, 64);
  return {
    fileId: text(attrs?.fileId, 100),
    path: text(attrs?.path, 1024),
    sha256: sha256 && HASH.test(sha256) ? sha256 : null,
    type: text(attrs?.type, 100),
    alt: text(attrs?.alt, 1000) ?? "",
    width: Number.isInteger(width) && width >= 1 && width < 100 ? width : null,
  };
}

/** A path as it's written in a Markdown link. */
export const linkPath = (path: string) =>
  path
    .split("/")
    // Half of a character, which a program can leave in a name, has no place in an address.
    .map((part) => encodeURIComponent(part.replace(/\p{Surrogate}/gu, "\uFFFD")).replace(/[()'!*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
const unescapeHtml = (value: string) => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name]!);

/** Markdown has no width for a picture, so one with a width is an <img>, which GitHub and most readers show too. */
export function imageMarkdown(src: string, alt: string, width: number | null): string {
  const words = alt.replace(/\s+/g, " ").trim();
  if (width) return `<img src="${escapeHtml(src)}" alt="${escapeHtml(words)}" width="${width}%">`;
  return `![${words.replace(/([\\`*_[\]<])/g, "\\$1")}](${src})`;
}

/** An <img> written in Markdown, ours or somebody else's: only its address, its words and a width in percent. */
export function imageFromHtml(html: string): { src: string; alt: string; width: number | null } | null {
  const tag = /^\s*<img\b((?:[^>"']|"[^"]*"|'[^']*')*)\/?>\s*$/i.exec(html)?.[1];
  if (tag === undefined) return null;
  const attribute = (name: string) => {
    const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
    return found ? unescapeHtml(found[1] ?? found[2] ?? "") : null;
  };
  const src = attribute("src");
  if (!src) return null;
  const width = Number(/^(\d{1,3})%$/.exec(attribute("width") ?? "")?.[1]);
  return { src, alt: attribute("alt") ?? "", width: width >= 1 && width < 100 ? width : null };
}
