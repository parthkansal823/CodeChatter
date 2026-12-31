// Things no page of ours sends, from people who may only look and from people who may edit: messages that aren't what they say, frames cut short, and
// documents holding the wrong kinds of thing. Whoever sent them may lose their own connection. Everyone else's room must stay as it was, so after each of
// them the server has to be the same process, and someone has to be able to open the room and see an edit. It starts a collab server of its own, so the
// dev stack isn't what falls over, and a public room of its own, which it deletes.
//   node --env-file=../../.env test/odd-messages.e2e.mjs        (from apps/collab, with the dev stack running)
import { createFile, flatten, listTree, textOf } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import * as Y from "yjs";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4063;
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 240)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function signIn(email) {
  const res = await fetch(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ email, password: "codechatter123" }),
  });
  if (!res.ok) throw new Error(`sign-in ${email}: ${res.status}`);
  return res.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}
async function api(cookie, path, method = "GET", body) {
  const res = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: { origin: ORIGIN, cookie, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let server = null;
let said = "";
async function start() {
  said = "";
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, COLLAB_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said = (said + chunk).slice(-20_000)));
  server = child;
  for (let i = 0; i < 200 && child.exitCode === null; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/`).then((res) => res.ok, () => false)) return;
    await sleep(100);
  }
  throw new Error(`the collab server didn't start: ${said.slice(-600)}`);
}

/** A browser-like connection to one of the room's documents, straight to this suite's own server. */
function connect(cookie, name) {
  class CookieSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { headers: { cookie, origin: ORIGIN } });
    }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${PORT}`, WebSocketPolyfill: CookieSocket, maxAttempts: 1 });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: "cookie" });
  provider.attach();
  const messages = [];
  provider.on("stateless", ({ payload }) => messages.push(JSON.parse(payload)));
  const synced = new Promise((resolve) => {
    provider.on("synced", () => resolve(true));
    setTimeout(() => resolve(false), 8000);
  });
  return { doc, provider, socket, messages, synced, close: () => (provider.destroy(), socket.destroy()) };
}

/** Whether the room still works for someone else: the same process, and one person's edit reaches another. */
let edits = 0;
async function stillThere() {
  const pid = server.pid;
  await sleep(300);
  if (server.exitCode !== null) return { ok: false, detail: `the server stopped (${server.exitCode}): ${said.split("\n").filter((line) => /Error/.test(line)).slice(-2).join(" ")}` };
  const [one, two] = [connect(owner, `room:${room}:tasks`), connect(owner, `room:${room}:tasks`)];
  try {
    if (!(await one.synced) || !(await two.synced)) return { ok: false, detail: "nobody can open the room" };
    const mark = `edit ${++edits}`;
    one.doc.getMap("suite").set("mark", mark);
    for (let i = 0; i < 50 && two.doc.getMap("suite").get("mark") !== mark; i++) await sleep(50);
    return { ok: two.doc.getMap("suite").get("mark") === mark && server.pid === pid && server.exitCode === null, detail: `the last mark seen was ${two.doc.getMap("suite").get("mark")}` };
  } finally {
    one.close();
    two.close();
  }
}
async function check(name, act) {
  if (server?.exitCode !== null) await start();
  await act();
  const { ok, detail } = await stillThere();
  record(name, ok, ok ? "" : detail);
}

const text = new TextEncoder();
const number = (value) => {
  const out = [];
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    if (rest < 128) return [...out, rest];
    out.push((rest % 128) + 128);
  }
};
const words = (value) => [...number(text.encode(value).length), ...text.encode(value)];
const bytes = (value) => [...number(value.length), ...value];
const SYNC = 0;
const AWARENESS = 1;

const [owner, visitor] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
let room = null;
try {
  const made = await api(owner, "/api/rooms", "POST", { name: "Odd messages", description: "", templateId: "blank", visibility: "public", joinPolicy: "invite" });
  room = made.body.id;
  await start();

  // Someone who isn't in the room and may only look at it.
  const files = `room:${room}:files`;
  const send = (cookie, payload, name = files) => async () => {
    const person = connect(cookie, name);
    if (!(await person.synced)) throw new Error("couldn't open the room to begin with");
    person.provider.sendStateless(payload);
    await sleep(400);
    person.close();
  };
  // What JSON can hold that can't be made into text.
  const NOT_TEXT = { toString: null, valueOf: null };
  await check("a visitor's checkpoint request with no text for its id", send(visitor, JSON.stringify({ type: "checkpoint", request: NOT_TEXT })));
  await check("a visitor's question about lines with no text for its id", send(visitor, JSON.stringify({ type: "line-story", request: NOT_TEXT })));
  await check("a note about an AI's change that isn't one", send(owner, JSON.stringify({ type: "ai-edit", client: NOT_TEXT, clock: -1, length: "all" })));
  for (const payload of ["", "null", "[]", "7", '"checkpoint"', '{"type":{}}', "{"]) await send(visitor, payload)();
  await check("messages that aren't objects", async () => {});

  // What someone sends before they've said who they are is held in memory, so there's an end to it. Once they have, they may paste a lot.
  const stranger = new WebSocket(`ws://127.0.0.1:${PORT}`);
  let cut = false;
  stranger.on("error", () => {});
  stranger.on("close", () => (cut = true));
  await new Promise((resolve) => stranger.once("open", resolve));
  stranger.send(Buffer.alloc(20 * 1024 * 1024), { fin: false });
  for (let i = 0; i < 60 && !cut; i++) await sleep(50);
  record("a stranger's large message isn't waited for", cut);
  stranger.terminate();
  await check("a large paste by someone who may edit", async () => {
    const person = connect(owner, files);
    await person.synced;
    const large = createFile(person.doc, { name: "large.txt", content: "z".repeat(3_000_000) });
    const other = connect(owner, files);
    await other.synced;
    for (let i = 0; i < 60 && String(textOf(other.doc, large) ?? "").length !== 3_000_000; i++) await sleep(50);
    record("someone else has all of it", String(textOf(other.doc, large) ?? "").length === 3_000_000);
    person.close();
    other.close();
  });
  await check("the document asked for over and over, by a visitor who isn't reading", async () => {
    const memory = async () => Number(/^codechatter_process_resident_memory_bytes\S* (\S+)/m.exec(await fetch(`http://127.0.0.1:${PORT}/metrics`, { headers: { authorization: `Bearer ${process.env.METRICS_TOKEN ?? ""}` } }).then((answer) => answer.text()))?.[1] ?? 0);
    const person = connect(visitor, files);
    await person.synced;
    const before = await memory();
    const socket = person.socket.webSocket;
    socket.pause();
    for (let i = 0; i < 110; i++) socket.send(new Uint8Array([...words(files), SYNC, 0, ...bytes([0])]));
    await sleep(1500);
    const more = Math.round(((await memory()) - before) / 1e6);
    record("doesn't fill the server's memory", before > 0 && more < 250, `${more} MB more`);
    socket.terminate();
    person.close();
  });

  // An id that isn't text is still answered.
  const asker = connect(visitor, files);
  await asker.synced;
  asker.provider.sendStateless(JSON.stringify({ type: "checkpoint", request: 7 }));
  for (let i = 0; i < 40 && !asker.messages.length; i++) await sleep(50);
  record("one that's wrong is answered, and says so", asker.messages[0]?.type === "checkpoint" && asker.messages[0]?.ok === false, JSON.stringify(asker.messages[0] ?? null));
  asker.close();

  // Frames that stop halfway, or hold no document's changes.
  const frames = {
    "a sync message with nothing in it": [...words(files), SYNC],
    "a state that can't be read": [...words(files), SYNC, 0, ...bytes([255, 255, 255])],
    "an edit that can't be read": [...words(files), SYNC, 2, ...bytes([9, 9, 9, 9, 9, 9, 9, 9])],
    "an edit that's cut short": [...words(files), SYNC, 2, 200, 1],
    "presence that can't be read": [...words(files), AWARENESS, ...bytes([5, 1, 1])],
    "presence that isn't JSON": [...words(files), AWARENESS, ...bytes([1, 7, 1, ...words("{nope")])],
    "a kind of message there isn't": [...words(files), 99, 1, 2, 3],
    "a server's own message": [...words(files), 6, ...words("hello")],
    "half a document's name": [200, 1, 65],
    "nothing at all": [],
  };
  for (const [name, frame] of Object.entries(frames)) {
    await check(name, async () => {
      const person = connect(owner, files);
      await person.synced;
      person.socket.webSocket?.send(Uint8Array.from(frame));
      await sleep(200);
      person.close();
    });
  }

  // Someone who may edit, with a program of their own writing in the documents.
  const wrongKinds = () => [5, "words", null, true, [1, [2]], { toString: null }, new Y.Array(), new Y.Text("text"), new Y.Map([["kind", NOT_TEXT], ["name", NOT_TEXT], ["parentId", 4], ["createdAt", "soon"], ["trashedAt", {}], ["blob", []]])];
  const kept = {};
  await check("files that are the wrong kind of thing, renamed, moved and asked about", async () => {
    const person = connect(owner, files);
    await person.synced;
    const { doc } = person;
    kept.file = createFile(doc, { name: "kept.txt", content: "kept" });
    wrongKinds().forEach((value, index) => doc.transact(() => {
      doc.getMap("nodes").set(`odd-${index}`, value);
      doc.getMap("contents").set(`odd-${index}`, wrongKinds()[index]);
      doc.getMap("meta").set(`odd-${index}`, wrongKinds()[index]);
    }));
    await sleep(200);
    // Names and folders that were never text, changed: what they were is part of what automations are told.
    const entry = new Y.Map([["kind", "file"], ["name", { toString: null }], ["parentId", { toString: null }]]);
    doc.getMap("nodes").set("odd-named", entry);
    await sleep(100);
    entry.set("name", "now-text.txt");
    entry.set("parentId", "odd-named");
    await sleep(300);
    person.provider.sendStateless(JSON.stringify({ type: "checkpoint", request: "odd", kind: "manual", label: "With odd files" }));
    person.provider.sendStateless(JSON.stringify({ type: "line-story", request: "odd", path: "odd", ranges: [[doc.clientID, 0, 1]], words: [] }));
    await sleep(4000);
    person.close();
  });
  await check("pages that are the wrong kind of thing, put on the web and taken back", async () => {
    const person = connect(owner, `room:${room}:pages`);
    await person.synced;
    const pages = person.doc.getMap("pages");
    wrongKinds().forEach((value, index) => pages.set(`odd-page-${index}`, value));
    const entry = new Y.Map([["title", { toString: null }], ["publishToken", { toString: null }]]);
    pages.set("odd-page-named", entry);
    entry.set("publishToken", "x".repeat(40));
    await sleep(100);
    entry.set("publishToken", 5);
    await sleep(1500);
    person.close();
  });

  // Everybody out, and in again: what was written is read back from the database.
  await sleep(2500);
  const back = connect(owner, files);
  record("the room opens again, with its files", (await back.synced) && flatten(listTree(back.doc)).some((node) => node.name === "kept.txt") && String(textOf(back.doc, kept.file)) === "kept");
  back.close();
} finally {
  if (room) record("the room is deleted", (await api(owner, `/api/rooms/${room}`, "DELETE")).status < 300);
  server?.kill();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
