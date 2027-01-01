/**
 * A room's files for an agent that isn't in the sandbox (the API's MCP door, apps/api/src/agents/): it reads and changes the live
 * document, so people see its edits as they'd see each other's, and the sandbox needn't be running unless it runs a command. The API
 * has checked what it may do. The first change in a while is preceded by a checkpoint in History.
 */
import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

import { AGENT_LIMITS, isPrivateFile, type LiveCommandLine, type RoomExportPage, type RoomFilesData, type RoomFilesInput, type RoomFilesOutput } from "@codechatter/contracts";
import { createBinaryFileAtPath, createFileAtPath, findByPath, flatten, listTree, setBlob, setFileText, textOf, trash } from "@codechatter/workspace-model";
import type * as Y from "yjs";

import { Collector, ended } from "./databases.js";
import { JAIL, ROOM_TOOLS_PATH } from "./plans.js";
import type { RoomSession } from "./room-session.js";
import { exitCodeOnceEnded } from "./sandbox.js";

const no = (text: string, reason?: RoomFilesOutput["reason"], data?: RoomFilesData): RoomFilesOutput => ({ ok: false, text, ...(reason && { reason }), ...(data && { data }) });
const yes = (text: string): RoomFilesOutput => ({ ok: true, text });
const FROM_AGENT = "agent";
/** One checkpoint covers what an agent does in one go; collab's own come every ten minutes besides. */
const CHECKPOINT_EVERY_MS = 10 * 60_000;
const checkpointed = new WeakMap<RoomSession, number>();

async function checkpoint(session: RoomSession): Promise<void> {
  if (Date.now() - (checkpointed.get(session) ?? 0) < CHECKPOINT_EVERY_MS) return;
  await session.sync.checkpoint();
  checkpointed.set(session, Date.now());
}

/** The start and the end: an error is usually at the end, and what was run at the start. */
export function middleCut(text: string, most: number): string {
  if (text.length <= most) return text;
  const half = Math.floor(most / 2);
  return `${text.slice(0, half)}\n\n[… ${(text.length - 2 * half).toLocaleString("en")} characters left out …]\n\n${text.slice(-half)}`;
}

const lineCount = (text: string) => (text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0);
const many = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;

export function listRoomFiles(doc: Y.Doc): RoomFilesOutput {
  const nodes = flatten(listTree(doc));
  const files = nodes.filter((node) => node.kind === "file");
  const empty = nodes.filter((node) => node.kind === "folder" && !flatten(node.children).some((child) => child.kind === "file"));
  if (files.length + empty.length === 0) return yes("The room has no files yet.");
  const lines = [...files.map((node) => (node.blob ? `${node.path} (binary, ${node.blob.size.toLocaleString("en")} bytes)` : node.path)), ...empty.map((node) => `${node.path}/ (empty folder)`)].sort();
  const left = lines.length - AGENT_LIMITS.files;
  return yes([...lines.slice(0, AGENT_LIMITS.files), ...(left > 0 ? [`… and ${many(left, "more file", "more files")}. Search for what you need.`] : [])].join("\n"));
}

function textFile(doc: Y.Doc, path: string): { id: string; text: string } | RoomFilesOutput {
  const node = findByPath(doc, path);
  if (!node) return no(`There's no ${path} in this room. List the files to see what there is.`);
  if (node.kind === "folder") return no(`${path} is a folder.`);
  if (node.blob) return no(`${path} is a binary file, so its text can't be read.`);
  return { id: node.id, text: textOf(doc, node.id)?.toString() ?? "" };
}

