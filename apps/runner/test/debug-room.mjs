// What the debugger's suites share: the test room's live document, its sandbox (restarted, so it runs the image as
// built now), and people connected to the room's debugger as the API connects them.
import { PassThrough } from "node:stream";

import { signServiceToken } from "@codechatter/auth/service-token";
import { clearBreakpoints, filesDocName, findByPath, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import Docker from "dockerode";
import WebSocket from "ws";
import * as Y from "yjs";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const RUNNER = (process.env.RUNNER_URL ?? "http://127.0.0.1:4200").replace(/^http/, "ws");
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
export const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 220)}` : ""}`);
};

export const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
export const stateVector = () => Buffer.from(Y.encodeStateVector(doc)).toString("base64");

// A sandbox from an older image is only replaced when it restarts.
const restarted = await fetch(`${RUNNER.replace(/^ws/, "http")}/rooms/${ROOM}/sandbox/restart`, {
  method: "POST",
  headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-Ana", name: "Ana" })}` },
});
if (!restarted.ok) throw new Error(`restarting the sandbox failed: ${restarted.status}`);

/** One person's connection: everything they receive, and a way to wait for the next thing that matches. */
export function connect(name, mode) {
  const token = signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: `e2e-${name}`, name });
  const ws = new WebSocket(`${RUNNER}/rooms/${ROOM}/debug?mode=${mode}`, { headers: { authorization: `Bearer ${token}` } });
  const client = { ws, seen: [], waiters: [], seq: 1 };
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString());
    client.seen.push(message);
    for (const waiter of [...client.waiters]) if (waiter.test(message)) (client.waiters.splice(client.waiters.indexOf(waiter), 1), waiter.done(message));
  });
  client.open = new Promise((resolve, reject) => (ws.once("open", resolve), ws.once("error", reject)));
  client.next = (test, ms = 30_000) =>
    new Promise((done, fail) => {
      const waiter = { test, done };
      const late = new Error(`timed out waiting (${name})`); // made here, so its stack says which step waited
      client.waiters.push(waiter);
      setTimeout(() => (client.waiters.includes(waiter) ? fail(late) : null), ms);
    });
  client.cc = (command, args) => ws.send(JSON.stringify({ type: "cc", command, arguments: args }));
  client.request = (command, args) => {
    const seq = client.seq++;
    const answer = client.next((m) => m.type === "response" && m.request_seq === seq);
    ws.send(JSON.stringify({ seq, type: "request", command, arguments: args }));
    return answer;
  };
  return client;
}
const docker = new Docker();
/** A command in the room's sandbox, as the sandbox's own user, or as another (10001 is the one people's programs run as); what it printed. Docker driver only. */
export async function inSandbox(script, user) {
  const exec = await docker.getContainer(`cc-${process.env.SANDBOX_NAMESPACE ?? "dev"}-room-${ROOM.toLowerCase()}`).exec({ Cmd: ["sh", "-c", script], AttachStdout: true, AttachStderr: true, ...(user && { User: user }) });
  const stream = await exec.start({});
  const out = new PassThrough();
  let text = "";
  out.on("data", (chunk) => (text += chunk));
  docker.modem.demuxStream(stream, out, out);
  await new Promise((resolve) => stream.on("end", resolve));
  return text.trim();
}

export const isEvent = (name, test = () => true) => (m) => m.type === "event" && m.event === name && test(m.body ?? {});
export const isSession = (test) => (m) => m.type === "cc" && m.event === "session" && test(m.body);

/** Clear up: the breakpoints and files (`ids`, in the folder `dir`), and the connections; then the result. */
export async function finish(people, dir, ids) {
  for (const { ws } of people) ws.close();
  for (const id of ids) clearBreakpoints(doc, id);
  for (const id of ids) trash(doc, id);
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  provider.destroy();
  socket.destroy();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
}
