// What API Studio sends beyond plain requests: forms with files, event streams and WebSockets, asked of the API itself. What arrives at the other
// end is right to the byte, the limits hold, the server's own network stays out of reach, a viewer and a stranger are refused, and what's open ends
// when the person stops, leaves, loses the right to run or signs out. An API of its own on :4040, with a stand-in runner and dev server on :4041,
// in a room made for it and deleted after.
//   node --env-file=../../.env test/api-studio-live.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { formBoundary, HTTP_STUDIO_LIMITS, LIVE_LIMITS, multipartPieces, ROOM_ACCESS_CLOSE, sendFrameHead } from "@codechatter/contracts";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import WebSocket, { WebSocketServer } from "ws";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4040;
const API = `http://127.0.0.1:${PORT}`;
const RUNNER_PORT = 4041;
const DEV = "http://localhost:3000";
const KEY = `key-${randomBytes(8).toString("hex")}`;
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).replace(/\s+/g, " ").slice(0, 400)}`}`);
};
const until = async (what, most = 8_000) => {
  for (const stop = Date.now() + most; Date.now() < stop; await sleep(50)) if (what()) return true;
  return Boolean(what());
};
const json = (value) => JSON.stringify(value);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// ---------------------------------------------------------------------------
// A dev server in the sandbox, as the runner passes it on

const seen = { uploads: 0, streams: 0, sockets: 0, codes: [] };
const runner = createServer(async (req, res) => {
  const path = req.url.replace(/^\/rooms\/[A-Z0-9]{6}\/preview\/3000/, "");
  if (path === "/upload") {
    const body = Buffer.concat(await req.toArray());
    seen.uploads += 1;
    const form = await new Response(body, { headers: { "content-type": req.headers["content-type"] } }).formData();
    const fields = await Promise.all([...form].map(async ([name, value]) => (typeof value === "string" ? { name, value } : { name, file: value.name, type: value.type, size: value.size, sha: sha(Buffer.from(await value.arrayBuffer())) })));
    return res.setHeader("content-type", "application/json").end(json({ length: req.headers["content-length"], cookie: req.headers["x-from"], fields }));
  }
  if (path.startsWith("/events")) {
    seen.streams += 1;
    res.on("close", () => (seen.streams -= 1));
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-dev": "yes" });
    if (path === "/events/three") {
      for (const n of [1, 2, 3]) (res.write(`id: ${n}\nevent: tick\ndata: {"n":${n}}\n\n`), await sleep(150));
      return res.end();
    }
    if (path === "/events/flood") {
      const piece = `data: ${"x".repeat(64 * 1024)}\n\n`;
      while (!res.destroyed) if (!res.write(piece)) await Promise.race([new Promise((go) => res.once("drain", go)), sleep(100)]);
      return;
    }
    return void res.write("data: hello\n\n");
  }
  res.setHeader("content-type", "application/json").end(json({ path }));
});
const sockets = new WebSocketServer({ noServer: true, handleProtocols: (names) => [...names].at(-1) });
runner.on("upgrade", (req, socket, head) => {
  if (!/\/preview\/3000\//.test(req.url)) return socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(req, socket, head, (client) => {
    seen.sockets += 1;
    client.on("close", (code) => ((seen.sockets -= 1), seen.codes.push(code)));
    client.send(json({ path: req.url.split("/preview/3000")[1], key: req.headers["x-key"], service: Boolean(req.headers.authorization), theirs: req.headers["x-cc-their-authorization"] }));
    client.on("message", (data, binary) => {
      const text = String(data);
      if (text === "bye") client.close(4001, "token expired");
      else if (text === "binary") client.send(Buffer.from([0, 1, 254, 255]));
      else if (text.startsWith("big ")) client.send("x".repeat(Number(text.slice(4))));
      else client.send(data, { binary });
    });
  });
});

// ---------------------------------------------------------------------------
// People

async function api(cookie, path, { method, body, headers } = {}) {
  const sent = body === undefined ? {} : body instanceof Blob ? { body } : { body: json(body), headers: { "content-type": "application/json" } };
  const res = await fetch(`${API}/api/${path}`, { method: method ?? (body === undefined ? "GET" : "POST"), ...sent, headers: { origin: ORIGIN, ...(cookie && { cookie }), ...sent.headers, ...headers } });
  const text = await res.text();
  let value = text;
  try {
    value = JSON.parse(text);
  } catch {}
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: value, cookies: res.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ") };
}
const signIn = async (email) => {
  const answer = await api(null, "auth/sign-in/email", { body: { email, password: "codechatter123" } });
  if (answer.status !== 200) throw new Error(`sign-in: ${answer.status}`);
  return answer.cookies;
};

