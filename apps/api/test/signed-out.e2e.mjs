// Signing a device out ends its previews and its place in a call, not only its chat and documents. Two sign-ins of one person: one is
// ended from the other, and what it had open stops at once, while the other's carries on. Someone who kept the call's token and comes
// back with it is taken out again. An API of its own on :4035, with a stand-in runner behind it; the call is on the dev stack's LiveKit.
//   node --env-file=../../.env test/signed-out.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import WebSocket, { WebSocketServer } from "ws";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4035;
const API = `http://127.0.0.1:${PORT}`;
const ROOM = "E2ETST";
const EMAIL = "test2@codechatter.local";
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).replace(/\s+/g, " ").slice(0, 300)}`}`);
};
const until = async (what, most = 8_000) => {
  for (const stop = Date.now() + most; Date.now() < stop; await sleep(100)) if (what()) return true;
  return Boolean(what());
};

/** A dev server as the runner would pass it on: a page, events that never end, and a socket. */
const runner = createServer((req, res) => {
  if (!req.url.endsWith("/events")) return res.end("the dev server's page");
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ticking = setInterval(() => res.write("data: tick\n\n"), 100);
  res.on("close", () => clearInterval(ticking));
});
const sockets = new WebSocketServer({ noServer: true });
runner.on("upgrade", (req, socket, head) => sockets.handleUpgrade(req, socket, head, () => {}));

async function api(cookie, path, body) {
  const res = await fetch(`${API}/api/${path}`, { method: body ? "POST" : "GET", headers: { origin: ORIGIN, ...(cookie && { cookie }), ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookies: res.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ") };
}
const signIn = async () => {
  const answer = await api(null, "auth/sign-in/email", { email: EMAIL, password: "codechatter123" });
  if (answer.status !== 200) throw new Error(`sign-in: ${answer.status}`);
  return answer.cookies;
};

/** To the preview's host. Without `whole` it's left open, and says whether it still is. */
function ask(host, path, cookie, whole = true) {
  return new Promise((resolve, reject) => {
    const req = request(`${API}${path}`, { headers: { host, ...(cookie && { cookie }) } }, (res) => {
      const open = { status: res.statusCode, cookies: res.headers["set-cookie"] ?? [], text: "", ended: false };
      res.on("data", (chunk) => (open.text += chunk));
      res.on("error", () => {});
      res.on("close", () => ((open.ended = true), whole && resolve(open)));
      if (!whole) resolve(open);
    });
    req.on("error", (error) => (whole ? reject(error) : null));
    req.end();
  });
}

/** The preview as one sign-in has it: opened from the room, with its events and its socket. */
async function preview(session) {
  const link = new URL((await api(session, `rooms/${ROOM}/preview`, { port: 3000 })).body.url);
  const entered = await ask(link.host, `${link.pathname}${link.search}`);
  const cookie = entered.cookies.map((one) => one.split(";")[0]).join("; ");
  const events = await ask(link.host, "/events", cookie, false);
  const socket = new WebSocket(`${API.replace("http", "ws")}/hmr`, { headers: { host: link.host, cookie, origin: `http://${link.host}` } });
  socket.on("error", () => {});
  await until(() => socket.readyState === WebSocket.OPEN);
  return { events, socket, page: () => ask(link.host, "/", cookie) };
}

/** In the call as LiveKit sees it: what it said when the connection closed, too. */
async function enterCall({ url, token }) {
  const socket = new WebSocket(`${url}/rtc?access_token=${encodeURIComponent(token)}&auto_subscribe=1&protocol=15&sdk=js&version=2.15.0`, { origin: ORIGIN });
  const call = { joined: false, over: false, removed: false, socket };
  socket.on("message", (data) => {
    call.joined = true;
    // SignalResponse.leave (field 8) with the reason PARTICIPANT_REMOVED (4).
    const bytes = Buffer.from(data);
    if (bytes[0] === 0x42 && bytes.includes(Buffer.from([0x10, 0x04]))) call.removed = true;
  });
  socket.on("error", () => {});
  socket.on("close", () => (call.over = true));
  await until(() => call.joined || call.over);
  return call;
}

let child;
try {
  await new Promise((resolve) => runner.listen(0, "127.0.0.1", resolve));
  child = spawn(process.execPath, ["dist/main.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, API_PORT: String(PORT), RUNNER_URL: `http://127.0.0.1:${runner.address().port}`, LOG_LEVEL: "warn" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  for (let tries = 0; tries < 120 && child.exitCode === null && !(await fetch(`${API}/api/healthz`).then((res) => res.ok, () => false)); tries += 1) await sleep(250);
  if (child.exitCode !== null) throw new Error(`the API stopped: ${said.slice(-400)}`);

  const [lost, here] = [await signIn(), await signIn()];
  const [theirs, mine] = [await preview(lost), await preview(here)];
  const works = async (one) => (await one.page()).text === "the dev server's page";
  record("both devices have the preview open", (await works(theirs)) && (await works(mine)) && [theirs, mine].every((one) => one.socket.readyState === WebSocket.OPEN && one.events.status === 200));
  const pass = (await api(lost, `rooms/${ROOM}/call`, {})).body;
  const theirCall = await enterCall(pass);
  record("and the lost one is in the call", theirCall.joined && !theirCall.over);
  record("where others can't see its sign-in's id", !Buffer.from(pass.token.split(".")[1], "base64url").toString().includes((await api(lost, "auth/get-session")).body.session.id));

  const { token } = (await api(lost, "auth/get-session")).body.session;
  record("it's signed out from the other", (await api(here, "auth/revoke-session", { token })).status === 200);
  record("its preview says to open it from the room", await until(() => theirs.events.ended) && (await theirs.page()).status === 403, (await theirs.page()).status);
  record("a page it was still being sent stops", theirs.events.ended);
  record("and so does the dev server's socket", await until(() => theirs.socket.readyState === WebSocket.CLOSED), theirs.socket.readyState);
  record("it's taken out of the call", (await until(() => theirCall.over)) && theirCall.removed, JSON.stringify({ over: theirCall.over, removed: theirCall.removed }));
  const link = await api(lost, `rooms/${ROOM}/preview`, { port: 3000 });
  record("it can't open another preview, or join again", link.status === 401 && (await api(lost, `rooms/${ROOM}/call`, {})).status === 401, link.status);

  const back = await enterCall(pass);
  record("coming back with the token it kept", back.joined, "LiveKit refused it by itself: this check can go");
  record("it's taken out again within half a minute", (await until(() => back.over, 30_000)) && back.removed, JSON.stringify({ over: back.over, removed: back.removed }));

  record("the other device's preview carries on", (await works(mine)) && mine.socket.readyState === WebSocket.OPEN && !mine.events.ended);
  const myCall = await enterCall((await api(here, `rooms/${ROOM}/call`, {})).body);
  await sleep(17_000);
  record("and it can be in the call, as the same person", myCall.joined && !myCall.removed, JSON.stringify({ joined: myCall.joined, removed: myCall.removed }));
  for (const socket of [myCall.socket, mine.socket]) socket.terminate();
  await api(here, "auth/sign-out", {});
  record("signing out here ends its preview too", (await mine.page()).status === 403);
} catch (error) {
  record("the suite ran to the end", false, error.stack);
} finally {
  child?.kill();
  runner.closeAllConnections();
  runner.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
