/** Takes what looks like a key out of a drawing (an SVG file) before strangers get it: out of its words, its comments and its attributes' values, so what's left still draws. */
import { REMOVED_SECRET, secretPlaces, swapSecrets, type SecretPlace } from "./secrets.js";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text as it reads (`&quot;` as a quote), and where each of its characters is in the file. */
function read(text: string): { text: string; place: (index: number) => number } {
  if (!text.includes("&")) return { text, place: (index) => index };
  const places: number[] = [];
  let out = "";
  const add = (words: string, start: number, step: 0 | 1) => {
    for (let i = 0; i < words.length; i++) places.push(start + i * step);
    out += words;
  };
  let at = 0;
  for (const match of text.matchAll(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g)) {
    const code = match[2] ? Number.parseInt(match[2], 10) : match[3] ? Number.parseInt(match[3], 16) : 0;
    if (code > 0x10ffff) continue;
    add(text.slice(at, match.index), at, 1);
    add(match[1] ? NAMED[match[1]]! : String.fromCodePoint(code), match.index, 0);
    at = match.index + match[0].length;
  }
  add(text.slice(at), at, 1);
  return { text: out, place: (index) => places[index] ?? text.length };
}

function secretsIn(text: string): SecretPlace[] {
  const reading = read(text);
  return secretPlaces(reading.text).map((found) => ({ ...found, start: reading.place(found.start), end: reading.place(found.end) }));
}

/** Where the part that starts here ends: a comment, a tag, or the words up to the next one. */
function endOfPart(svg: string, at: number): number {
  const after = (mark: string) => {
    const found = svg.indexOf(mark, at);
    return found < 0 ? svg.length : found + mark.length;
  };
  if (svg.startsWith("<!--", at)) return after("-->");
  if (svg.startsWith("<![CDATA[", at)) return after("]]>");
  if (svg[at] !== "<") {
    const next = svg.indexOf("<", at);
    return next < 0 ? svg.length : next;
  }
  let quote = "";
  for (let i = at + 1; i < svg.length; i++) {
    const char = svg[i]!;
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return i + 1;
  }
  return svg.length;
}

/** The part with those places taken out, however they overlap. */
function hide(part: string, places: SecretPlace[]): string {
  const apart: SecretPlace[] = [];
  for (const one of places.sort((a, b) => a.start - b.start)) {
    const last = apart.at(-1);
    if (last && one.start < last.end) last.end = Math.max(last.end, one.end);
    else apart.push({ ...one });
  }
  return swapSecrets(part, apart, () => REMOVED_SECRET);
}

const isTag = (part: string) => /^<(?!!--|!\[CDATA\[)/.test(part);

/** A tag's secrets, none past the end of the value it's in: the quote has to stay. */
function secretsInTag(tag: string): SecretPlace[] {
  const values = [...tag.matchAll(/"[^"]*"|'[^']*'/g)].map((match) => ({ start: match.index + 1, end: match.index + match[0].length - 1 }));
  return secretsIn(tag).flatMap((found) => {
    const value = values.find((one) => found.start >= one.start && found.start < one.end);
    if (!value) return [found];
    // The bytes of a picture inside the drawing aren't words.
    if (/^data:image\/[\w.+-]+;base64,/.test(tag.slice(value.start, value.end))) return [];
    return [{ ...found, end: Math.min(found.end, value.end) }];
  });
}

/** The words of a part that isn't a tag: a comment's without its marks, which have to stay too. */
function wordsOf(part: string): { start: number; end: number } {
  const [open, close] = part.startsWith("<!--") ? ["<!--", "-->"] : part.startsWith("<![CDATA[") ? ["<![CDATA[", "]]>"] : ["", ""];
  return { start: open.length, end: part.endsWith(close) ? Math.max(open.length, part.length - close.length) : part.length };
}

export function redactSvg(svg: string): string {
  // Once over the whole, as most have none, and a drawing can have tens of thousands of parts.
  const found = secretsIn(svg);
  if (!found.length) return svg;
  let out = "";
  let next = 0;
  for (let at = 0, end = 0; at < svg.length; at = end) {
    end = endOfPart(svg, at);
    const part = svg.slice(at, end);
    while (next < found.length && found[next]!.end <= at) next++;
    const here = found[next];
    if (!here || here.start >= end) out += part;
    else if (isTag(part)) out += hide(part, secretsInTag(part));
    else {
      const words = wordsOf(part);
      const places = secretsIn(part.slice(words.start, words.end)).map((one) => ({ ...one, start: one.start + words.start, end: one.end + words.start }));
      // A private key is written over many lines, and each line of a drawing's words can be a part of its own.
      for (let i = next; i < found.length && found[i]!.start < end; i++) {
        const key = { what: found[i]!.what, start: Math.max(found[i]!.start - at, words.start), end: Math.min(found[i]!.end - at, words.end) };
        if (key.what === "Private key" && part.slice(key.start, key.end).trim()) places.push(key);
      }
      out += hide(part, places);
    }
  }
  return out;
}