let room;
const plain = (path, more = {}) => ({ method: "GET", url: `${DEV}${path}`, headers: [], body: null, ...more });
const FRAME = { "content-type": "application/octet-stream" };
/** A form, as the browser sends it: the request, then the bytes. */
function form(parts, path = "/upload") {
  const boundary = formBoundary();
  const input = { method: "POST", url: `${DEV}${path}`, headers: [{ name: "Content-Type", value: `multipart/form-data; boundary=${boundary}` }, { name: "X-From", value: "studio" }], body: null };
  return new Blob([sendFrameHead(input), ...multipartPieces(parts, boundary)]);
}
const sendForm = (cookie, blob, headers = FRAME) => api(cookie, `rooms/${room}/http/send-files`, { body: blob, headers });

/** An event stream, kept open: its lines as they come. */
async function stream(cookie, path) {
  const stop = new AbortController();
  const res = await fetch(`${API}/api/rooms/${room}/http/send`, { method: "POST", signal: stop.signal, headers: { origin: ORIGIN, cookie, "content-type": "application/json", accept: "application/json, application/x-ndjson" }, body: json(plain(path)) });
  const open = { status: res.status, type: res.headers.get("content-type"), lines: [], ended: false, stop: () => stop.abort(), text: () => open.lines.filter((line) => line.type === "text").map((line) => line.text).join(""), end: () => open.lines.find((line) => line.type === "end")?.end };
  void (async () => {
    let rest = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop();
      for (const line of lines) if (line) open.lines.push({ ...JSON.parse(line), at: Date.now() });
    }
    if (rest) open.lines.push(JSON.parse(rest));
  })()
    .catch(() => {})
    .finally(() => (open.ended = true));
  return open;
}

/** A WebSocket request, from the browser's side. */
async function socket(cookie, { url = "ws://localhost:3000/feed", connect = true, origin = ORIGIN, inRoom = room, ...more } = {}) {
  const ws = new WebSocket(`${API.replace("http", "ws")}/ws/request?room=${inRoom}`, { headers: { ...(cookie && { cookie }), ...(origin && { origin }) } });
  const open = { ws, heard: [], refused: null, closed: null, say: (message) => ws.send(json(message)), last: () => open.heard.at(-1), of: (type) => open.heard.filter((message) => message.type === type) };
  ws.on("message", (data) => open.heard.push(JSON.parse(String(data))));
  ws.on("unexpected-response", (_req, res) => ((open.refused = res.statusCode), res.destroy()));
  ws.on("close", (code, reason) => (open.closed = { code, reason: String(reason) }));
  ws.on("error", () => {});
  await until(() => ws.readyState !== WebSocket.CONNECTING || open.refused);
  if (connect && ws.readyState === WebSocket.OPEN) {
    open.say({ type: "connect", url, headers: [], protocols: [], ...more });
    await until(() => open.heard.length > 0);
  }
  return open;
}

// ---------------------------------------------------------------------------