export function readRoomFile(doc: Y.Doc, input: Extract<RoomFilesInput, { op: "read" }>): RoomFilesOutput {
  const file = textFile(doc, input.path);
  if ("ok" in file) return file;
  if (!file.text) return yes(`${input.path} is empty.`);
  const all = file.text.split("\n");
  const total = lineCount(file.text);
  if (input.line > total) return no(`${input.path} has ${many(total, "line")}.`);
  let text = all.slice(input.line - 1, input.line - 1 + input.lines).join("\n");
  let last = Math.min(total, input.line - 1 + input.lines);
  if (text.length > AGENT_LIMITS.readChars) {
    text = text.slice(0, AGENT_LIMITS.readChars);
    last = input.line + lineCount(text) - 1;
  }
  // Said first, so that the file's own words can't be taken for it.
  return yes(input.line === 1 && last === total ? text : `[Lines ${input.line} to ${last} of ${total}. Read on from line ${last + 1} if you need more.]\n${text}`);
}

export function searchRoomFiles(doc: Y.Doc, input: Extract<RoomFilesInput, { op: "search" }>): RoomFilesOutput {
  const wanted = input.matchCase ? input.query : input.query.toLowerCase();
  const found: string[] = [];
  let total = 0;
  for (const node of flatten(listTree(doc))) {
    if (node.kind !== "file" || node.blob) continue;
    const lines = (textOf(doc, node.id)?.toString() ?? "").split("\n");
    for (const [index, line] of lines.entries()) {
      if (!(input.matchCase ? line : line.toLowerCase()).includes(wanted)) continue;
      total += 1;
      if (found.length < AGENT_LIMITS.matches) found.push(`${node.path}:${index + 1}: ${line.trim().slice(0, 300)}`);
    }
  }
  if (!total) return yes("Nothing in the room's files has that.");
  return yes([...found, ...(total > found.length ? [`… and ${many(total - found.length, "more match", "more matches")}. Search for something longer.`] : [])].join("\n"));
}

/** Text without the mark some Windows programs put at a file's start (BOM). The sandbox drops it, so if it counted, a file would seem changed for nothing. */
const bare = (text: string): string => (text.startsWith("\ufeff") ? text.slice(1) : text);
/** A text file's version. The sync tool works out the same from the file on its disk (apps/web/public/cc.mjs). */
export const versionOf = (text: string): string => createHash("sha256").update(bare(text), "utf8").digest("hex");

/** Every file with its size and version, for a program. */
export function listDetails(doc: Y.Doc): RoomFilesOutput {
  const files = flatten(listTree(doc)).filter((node) => node.kind === "file").sort((a, b) => (a.path < b.path ? -1 : 1));
  const shown = files.slice(0, AGENT_LIMITS.files).map((node) => {
    if (node.blob) return { path: node.path, size: node.blob.size, version: node.blob.sha256, binary: true as const };
    const text = textOf(doc, node.id)?.toString() ?? "";
    return { path: node.path, size: Buffer.byteLength(text), version: versionOf(text) };
  });
  return { ok: true, text: many(files.length, "file"), data: { list: { files: shown, more: files.length - shown.length } } };
}

export function readRoomFiles(doc: Y.Doc, paths: readonly string[]): RoomFilesOutput {
  const read: NonNullable<RoomFilesData["read"]> = { files: [], left: [] };
  let size = 0;
  for (const path of paths) {
    const node = findByPath(doc, path);
    if (node?.kind !== "file") read.left.push({ path, why: "missing" });
    else if (node.blob) read.left.push({ path, why: "binary", version: node.blob.sha256 });
    else {
      const content = bare(textOf(doc, node.id)?.toString() ?? "");
      // At least one, however long, or it could never be read.
      if (read.files.length > 0 && size + content.length > AGENT_LIMITS.answerChars) read.left.push({ path, why: "next" });
      else {
        size += content.length;
        read.files.push({ path, content, version: versionOf(content) });
      }
    }
  }
  return { ok: true, text: many(read.files.length, "file"), data: { read } };
}

/** What one text file may be: past this the answer would hold up the runner. No editor opens one this long either. */
const EXPORT_FILE_CHARS = 25_000_000;
const EXPORT_PAGE_FILES = 500;

