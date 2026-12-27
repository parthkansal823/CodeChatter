import { baseName, sentTypeForName, type FormPart } from "./multipart.js";
import type { HttpSendInput } from "./send.js";
import type { SocketConnectInput } from "./socket.js";

/**
 * Code for the current request in a few languages. The input is the request
 * after variables were filled in (secrets can be left as {{names}}), so what
 * you copy does what Send does.
 */

export const SNIPPET_LANGUAGES = [
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "JavaScript fetch" },
  { id: "axios", label: "JavaScript axios" },
  { id: "python", label: "Python requests" },
  { id: "go", label: "Go net/http" },
] as const;
export type SnippetLanguage = (typeof SNIPPET_LANGUAGES)[number]["id"];

const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const isJsonType = (input: HttpSendInput) => input.headers.some((h) => h.name.toLowerCase() === "content-type" && /json/i.test(h.value));

function parsedJson(input: HttpSendInput): unknown {
  if (input.body === null || !isJsonType(input)) return undefined;
  try {
    const value: unknown = JSON.parse(input.body);
    return value !== null && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}

const indent = (text: string, pad: string) => text.split("\n").map((line, i) => (i === 0 ? line : pad + line)).join("\n");

// A form's parts. Each language makes the body, and its Content-Type with the boundary, by itself; a file is opened by its path in the room, or by its name.
type FilePart = FormPart & { file: { fileName: string } };
const isFile = (part: FormPart): part is FilePart => part.file !== undefined;
const partType = (part: FormPart) => part.contentType || (isFile(part) ? sentTypeForName(part.file.fileName) : "");

function curl(input: HttpSendInput, form: FormPart[] | null): string {
  const parts = [`curl ${input.method === "HEAD" ? "--head " : input.method === "GET" ? "" : `-X ${input.method} `}${shellQuote(input.url)}`];
  for (const h of input.headers) parts.push(`-H ${shellQuote(`${h.name}: ${h.value}`)}`);
  if (input.body !== null && input.body !== "") parts.push(`--data-raw ${shellQuote(input.body)}`);
  const quoted = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;
  for (const part of form ?? []) {
    if (isFile(part)) parts.push(`-F ${shellQuote(`${part.name}=@${/[",;\\]/.test(part.file.fileName) ? quoted(part.file.fileName) : part.file.fileName};type=${partType(part)}`)}`);
    else if (part.contentType) parts.push(`-F ${shellQuote(`${part.name}=${quoted(part.value)};type=${part.contentType}`)}`);
    // --form-string takes the value as it is, whatever it starts with.
    else parts.push(`--form-string ${shellQuote(`${part.name}=${part.value}`)}`);
  }
  return parts.join(" \\\n  ");
}

/** A FormData in JavaScript: files are opened as Node.js does. In a page they'd come from a file input. */
function formData(form: FormPart[]): { imports: string[]; code: string[] } {
  const code = ["const form = new FormData();"];
  for (const part of form) {
    const name = JSON.stringify(part.name);
    if (isFile(part)) code.push(`form.append(${name}, await openAsBlob(${JSON.stringify(part.file.fileName)}, { type: ${JSON.stringify(partType(part))} }), ${JSON.stringify(baseName(part.file.fileName))});`);
    else if (part.contentType) code.push(`form.append(${name}, new Blob([${JSON.stringify(part.value)}], { type: ${JSON.stringify(part.contentType)} }));`);
    else code.push(`form.append(${name}, ${JSON.stringify(part.value)});`);
  }
  return { imports: form.some(isFile) ? ['import { openAsBlob } from "node:fs";'] : [], code: [...code, ""] };
}

function fetchCode(input: HttpSendInput, form: FormPart[] | null): string {
  const lines = [`method: ${JSON.stringify(input.method)},`];
  if (input.headers.length) {
    lines.push("headers: {", ...input.headers.map((h) => `  ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`), "},");
  }
  if (input.body !== null && input.body !== "") {
    const json = parsedJson(input);
    lines.push(json === undefined ? `body: ${JSON.stringify(input.body)},` : `body: JSON.stringify(${JSON.stringify(json, null, 2)}),`);
  }
  if (form) lines.push("body: form,");
  const data = form && formData(form);
  return [...(data?.imports.length ? [...data.imports, ""] : []), ...(data?.code ?? []), `const response = await fetch(${JSON.stringify(input.url)}, {`, ...lines.map((l) => `  ${indent(l, "  ")}`), "});", "console.log(response.status, await response.text());"].join("\n");
}

function axiosCode(input: HttpSendInput, parts: FormPart[] | null): string {
  const lines = [`method: ${JSON.stringify(input.method)},`, `url: ${JSON.stringify(input.url)},`];
  if (input.headers.length) {
    // A computed key keeps an imported __proto__ header as data in JavaScript.
    const key = (name: string) => name === "__proto__" ? `[${JSON.stringify(name)}]` : JSON.stringify(name);
    lines.push("headers: {", ...input.headers.map((h) => `  ${key(h.name)}: ${JSON.stringify(h.value)},`), "},");
  }
  if (input.method !== "HEAD" && input.body !== null && input.body !== "") {
    const form = input.headers.some((h) => h.name.toLowerCase() === "content-type" && /^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(h.value.trim()));
    if (form) lines.push(`data: new URLSearchParams(${JSON.stringify(input.body)}),`);
    else {
      // Already-serialized JSON stays text: no object-literal prototype setter
      // or JavaScript number conversion can change the user's original body.
      lines.push(`data: ${JSON.stringify(input.body)},`);
      // Axios otherwise turns invalid JSON text into a JSON string. Send uses
      // the exact text, including valid scalar JSON such as null or "hello".
      if (isJsonType(input)) lines.push("transformRequest: [(data) => data],");
    }
  }
  if (parts) lines.push("data: form,");
  const data = parts && formData(parts);
  // API Studio displays error responses too, instead of treating their status
  // as a transport error. Keep that behavior in the copied axios request.
  lines.push("validateStatus: () => true,");
  return ['import axios from "axios";', ...(data?.imports ?? []), "", ...(data?.code ?? []), "const response = await axios({", ...lines.map((line) => `  ${line}`), "});", "console.log(response.status, response.data);"].join("\n");
}

function pyLiteral(value: unknown, depth = 0): string {
  const pad = "    ".repeat(depth + 1);
  const end = "    ".repeat(depth);
  if (value === null) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return value.length ? `[\n${value.map((v) => `${pad}${pyLiteral(v, depth + 1)},`).join("\n")}\n${end}]` : "[]";
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length ? `{\n${entries.map(([k, v]) => `${pad}${JSON.stringify(k)}: ${pyLiteral(v, depth + 1)},`).join("\n")}\n${end}}` : "{}";
}

function python(input: HttpSendInput, form: FormPart[] | null): string {
  const args = [JSON.stringify(input.url)];
  if (input.headers.length) args.push(`headers={\n${input.headers.map((h) => `        ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`).join("\n")}\n    }`);
  if (input.body !== null && input.body !== "") {
    const json = parsedJson(input);
    args.push(json === undefined ? `data=${JSON.stringify(input.body)}` : `json=${pyLiteral(json, 1)}`);
  }
  if (form) {
    // Under files=, a value with None for its file name is an ordinary field: requests sends the lot as multipart even with no file in it.
    const row = (part: FormPart) =>
      isFile(part)
        ? `(${JSON.stringify(baseName(part.file.fileName))}, open(${JSON.stringify(part.file.fileName)}, "rb"), ${JSON.stringify(partType(part))})`
        : `(None, ${JSON.stringify(part.value)}${part.contentType ? `, ${JSON.stringify(part.contentType)}` : ""})`;
    args.push(`files=[\n${form.map((part) => `        (${JSON.stringify(part.name)}, ${row(part)}),`).join("\n")}\n    ]`);
  }
  return ["import requests", "", `response = requests.${input.method.toLowerCase()}(`, ...args.map((a) => `    ${a},`), ")", "print(response.status_code, response.text)"].join("\n");
}

/** A part with a type of its own, or a file: Go's form writer takes those by their headers. */
const goPart = (part: FormPart) => {
  const quoted = (text: string) => `\\"${text.replace(/[\\"]/g, "_")}\\"`;
  const disposition = `"form-data; name=${quoted(part.name)}${isFile(part) ? `; filename=${quoted(baseName(part.file.fileName))}` : ""}"`;
  return [
    `\tpart, _ = form.CreatePart(textproto.MIMEHeader{"Content-Disposition": {${disposition}}, "Content-Type": {${JSON.stringify(partType(part))}}})`,
    ...(isFile(part) ? [`\tfile, err = os.Open(${JSON.stringify(part.file.fileName)})`, "\tif err != nil {", "\t\tpanic(err)", "\t}", "\tio.Copy(part, file)", "\tfile.Close()"] : [`\tio.WriteString(part, ${JSON.stringify(part.value)})`]),
  ];
};

function go(input: HttpSendInput, form: FormPart[] | null): string {
  const hasBody = input.body !== null && input.body !== "";
  const files = form?.some(isFile);
  const typed = form?.some((part) => isFile(part) || part.contentType);
  const lines = [
    "package main",
    "",
    "import (",
    ...(form ? ['\t"bytes"'] : []),
    '\t"fmt"',
    '\t"io"',
    ...(form ? ['\t"mime/multipart"'] : []),
    '\t"net/http"',
    ...(typed ? ['\t"net/textproto"'] : []),
    ...(files ? ['\t"os"'] : []),
    ...(hasBody ? ['\t"strings"'] : []),
    ")",
    "",
    "func main() {",
    ...(hasBody ? [`\tbody := strings.NewReader(${JSON.stringify(input.body)})`] : []),
    ...(form
      ? [
          "\tbody := &bytes.Buffer{}",
          "\tform := multipart.NewWriter(body)",
          ...(typed ? ["\tvar part io.Writer"] : []),
          ...(files ? ["\tvar file *os.File", "\tvar err error"] : []),
          ...form.flatMap((part) => (isFile(part) || part.contentType ? goPart(part) : [`\tform.WriteField(${JSON.stringify(part.name)}, ${JSON.stringify(part.value)})`])),
          "\tform.Close()",
          "",
        ]
      : []),
    `\treq, err := http.NewRequest(${JSON.stringify(input.method)}, ${JSON.stringify(input.url)}, ${hasBody || form ? "body" : "nil"})`,
    "\tif err != nil {",
    "\t\tpanic(err)",
    "\t}",
    ...input.headers.map((h) => `\treq.Header.Add(${JSON.stringify(h.name)}, ${JSON.stringify(h.value)})`),
    ...(form ? ['\treq.Header.Set("Content-Type", form.FormDataContentType())'] : []),
    "",
    "\tres, err := http.DefaultClient.Do(req)",
    "\tif err != nil {",
    "\t\tpanic(err)",
    "\t}",
    "\tdefer res.Body.Close()",
    "",
    "\tdata, _ := io.ReadAll(res.Body)",
    "\tfmt.Println(res.Status, string(data))",
    "}",
  ];
  return lines.join("\n");
}

/** `parts`: a multipart body's, as resolveRequest gives them. */
export function generateSnippet(language: SnippetLanguage, input: HttpSendInput, parts: FormPart[] | null = null): string {
  switch (language) {
    case "curl":
      return curl(input, parts);
    case "fetch":
      return fetchCode(input, parts);
    case "axios":
      return axiosCode(input, parts);
    case "python":
      return python(input, parts);
    case "go":
      return go(input, parts);
  }
}

export const SOCKET_SNIPPET_LANGUAGES = [
  { id: "ws", label: "JavaScript ws" },
  { id: "websockets", label: "Python websockets" },
  { id: "wscat", label: "wscat" },
] as const;
export type SocketSnippetLanguage = (typeof SOCKET_SNIPPET_LANGUAGES)[number]["id"];

/** Code that opens a WebSocket request's connection, sends `message` and prints what comes. */
export function generateSocketSnippet(language: SocketSnippetLanguage, input: SocketConnectInput, message: string): string {
  const headers = Object.fromEntries(input.headers.map((header) => [header.name, header.value]));
  if (language === "wscat") {
    return ["npx wscat", `-c ${shellQuote(input.url)}`, ...input.protocols.map((name) => `-s ${shellQuote(name)}`), ...input.headers.map((h) => `-H ${shellQuote(`${h.name}: ${h.value}`)}`), ...(message ? [`-x ${shellQuote(message)}`, "-w 5"] : [])].join(" \\\n  ");
  }
  if (language === "ws") {
    const options = input.headers.length ? `, ${JSON.stringify(input.protocols)}, { headers: ${JSON.stringify(headers, null, 2)} }` : input.protocols.length ? `, ${JSON.stringify(input.protocols)}` : "";
    return [
      'import WebSocket from "ws";',
      "",
      `const socket = new WebSocket(${JSON.stringify(input.url)}${options});`,
      ...(message ? [`socket.on("open", () => socket.send(${JSON.stringify(message)}));`] : []),
      'socket.on("message", (data) => console.log(data.toString()));',
      'socket.on("close", (code, reason) => console.log("closed", code, reason.toString()));',
      'socket.on("error", console.error);',
    ].join("\n");
  }
  const args = [JSON.stringify(input.url)];
  if (input.protocols.length) args.push(`subprotocols=${pyLiteral(input.protocols, 2)}`);
  if (input.headers.length) args.push(`additional_headers=${pyLiteral(headers, 2)}`);
  return [
    "import asyncio",
    "import websockets",
    "",
    "async def main():",
    `    async with websockets.connect(${args.join(", ")}) as socket:`,
    ...(message ? [`        await socket.send(${JSON.stringify(message)})`] : []),
    "        async for data in socket:",
    "            print(data)",
    "",
    "asyncio.run(main())",
  ].join("\n");
}
