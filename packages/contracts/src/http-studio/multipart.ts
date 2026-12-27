/**
 * multipart/form-data as API Studio sends it: a form's rows to parts, parts to the bytes of the body (built in the browser, where the files are),
 * and back from text, for a body copied from a browser's developer tools. Also the frame a body with bytes travels to the API in, beside the
 * request it belongs to: the API reads the frame and never the form.
 */
import { typeForName } from "../blobs.js";
import type { FormField } from "./request.js";
import type { HttpSendInput } from "./send.js";

/** One part, with variables filled in. A file's bytes are found when it's sent: `fileId` is one of the room's files, otherwise it's on the person's device. */
export type FormPart = { name: string; contentType?: string } & ({ value: string; file?: undefined } | { file: { rowId?: string; fileId?: string; fileName: string }; value?: undefined });

const TEXT_TYPES: Record<string, string> = {
  txt: "text/plain", log: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values", html: "text/html", htm: "text/html", css: "text/css",
  js: "text/javascript", mjs: "text/javascript", json: "application/json", geojson: "application/geo+json", ndjson: "application/x-ndjson", xml: "application/xml",
  yaml: "application/yaml", yml: "application/yaml", toml: "application/toml", sql: "application/sql",
};

/** A file's media type from its name: text formats too, which a room keeps as text. */
export function sentTypeForName(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot >= 0 && TEXT_TYPES[name.slice(dot + 1).toLowerCase()]) || typeForName(name);
}

/** A path's last part, however it's written: someone's folders are nobody else's business. */
export const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? "";

/** Long and random, so it isn't anywhere in what's sent. */
export function formBoundary(): string {
  const random = crypto.getRandomValues(new Uint8Array(18));
  return `----CodeChatterForm${[...random].map((byte) => (byte % 36).toString(36)).join("")}`;
}

/** As browsers write names in a part's header: quotes and line breaks can't end it early. */
const quoted = (text: string) => `"${text.replace(/\r\n|\r|\n/g, "%0D%0A").replace(/"/g, "%22")}"`;
/** A media type goes in a header of its own: one line, plain characters. */
const oneLine = (text: string) => text.replace(/[^\x20-\x7e]/g, "").trim();

type FileBytes = Blob | Uint8Array<ArrayBuffer>;
export type SentPart = { name: string; contentType?: string; fileName?: string; bytes: string | FileBytes };

/** The body, in pieces: files are passed on as they are, and never held in memory twice. */
export function multipartPieces(parts: readonly SentPart[], boundary: string): Array<string | FileBytes> {
  const pieces: Array<string | FileBytes> = [];
  for (const part of parts) {
    const type = oneLine(part.contentType ?? "");
    pieces.push(`--${boundary}\r\nContent-Disposition: form-data; name=${quoted(part.name)}${part.fileName === undefined ? "" : `; filename=${quoted(part.fileName)}`}\r\n${type ? `Content-Type: ${type}\r\n` : ""}\r\n`, part.bytes, "\r\n");
  }
  pieces.push(`--${boundary}--\r\n`);
  return pieces;
}

/**
 * The rows of a multipart body written out as text, or null when it isn't one. Developer tools copy a form this way, with each file's name and
 * none of its bytes, so a file comes back as a file to pick.
 */
export function parseMultipartText(body: string, contentType: string): FormField[] | null {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const mark = boundary && `--${boundary[1] ?? boundary[2]}`;
  if (!mark || !body.startsWith(mark)) return null;
  const rows: FormField[] = [];
  for (const chunk of `\r\n${body}`.split(new RegExp(`\\r?\\n${mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)).slice(1)) {
    if (chunk.startsWith("--")) break;
    const head = /^\r?\n([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(chunk);
    if (!head) continue;
    const parameter = (name: string) => new RegExp(`^content-disposition:.*;\\s*${name}="((?:[^"\\\\]|\\\\.)*)"`, "im").exec(head[1]!)?.[1]?.replace(/%22/g, '"');
    const key = parameter("name");
    if (key === undefined) continue;
    const fileName = parameter("filename");
    const type = /^content-type:\s*(.+)$/im.exec(head[1]!)?.[1]?.trim();
    rows.push(fileName === undefined ? { key, value: head[2]!, enabled: true, ...(type && { contentType: type }) } : { key, value: "", enabled: true, kind: "file", fileName: baseName(fileName) });
    if (rows.length === 256) break;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// POST /api/rooms/:roomId/http/send-files: the request, then its body's bytes

/** The most the request itself (address, headers) may take in front of its body. */
export const SEND_FRAME_HEAD_BYTES = 256 * 1024;

/** What goes in front of the body: the request as JSON, after its length in four bytes. */
export function sendFrameHead(input: HttpSendInput): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(input));
  const head = new Uint8Array(4 + json.length);
  new DataView(head.buffer).setUint32(0, json.length);
  head.set(json, 4);
  return head;
}

/** The request (still to be checked) and where its body starts, or null when the bytes aren't a frame. */
export function readSendFrame(bytes: Uint8Array): { input: unknown; bodyAt: number } | null {
  if (bytes.length < 4) return null;
  const length = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  if (length > SEND_FRAME_HEAD_BYTES || bytes.length < 4 + length) return null;
  try {
    return { input: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + length))) as unknown, bodyAt: 4 + length };
  } catch {
    return null;
  }
}