/** A page of all the room's files, in one fixed order, whatever they're called: for the API's export of an organisation. */
export function exportRoomFiles(doc: Y.Doc, after?: string, only?: "private"): RoomFilesOutput {
  // Two people can make the same path at the same moment, so the place in the list goes by the file's id too.
  const files = flatten(listTree(doc))
    .filter((node) => node.kind === "file" && (!only || isPrivateFile(node.path)))
    .map((node) => ({ node, key: `${node.path}\0${node.id}` }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const from = after === undefined ? 0 : files.findIndex(({ key }) => key > after);
  const page: RoomExportPage = { files: [], next: null };
  let size = 0;
  for (const { node, key } of from === -1 ? [] : files.slice(from)) {
    const text = node.blob ? "" : (textOf(doc, node.id)?.toString() ?? "");
    const fits = text.length <= EXPORT_FILE_CHARS;
    // At least one, however long, or it would never get past it.
    if (page.files.length > 0 && (page.files.length >= EXPORT_PAGE_FILES || (fits && size + text.length > AGENT_LIMITS.answerChars))) return { ok: true, text: "", data: { export: page } };
    if (node.blob) page.files.push({ path: node.path, size: node.blob.size, blob: node.blob.sha256 });
    else {
      page.files.push({ path: node.path, size: Buffer.byteLength(text), ...(fits && { text }) });
      if (fits) size += text.length;
    }
    page.next = key;
  }
  page.next = null;
  return { ok: true, text: "", data: { export: page } };
}

/** All of it, or none: a file that isn't as the change says it was is somebody's work. */
export function changeRoomFiles(doc: Y.Doc, input: Extract<RoomFilesInput, { op: "change" }>): RoomFilesOutput {
  const conflicts: string[] = [];
  const coming = [...input.write, ...input.stored];
  const writing = new Set(coming.map(({ path }) => path));
  const removing = new Set(input.remove.map(({ path }) => path));
  for (const { path, was } of [...coming, ...input.remove]) {
    const node = findByPath(doc, path);
    if (was === undefined) continue;
    // Removing what's gone already isn't a disagreement.
    if (!node && removing.has(path)) continue;
    const now = !node ? null : node.kind === "folder" ? "" : node.blob ? node.blob.sha256 : versionOf(textOf(doc, node.id)?.toString() ?? "");
    if (now !== was) conflicts.push(path);
  }
  if (conflicts.length > 0) return no(`Nothing was changed: ${many(conflicts.length, "file has", "files have")} changed in the room since.`, "conflict", { conflicts });
  for (const path of writing) {
    if (findByPath(doc, path)?.kind === "folder") return no(`${path} is a folder.`);
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join("/");
      if (writing.has(parent) || (findByPath(doc, parent)?.kind === "file" && !removing.has(parent))) return no(`${parent} is a file, so nothing can go in it.`);
    }
  }
  doc.transact(() => {
    for (const path of removing) {
      const node = findByPath(doc, path);
      if (node) trash(doc, node.id);
    }
    for (const { path, content: given } of input.write) {
      const content = bare(given);
      const node = findByPath(doc, path);
      if (!node) createFileAtPath(doc, path, content, null);
      else if (node.blob) {
        trash(doc, node.id);
        createFileAtPath(doc, path, content, null);
      } else setFileText(doc, node.id, content);
    }
    for (const { path, blob } of input.stored) {
      const node = findByPath(doc, path);
      if (node?.blob) setBlob(doc, node.id, blob);
      else {
        // The text it was stays in the bin, as people may have written in it.
        if (node) trash(doc, node.id);
        createBinaryFileAtPath(doc, path, blob, null);
      }
    }
  }, FROM_AGENT);
  return { ok: true, text: `Changed ${many(writing.size + removing.size, "file")}.`, data: { change: { versions: Object.fromEntries([...input.write.map(({ path, content }) => [path, versionOf(content)]), ...input.stored.map(({ path, blob }) => [path, blob.sha256])]) } } };
}

export function writeRoomFile(doc: Y.Doc, input: Extract<RoomFilesInput, { op: "write" }>): RoomFilesOutput {
  const node = findByPath(doc, input.path);
  if (node?.kind === "folder") return no(`${input.path} is a folder.`);
  // A file can't have files in it.
  const parts = input.path.split("/");
  for (let index = 1; index < parts.length; index += 1) {
    const parent = parts.slice(0, index).join("/");
    if (findByPath(doc, parent)?.kind === "file") return no(`${parent} is a file, so nothing can go in it.`);
  }
  doc.transact(() => {
    if (node) setFileText(doc, node.id, input.content);
    else createFileAtPath(doc, input.path, input.content, null);
  }, FROM_AGENT);
  return yes(`${node ? "Replaced" : "Made"} ${input.path}, ${many(lineCount(input.content), "line")}.`);
}

export function editRoomFile(doc: Y.Doc, input: Extract<RoomFilesInput, { op: "edit" }>): RoomFilesOutput {
  const file = textFile(doc, input.path);
  if ("ok" in file) return file;
  const times = file.text.split(input.oldText).length - 1;
  if (times === 0) return no(`${input.path} doesn't have that text. Someone may have changed it: read it again.`);
  if (times > 1 && !input.all) return no(`${input.path} has that text ${times} times. Give more of what's around it, or say to replace them all.`);
  doc.transact(() => setFileText(doc, file.id, file.text.split(input.oldText).join(input.newText)), FROM_AGENT);
  return yes(`Changed ${input.path}${times > 1 ? ` in ${times} places` : ""}.`);
}

export function deleteRoomFile(doc: Y.Doc, path: string): RoomFilesOutput {
  const node = findByPath(doc, path);
  if (!node) return no(`There's no ${path} in this room.`);
  doc.transact(() => trash(doc, node.id), FROM_AGENT);
  return yes(`Moved ${path} to the room's bin, where people can restore it.`);
}

/** How many of agents' commands are running in each room. */
const running = new WeakMap<RoomSession, number>();

type Command = Extract<RoomFilesInput, { op: "command" }>;

async function inTurn<T>(session: RoomSession, work: () => Promise<T>): Promise<T | RoomFilesOutput> {
  const now = running.get(session) ?? 0;
  if (now >= AGENT_LIMITS.commandsAtOnce) return no(`${now} commands are already running in this room for agents. Wait for one to finish.`, "busy");
  running.set(session, now + 1);
  try {
    return await work();
  } finally {
    running.set(session, running.get(session)! - 1);
  }
}

/** `pidFile`: where to write its process id, for one that can be stopped. */
const start = (session: RoomSession, input: Command, pidFile = "/dev/null") => {
  const script = `umask 002; ${ROOM_TOOLS_PATH}cd "/workspace/$1" || exit 1; echo $$ > "$3"; exec timeout -k 5 ${AGENT_LIMITS.commandSeconds} bash -c "$2"`;
  return session.sandbox.exec([JAIL, "sh", "-c", script, "cc-agent", input.folder ?? "", input.command, pidFile], { tty: false, program: true });
};
/** What `timeout` ends with when it had to stop the command. */
const tookTooLong = (code: number | null) => code === 124 || code === 137;

async function execute(session: RoomSession, input: Command): Promise<RoomFilesOutput> {
  const handle = await start(session, input);
  const output = new Collector(2 * 1024 * 1024);
  handle.demux(output, output);
  await ended(handle.stream);
  const code = await exitCodeOnceEnded(handle);
  handle.stream.destroy();
  const said = middleCut(output.text().trimEnd(), AGENT_LIMITS.outputChars) || "(It printed nothing.)";
  const timedOut = tookTooLong(code);
  const data = { command: { exitCode: code, output: middleCut(output.text(), AGENT_LIMITS.outputChars), timedOut } };
  if (timedOut) return no(`It was stopped after ${AGENT_LIMITS.commandSeconds} seconds.\n${said}`, undefined, data);
  return code === 0 ? { ok: true, text: said, data } : no(`Exit code ${code}.\n${said}`, undefined, data);
}

/** What may wait for a reader before the program is held back. */
const HOLD_AT = 1024 * 1024;
const BEAT_MS = 15_000;

/**
 * Runs a command and answers with what it prints as it prints it, as LiveCommandLines. A program that prints faster than it's read waits, and one whose
 * reader has left is stopped. Returns an answer, and has sent nothing, if it couldn't start.
 */
export async function liveCommand(session: RoomSession, input: Command, res: ServerResponse): Promise<RoomFilesOutput | null> {
  await session.sync.synced();
  return inTurn(session, async () => {
    if (res.destroyed) return null;
    const pidFile = `/tmp/cc-agent-${randomUUID()}.pid`;
    const handle = await start(session, input, pidFile);
    const after = (script: string) => void session.sandbox.exec(["sh", "-c", script, "cc-agent", pidFile], { tty: false }).then(({ stream }) => stream.resume(), () => {});
    // Told to end, `timeout` tells all that the command started, and ends what hasn't after five seconds. It may not have written its id yet.
    const stop = () => after('for try in 1 2 3 4 5 6 7 8 9 10; do [ -s "$1" ] && break; sleep 0.2; done; kill "$(cat "$1")" 2>/dev/null; rm -f "$1"');
    if (res.destroyed) {
      stop();
      handle.stream.destroy();
      return null;
    }
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    res.flushHeaders();
    const say = (line: LiveCommandLine) => void (res.destroyed || res.write(`${JSON.stringify(line)}\n`));
    let over = false;
    res.once("close", () => {
      if (over) return;
      stop();
      handle.stream.destroy();
    });
    res.on("drain", () => handle.stream.resume());
    const beat = setInterval(() => {
      session.touch();
      if (!res.destroyed) res.write("\n");
    }, BEAT_MS);
    let left: number = AGENT_LIMITS.liveChars;
    let cut = false;
    const print = (text: string) => {
      if (text.length > left) cut = true;
      const shown = text.slice(0, left);
      left -= shown.length;
      if (shown) say({ type: "output", text: shown });
      if (res.writableLength > HOLD_AT) handle.stream.pause();
    };
    // Each has its own half of a letter that came in two pieces.
    const outputs = [new StringDecoder("utf8"), new StringDecoder("utf8")].map((decoder) => ({
      decoder,
      to: new Writable({
        write(chunk: Buffer, _encoding, done) {
          print(decoder.write(chunk));
          done();
        },
      }),
    }));
    try {
      handle.demux(outputs[0]!.to, outputs[1]!.to);
      await ended(handle.stream);
      for (const { decoder } of outputs) print(decoder.end());
      const exitCode = res.destroyed ? null : await exitCodeOnceEnded(handle);
      say({ type: "end", exitCode, timedOut: tookTooLong(exitCode), cut });
      if (!res.destroyed) after('rm -f "$1"');
    } finally {
      over = true;
      clearInterval(beat);
      handle.stream.destroy();
      res.end();
    }
    return null;
  });
}

export async function roomFiles(session: RoomSession, input: RoomFilesInput): Promise<RoomFilesOutput> {
  await session.sync.synced();
  const { doc } = session.sync;
  if (input.op === "list") return input.details ? listDetails(doc) : listRoomFiles(doc);
  if (input.op === "readMany") return readRoomFiles(doc, input.paths);
  if (input.op === "read") return readRoomFile(doc, input);
  if (input.op === "export") return exportRoomFiles(doc, input.after, input.only);
  if (input.op === "search") return searchRoomFiles(doc, input);
  try {
    await checkpoint(session);
  } catch {
    return no("Nothing was changed: History couldn't save a checkpoint first. Try again.");
  }
  if (input.op === "write") return writeRoomFile(doc, input);
  if (input.op === "change") return changeRoomFiles(doc, input);
  if (input.op === "edit") return editRoomFile(doc, input);
  if (input.op === "delete") return deleteRoomFile(doc, input.path);
  await session.ready();
  await session.sync.flush();
  return inTurn(session, () => execute(session, input));
}