let child, owner;
try {
  await new Promise((resolve, reject) => runner.once("error", reject).listen(RUNNER_PORT, "127.0.0.1", resolve));
  child = spawn(process.execPath, ["dist/main.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, API_PORT: String(PORT), RUNNER_URL: `http://127.0.0.1:${RUNNER_PORT}`, LOG_LEVEL: "debug" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  for (let tries = 0; tries < 120 && child.exitCode === null && !(await fetch(`${API}/api/healthz`).then((res) => res.ok, () => false)); tries += 1) await sleep(250);
  if (child.exitCode !== null) throw new Error(`the API stopped: ${said.slice(-400)}`);

  owner = await signIn("test1@codechatter.local");
  let guest = await signIn("test2@codechatter.local");
  const guestId = (await api(guest, "auth/get-session")).body.user.id;
  const made = await api(owner, "rooms", { body: { name: "API Studio live test", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" } });
  room = made.body.id ?? made.body.room?.id;
  if (!room) throw new Error(`no room: ${made.status} ${json(made.body)}`);

  // Run again within a minute, the last run's requests still count.
  while ((await api(owner, `rooms/${room}/http/send`, { body: plain("/x") })).status === 429) await sleep(2000);

  // Forms with files
  const bytes = randomBytes(3 * 1024 * 1024);
  const note = 'say "hi"\r\n--not a boundary\r\n';
  const sent = form([{ name: "title", bytes: "Plan 你好" }, { name: 'odd "name"', bytes: note }, { name: "photo", fileName: 'my "photo".png', contentType: "image/png", bytes }, { name: "empty", fileName: "none.txt", contentType: "text/plain", bytes: "" }]);
  const uploaded = await sendForm(owner, sent);
  const got = uploaded.body.ok ? JSON.parse(uploaded.body.body) : { fields: [] };
  record("a form with text and files arrives whole", uploaded.status === 200 && json(got.fields) === json([{ name: "title", value: "Plan 你好" }, { name: 'odd "name"', value: note }, { name: "photo", file: 'my "photo".png', type: "image/png", size: bytes.length, sha: sha(bytes) }, { name: "empty", file: "none.txt", type: "text/plain", size: 0, sha: sha("") }]), json(uploaded.body).slice(0, 400));
  record("with its length and its other headers", Number(got.length) > bytes.length && got.cookie === "studio", got.length);
  const before = seen.uploads;
  const big = await sendForm(owner, form([{ name: "f", fileName: "big.bin", bytes: Buffer.alloc(HTTP_STUDIO_LIMITS.uploadBytes) }]));
  record("one over 10 MB is refused and never sent", big.status === 413 && seen.uploads === before && /10 MB/.test(json(big.body)), `${big.status} ${json(big.body)}`);
  record("a page elsewhere couldn't post one: only octet-stream is read", (await sendForm(owner, sent, { "content-type": "text/plain" })).status === 415);
  record("what isn't a request with its body is refused", (await sendForm(owner, new Blob([Buffer.from([0xff, 0xff, 0xff, 0xff, 1])]))).status === 400 && (await sendForm(owner, new Blob([sendFrameHead({ method: "POST", url: "" })]))).status === 400);
  const inside = new Blob([sendFrameHead({ method: "POST", url: "http://169.254.169.254/latest", headers: [], body: null }), "x"]);
  record("a form can't be sent into the server's own network", (await sendForm(owner, inside)).body.code === "blocked");
  const many = await Promise.all(Array.from({ length: HTTP_STUDIO_LIMITS.uploadsAtOnce + 3 }, () => sendForm(owner, sent)));
  record("only a few forms are taken at once", many.some((one) => one.status === 429) && many.filter((one) => one.status === 200).length >= HTTP_STUDIO_LIMITS.uploadsAtOnce, many.map((one) => one.status));
  record("and there's room again after", (await sendForm(owner, form([{ name: "a", bytes: "1" }]))).status === 200);

  // Event streams
  const three = await stream(owner, "/events/three");
  await until(() => three.ended);
  const texts = three.lines.filter((line) => line.type === "text");
  record("an event stream comes as it's sent, not at its end", three.type === "application/x-ndjson" && three.lines[0].head?.status === 200 && three.lines[0].head.headers.some(([name, value]) => name === "x-dev" && value === "yes") && texts.at(-1).at - texts[0].at > 200, json(three.lines).slice(0, 300));
  record("whole, and with why it ended", three.text() === [1, 2, 3].map((n) => `id: ${n}\nevent: tick\ndata: {"n":${n}}\n\n`).join("") && three.end()?.reason === "server", json(three.end()));
  const old = await api(owner, `rooms/${room}/http/send`, { body: plain("/events/three") });
  record("a client that didn't ask for it that way still gets one answer", old.type.startsWith("application/json") && old.body.ok && old.body.body.includes('{"n":3}'), json(old.body).slice(0, 200));
  const ordinary = await api(owner, `rooms/${room}/http/send`, { body: plain("/x"), headers: { accept: "application/json, application/x-ndjson" } });
  record("and an ordinary answer is as it was", ordinary.type.startsWith("application/json") && ordinary.body.body === '{"path":"/x"}', json(ordinary.body));
  const flood = await stream(owner, "/events/flood");
  await until(() => flood.ended, 30_000);
  record("one that never stops sending is stopped at 5 MB", flood.end()?.reason === "size" && Buffer.byteLength(flood.text()) === LIVE_LIMITS.eventBytes, json({ end: flood.end(), size: flood.text().length }));
  record("and its server is let go", await until(() => seen.streams === 0), seen.streams);
  const mine = await stream(owner, "/events");
  await until(() => mine.text());
  mine.stop();
  record("pressing Stop lets the server go", await until(() => seen.streams === 0), seen.streams);

  // WebSockets
  const talk = await socket(owner, { url: "ws://localhost:3000/chat?room=1", headers: [{ name: "X-Key", value: KEY }, { name: "Sec-WebSocket-Key", value: "mine" }, { name: "Authorization", value: "Basic bWU6cHc=" }], protocols: ["chat.v1", "chat.v2"] });
  await until(() => talk.of("message").length === 1);
  record("a WebSocket opens with its headers and subprotocols", talk.heard[0].type === "open" && talk.heard[0].target === "sandbox" && talk.heard[0].protocol === "chat.v2" && talk.heard[0].headers.some(([name]) => name.toLowerCase() === "sec-websocket-accept"), json(talk.heard));
  record("at the right place in the sandbox", talk.of("message")[0]?.data === json({ path: "/chat?room=1", key: KEY, service: true, theirs: "Basic bWU6cHc=" }), json(talk.last()));
  record("without the runner's pass among what comes back", !json(talk.heard).includes("Bearer"));
  talk.say({ type: "send", text: '{"héllo":"你好"}' });
  await until(() => talk.of("message").length === 2);
  record("text goes and comes", json(talk.last()) === json({ type: "message", binary: false, size: 19, data: '{"héllo":"你好"}' }), json(talk.last()));
  talk.say({ type: "send", text: "binary" });
  await until(() => talk.of("message").length === 3);
  record("bytes come as bytes", json(talk.last()) === json({ type: "message", binary: true, size: 4, data: "AAH+/w==" }), json(talk.last()));
  talk.say({ type: "send", text: "bye" });
  await until(() => talk.closed);
  record("why the server closed it is said", json(talk.last()) === json({ type: "closed", by: "server", code: 4001, reason: "token expired" }), json(talk.last()));
  const large = await socket(owner);
  large.say({ type: "send", text: `big ${LIVE_LIMITS.messageBytes + 1}` });
  await until(() => large.closed);
  record("a message over 1 MB ends it", large.last().type === "closed" && large.last().by === "size", json(large.last()).slice(0, 200));
  const lots = await socket(owner);
  for (let i = 0; i < 21; i++) lots.say({ type: "send", text: `big ${LIVE_LIMITS.messageBytes}` });
  await until(() => lots.closed, 20_000);
  record("20 MB in all ends it", lots.last().by === "size" && lots.of("message").length < 21, json({ messages: lots.of("message").length }));
  record("nothing is left open there", await until(() => seen.sockets === 0), seen.sockets);

  // The server's own network
  for (const [url, code] of [["ws://127.0.0.1:4000/", "blocked"], ["ws://169.254.169.254/", "blocked"], ["ws://[::1]:5432/", "blocked"], ["ws://2130706433/", "blocked"], ["ws://10.0.0.5/", "blocked"], ["ws://metadata.google.internal/", "blocked"], ["wss://localhost:3000/", "invalid_request"], ["http://localhost:3000/", "invalid_request"], ["ws://localhost:3999/", "sandbox_not_listening"]]) {
    const tried = await socket(owner, { url });
    record(`${url} isn't connected to: ${code}`, tried.heard.length === 1 && tried.last().type === "failed" && tried.last().code === code, json(tried.heard));
    tried.ws.terminate();
  }
  const climbing = await socket(owner, { url: "ws://localhost:3000/a/%2e%2e/%2e%2e/..\\../terminal?session=dev" });
  await until(() => climbing.of("message").length);
  record("a path that climbs stays the dev server's, and never the runner's own", climbing.of("message")[0]?.data.includes('"/terminal?session=dev"'), json(climbing.heard));
  climbing.ws.terminate();
  record("addresses, headers and messages aren't in the log", said.includes("websocket") && [KEY, "chat?room", "token expired", "title"].every((text) => !said.includes(text)), [KEY, "chat?room", "token expired", "title"].filter((text) => said.includes(text)));

  // Who may
  const refused = async (cookie) => {
    const statuses = [await sendForm(cookie, sent), await api(cookie, `rooms/${room}/http/send`, { body: plain("/events"), headers: { accept: "application/x-ndjson" } })].map((one) => one.status);
    return [...statuses, (await socket(cookie)).refused];
  };
  const uploads = seen.uploads;
  record("nobody signed out may", json(await refused(null)) === json([401, 401, 401]));
  const stranger = await refused(guest);
  record("nor a stranger", stranger.every((status) => status === 403 || status === 404), stranger);
  record("nor another page in someone's browser", (await socket(owner, { origin: "https://elsewhere.example" })).refused === 403 && (await socket(owner, { origin: null })).refused === 403);
  const joined = await api(guest, "rooms/join", { body: { code: room, inviteToken: made.body.inviteToken ?? made.body.room?.inviteToken } });
  const role = (name) => api(owner, `rooms/${room}/people/${guestId}`, { method: "PATCH", body: { role: name } });
  record("someone joins as a viewer", joined.status < 300 && (await role("viewer")).status < 300, `${joined.status} ${json(joined.body)}`);
  record("and may not either", json(await refused(guest)) === json([403, 403, 403]));
  record("nothing of theirs reached the sandbox", seen.uploads === uploads && seen.streams === 0 && seen.sockets === 0);

  // How many, and when it ends
  await role("editor");
  const both = async () => {
    const events = await stream(guest, "/events");
    const ws = await socket(guest);
    await until(() => events.text() && ws.of("message").length);
    return { events, ws, open: events.text() === "data: hello\n\n" && ws.of("open").length === 1 };
  };
  const first = await both();
  const second = await both();
  const fifth = await socket(guest);
  record("an editor has several open at once", first.open && second.open && fifth.of("open").length === 1, json([first.ws.heard, second.ws.heard]));
  const sixth = await socket(guest);
  const alsoSixth = await api(guest, `rooms/${room}/http/send`, { body: plain("/events"), headers: { accept: "application/x-ndjson" } });
  record("up to five, of either kind", sixth.last().code === "too_many_open" && alsoSixth.body.code === "too_many_open", json([sixth.heard, alsoSixth.body]));
  const others = await socket(owner);
  record("counted for each person", others.of("open").length === 1);
  await role("viewer");
  await until(() => first.events.ended && fifth.closed);
  record("losing the right to run ends all of them, and says so", [first, second].every((one) => one.events.end()?.reason === "access" && one.ws.closed?.code === ROOM_ACCESS_CLOSE.code) && fifth.of("closed")[0]?.by === "access", json([first.events.lines.at(-1), first.ws.closed, fifth.heard.at(-1)]));
  record("in the sandbox too, and nobody else's", (await until(() => seen.streams === 0 && seen.sockets === 1)) && others.ws.readyState === WebSocket.OPEN, json(seen));

  await role("editor");
  const again = await both();
  record("their places are free again", again.open);
  const removed = await api(owner, `rooms/${room}/people/${guestId}`, { method: "DELETE" });
  record("being removed from the room ends them", removed.status < 300 && (await until(() => again.events.ended && again.ws.closed)) && again.events.end()?.reason === "access" && again.ws.closed.code === ROOM_ACCESS_CLOSE.code, json([removed.status, again.ws.closed]));

  const device = await signIn("test1@codechatter.local");
  const theirs = { events: await stream(device, "/events"), ws: await socket(device) };
  await until(() => theirs.events.text());
  await api(device, "auth/sign-out", { body: {} });
  record("signing out ends what that device had open", (await until(() => theirs.events.ended && theirs.ws.closed)) && theirs.events.end()?.reason === "access", json([theirs.events.lines.at(-1), theirs.ws.closed]));
  record("and only that device's", others.ws.readyState === WebSocket.OPEN);
  others.ws.terminate();
  record("closing the tab closes the server's side", await until(() => seen.sockets === 0 && seen.streams === 0), json(seen));

  // Sixty a minute, whichever way they go
  const rush = await Promise.all(Array.from({ length: HTTP_STUDIO_LIMITS.sendsPerMinute + 5 }, () => api(owner, `rooms/${room}/http/send`, { body: plain("/x") })));
  record("sixty a minute", rush.some((one) => one.status === 429));
  const late = await socket(owner);
  record("a WebSocket counts as one of them", (await sendForm(owner, sent)).status === 429 && late.last().type === "failed" && /last minute/.test(late.last().message), json(late.heard));
  record("the API is still up", child.exitCode === null && (await api(null, "healthz")).status === 200);
} catch (error) {
  record("the suite ran to the end", false, error.stack);
} finally {
  if (room) await api(owner, `rooms/${room}`, { method: "DELETE" }).then((gone) => record("its room is deleted", gone.status < 300, gone.status), () => {});
  child?.kill();
  runner.closeAllConnections();
  runner.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
