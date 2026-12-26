/**
 * A room's files for an agent that isn't in the sandbox (the API's MCP door, apps/api/src/agents/): it reads and changes the live
 * document, so people see its edits as they'd see each other's, and the sandbox needn't be running unless it runs a command. The API
 * has checked what it may do. The first change in a while is preceded by a checkpoint in History.
 */
import { AGENT_LIMITS, type RoomFilesInput, type RoomFilesOutput } from "@codechatter/contracts";
import { createFileAtPath, findByPath, flatten, listTree, setFileText, textOf, trash } from "@codechatter/workspace-model";
import type * as Y from "yjs";

import { Collector, ended } from "./databases.js";
import { JAIL, ROOM_TOOLS_PATH } from "./plans.js";
import type { RoomSession } from "./room-session.js";
import { exitCodeOnceEnded } from "./sandbox.js";

const no = (text: string): RoomFilesOutput => ({ ok: false, text });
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

async function command(session: RoomSession, input: Extract<RoomFilesInput, { op: "command" }>): Promise<RoomFilesOutput> {
  const now = running.get(session) ?? 0;
  if (now >= AGENT_LIMITS.commandsAtOnce) return no(`${now} commands are already running in this room for agents. Wait for one to finish.`);
  running.set(session, now + 1);
  try {
    return await execute(session, input);
  } finally {
    running.set(session, running.get(session)! - 1);
  }
}

async function execute(session: RoomSession, input: Extract<RoomFilesInput, { op: "command" }>): Promise<RoomFilesOutput> {
  const script = `umask 002; ${ROOM_TOOLS_PATH}cd "/workspace/$1" || exit 1; exec timeout -k 5 ${AGENT_LIMITS.commandSeconds} bash -c "$2"`;
  const handle = await session.sandbox.exec([JAIL, "sh", "-c", script, "cc-agent", input.folder ?? "", input.command], { tty: false });
  const output = new Collector(2 * 1024 * 1024);
  handle.demux(output, output);
  await ended(handle.stream);
  const code = await exitCodeOnceEnded(handle);
  handle.stream.destroy();
  const said = middleCut(output.text().trimEnd(), AGENT_LIMITS.outputChars) || "(It printed nothing.)";
  if (code === 124 || code === 137) return no(`It was stopped after ${AGENT_LIMITS.commandSeconds} seconds.\n${said}`);
  return code === 0 ? yes(said) : no(`Exit code ${code}.\n${said}`);
}

export async function roomFiles(session: RoomSession, input: RoomFilesInput): Promise<RoomFilesOutput> {
  await session.sync.synced();
  const { doc } = session.sync;
  if (input.op === "list") return listRoomFiles(doc);
  if (input.op === "read") return readRoomFile(doc, input);
  if (input.op === "search") return searchRoomFiles(doc, input);
  try {
    await checkpoint(session);
  } catch {
    return no("Nothing was changed: History couldn't save a checkpoint first. Try again.");
  }
  if (input.op === "write") return writeRoomFile(doc, input);
  if (input.op === "edit") return editRoomFile(doc, input);
  if (input.op === "delete") return deleteRoomFile(doc, input.path);
  await session.ready();
  await session.sync.flush();
  return command(session, input);
}
