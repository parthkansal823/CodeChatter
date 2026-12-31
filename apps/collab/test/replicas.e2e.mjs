// Two live-document servers on one database, as in production with more than one: what's typed on one reaches the other, everything's saved, once where it can
// be, and nothing is lost when one of them is killed. The second is started here, on :4051; the first is the dev stack's.
//   node --env-file=../../.env test/replicas.e2e.mjs        (from apps/collab, with the dev stack running)
import { createDb, schema } from "@codechatter/db";
import { createFileAtPath, findByPath, flatten, listTree, textOf, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { eq } from "drizzle-orm";
import { spawn } from "node:child_process";
import WebSocket from "ws";
import * as Y from "yjs";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const FIRST = `${ORIGIN.replace(/^http/, "ws")}/collab`;
const PORT = 4051;
const SECOND = `ws://127.0.0.1:${PORT}`;
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
}

let second = null;
async function startSecond() {
  second = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: new URL("..", import.meta.url), env: { ...process.env, COLLAB_PORT: String(PORT), NODE_NO_WARNINGS: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  second.stderr.on("data", (text) => console.error(`      ${String(text).trim().slice(0, 300)}`));
  if (!(await until(() => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false), 60_000))) throw new Error("the second server didn't start");
}

const signedIn = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status}`);
const cookie = signedIn.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
const api = (path, init = {}) => fetch(`${ORIGIN}${path}`, { ...init, headers: { origin: ORIGIN, cookie, "content-type": "application/json" } });

const open = [];
function connect(url, name) {
  class CookieSocket extends WebSocket {
    constructor(address, protocols) {
      super(address, protocols, { headers: { cookie, origin: ORIGIN } });
    }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: CookieSocket, maxAttempts: 1 });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: "cookie" });
  provider.attach();
  const connection = { doc, synced: new Promise((resolve) => provider.on("synced", resolve)), saved: () => !provider.hasUnsyncedChanges, close: () => (provider.destroy(), socket.destroy()) };
  open.push(connection);
  return connection;
}
const text = (doc, path) => {
  const node = findByPath(doc, path);
  return node ? (textOf(doc, node.id)?.toString() ?? "") : null;
};
const paths = (doc) => flatten(listTree(doc)).map((node) => node.path).sort().join(", ");

const database = createDb(process.env.DATABASE_URL, { max: 2 });
let room = null;
try {
  await startSecond();
  room = (await (await api("/api/rooms", { method: "POST", body: JSON.stringify({ name: `Replicas ${Date.now().toString(36)}`, templateId: "blank" }) })).json()).id;
  const name = `room:${room}:files`;
  const rows = async () => (await database.db.select({ origin: schema.docUpdates.origin }).from(schema.docUpdates).where(eq(schema.docUpdates.docName, name))).map((row) => row.origin);
  const again = async () => (await rows()).filter((origin) => origin.endsWith(":store")).length;

  // One server alone: everything typed is written down, and written once.
  const a = connect(FIRST, name);
  await a.synced;
  const id = createFileAtPath(a.doc, "notes.txt", "one ");
  await sleep(6_000);
  textOf(a.doc, id).delete(0, 4);
  textOf(a.doc, id).insert(0, "first ");
  await sleep(6_000);
  record("with one server, what's typed isn't saved a second time", (await again()) === 0 && (await rows()).length >= 3, (await rows()).length);

  // Two: each way, deletions too.
  const b = connect(SECOND, name);
  await b.synced;
  record("another server opens it as it is", text(b.doc, "notes.txt") === "first ", text(b.doc, "notes.txt"));
  textOf(b.doc, id).insert(6, "second ");
  record("what's typed there arrives here", await until(() => text(a.doc, "notes.txt") === "first second "), text(a.doc, "notes.txt"));
  textOf(a.doc, id).delete(0, 6);
  const extra = createFileAtPath(a.doc, "extra.txt", "x");
  record("and what's taken out here goes there", await until(() => text(b.doc, "notes.txt") === "second " && text(b.doc, "extra.txt") === "x"), text(b.doc, "notes.txt"));
  trash(b.doc, extra);
  await until(() => text(a.doc, "extra.txt") === null);

  // The second is killed just after somebody typed on it.
  textOf(b.doc, id).insert(7, "last words");
  const arrived = await until(() => text(a.doc, "notes.txt") === "second last words");
  second.kill("SIGKILL");
  record("a server that's killed takes nothing with it", arrived, text(a.doc, "notes.txt"));
  await sleep(6_000);
  const expected = paths(a.doc);
  for (const connection of open) connection.close();
  await sleep(4_000);

  const back = connect(FIRST, name);
  await back.synced;
  record("everything's there when it's opened again", text(back.doc, "notes.txt") === "second last words" && paths(back.doc) === expected, `${text(back.doc, "notes.txt")} | ${paths(back.doc)}`);
} catch (error) {
  record("the flow completes", false, error instanceof Error ? error.stack : String(error));
} finally {
  for (const connection of open) connection.close();
  second?.kill("SIGKILL");
  if (room) record("its room is removed", (await api(`/api/rooms/${room}`, { method: "DELETE" })).status === 204);
  await database.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
