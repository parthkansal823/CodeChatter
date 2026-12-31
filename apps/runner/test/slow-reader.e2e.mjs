// What a program prints and nobody reads doesn't pile up in the servers every room shares: the program waits, as with any slow terminal, and whoever reads
// on gets all of it. Real: `yes` in a terminal whose browser has stopped reading, a large download through a preview that's read slowly, a large upload, and
// someone who leaves in the middle. In a disposable room of its own, deleted at the end.
//   node --env-file=../../.env test/slow-reader.e2e.mjs        (from apps/runner, with the dev stack running; the room's sandbox image must have the current agent)
import Docker from "dockerode";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";
import WebSocket from "ws";

const APP = process.env.APP_URL ?? "http://localhost:8080";
const API = `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const NAMESPACE = (await fetch(`${RUNNER}/healthz`).then((r) => r.json())).namespace ?? process.env.SANDBOX_NAMESPACE ?? "dev";
const MB = 1024 * 1024;
const SIZE = 60 * MB;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (is, ms = 20_000) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(100)) if (await is()) return true;
  return Boolean(await is());
};
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
};
/** What the runner and the API have in memory, in MB. */
async function memory() {
  const headers = process.env.METRICS_TOKEN ? { authorization: `Bearer ${process.env.METRICS_TOKEN}` } : {};
  const one = async (url) => Number(/^codechatter_process_resident_memory_bytes\S* (\S+)/m.exec(await fetch(`${url}/metrics`, { headers }).then((r) => r.text()))?.[1] ?? NaN) / MB;
  return Promise.all([one(RUNNER), one(API)]);
}

const signedIn = await fetch(`${APP}/api/auth/sign-in/email`, { method: "POST", headers: { origin: APP, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status}`);
const cookie = signedIn.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
const api = async (method, path, body) => {
  const answer = await fetch(`${APP}/api/${path}`, { method, headers: { origin: APP, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
  const text = await answer.text();
  return { status: answer.status, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
};

/** The server in the sandbox: a file of a size and contents both ends can work out, what it has sent of it so far, and what it's been given. */
const SERVER = `
const http = require("http"), crypto = require("crypto");
const block = Buffer.from(Array.from({ length: 65536 }, (_, i) => (i * 31 + (i >> 8)) & 255));
const state = { sent: 0, left: 0, got: 0, sum: "" };
http.createServer((req, res) => {
  if (req.url === "/state") return res.end(JSON.stringify(state));
  if (req.method === "POST") {
    const hash = crypto.createHash("sha256"); state.got = 0;
    req.on("data", (chunk) => { hash.update(chunk); state.got += chunk.length; });
    return req.on("end", () => { state.sum = hash.digest("hex"); res.end(state.sum); });
  }
  const size = ${SIZE}; let at = 0; state.sent = 0;
  if (req.url === "/file") res.setHeader("content-length", size);
  const more = () => { while (at < size) { at += block.length; state.sent += block.length; if (!res.write(block)) return res.once("drain", more); } if (req.url === "/file") res.end(); else at = 0, setImmediate(more); };
  res.on("close", () => { if (!res.writableFinished) state.left += 1; at = Infinity; });
  more();
}).listen(3000);
`;
const block = Buffer.from(Array.from({ length: 65536 }, (_, i) => (i * 31 + (i >> 8)) & 255));
const expected = createHash("sha256");
for (let at = 0; at < SIZE; at += block.length) expected.update(block);
const whole = expected.digest("hex");

let room = null;
try {
  room = (await api("POST", "rooms", { name: "Slow reader", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id;

  // A terminal nobody reads.
  let terminal = null;
  let last = "";
  let ready = false;
  let told = "";
  // Again when it closes before it's ready, as the room's page does: a server may be starting.
  const open = () => {
    terminal = new WebSocket(`${API.replace("http", "ws")}/ws/terminal?room=${room}&n=1&cols=100&rows=30`, { headers: { origin: APP, cookie } });
    terminal.on("error", (error) => (told = error.message));
    terminal.on("close", () => !ready && setTimeout(open, 1000));
    terminal.on("message", (data, binary) => {
      if (binary) return void (last = (last + data.toString()).slice(-2000));
      told = data.toString();
      ready ||= JSON.parse(told).state === "ready";
    });
  };
  open();
  if (!(await until(() => ready, 90_000))) throw new Error(`the terminal didn't open: ${told}`);
  await sleep(1000);
  const type = (text) => terminal.send(JSON.stringify({ t: "in", d: text }));
  type("yes 'a line that nobody is going to read, again and again and again and again'\r");
  await until(() => last.includes("again and again"), 5000);
  terminal.pause();
  const before = await memory();
  await sleep(12_000);
  const during = await memory();
  const [runner, web] = during.map((now, i) => Math.round(now - before[i]));
  check("what it prints doesn't pile up in the runner or the API", runner < 120 && web < 120, `${runner} MB and ${web} MB more after 12 seconds`);
  terminal.resume();
  await sleep(500);
  type("\x03");
  await sleep(500);
  type("echo back-$((40+2))\r");
  check("read again, it goes on where it was", await until(() => last.includes("back-42"), 15_000), last.slice(-80));

  // Typed into a program that isn't reading.
  type("sleep 4; read -r -t 1 line; echo length-${#line}; stty sane\r");
  await sleep(300);
  type("x".repeat(3000));
  await sleep(6000);
  type("\r");
  await sleep(500);
  type("echo still-$((40+2))\r");
  check("a terminal takes what's typed while its program is busy", await until(() => last.includes("still-42"), 10_000), last.slice(-120));
  terminal.close();

  // A preview of a server that sends a lot.
  const container = new Docker().getContainer(`cc-${NAMESPACE}-room-${room.toLowerCase()}`);
  const exec = await container.exec({ Cmd: ["node", "-e", SERVER], User: "10001", WorkingDir: "/workspace", AttachStdout: false, AttachStderr: false });
  await exec.start({ Detach: true });
  const link = new URL((await api("POST", `rooms/${room}/preview`, { port: 3000 })).body.url);
  const to = new URL(API);
  const ask = (path, { method = "GET", as, headers = {} } = {}) => request({ hostname: to.hostname, port: to.port, method, path, headers: { host: link.host, ...(as && { cookie: as }), ...headers } });
  const answerOf = (req) => new Promise((resolve, reject) => (req.on("response", resolve), req.on("error", reject)));
  const entering = ask(`${link.pathname}${link.search}`);
  entering.end();
  const entered = await answerOf(entering);
  entered.resume();
  const as = (entered.headers["set-cookie"] ?? []).map((one) => one.split(";")[0]).join("; ");
  /** Null, with why in `heard`, when it isn't the server that answered. */
  let heard = "";
  const state = async () => {
    const asked = Date.now();
    const req = ask("/state", { as });
    req.end();
    const res = await answerOf(req);
    let text = "";
    for await (const chunk of res) text += chunk;
    heard = `${res.statusCode} after ${Date.now() - asked} ms: ${text}`;
    return text.startsWith("{") ? JSON.parse(text) : null;
  };
  check("a server in the sandbox answers in the preview", await until(state, 30_000), heard);

  const download = ask("/file", { as });
  download.end();
  const file = await answerOf(download);
  const hash = createHash("sha256");
  let read = 0;
  file.on("data", (chunk) => (hash.update(chunk), (read += chunk.length)));
  await until(() => read > 2 * MB);
  // Slowly: a little, a pause, a little.
  for (let i = 0; i < 20; i += 1) {
    file.resume();
    await sleep(20);
    file.pause();
    await sleep(80);
  }
  const ended = new Promise((resolve) => file.once("end", resolve));
  file.resume();
  await Promise.race([ended, sleep(60_000)]);
  check("read slowly, it arrives whole, byte for byte", read === SIZE && hash.digest("hex") === whole, `${read} of ${SIZE}`);

  const quick = ask("/file", { as });
  const began = Date.now();
  quick.end();
  let got = 0;
  for await (const chunk of await answerOf(quick)) got += chunk.length;
  check("and at full speed", got === SIZE, `${Math.round(SIZE / MB / ((Date.now() - began) / 1000))} MB a second`);

  // Something that never ends, and someone who isn't reading it. The computer's own buffers take some of it: then the server in the sandbox has to wait.
  const { left } = await state();
  const free = await memory();
  const endless = ask("/endless", { as });
  endless.on("error", () => {});
  endless.end();
  const stream = await answerOf(endless);
  stream.on("error", () => {});
  stream.once("data", () => {});
  await sleep(500);
  stream.pause();
  await sleep(4000);
  const meanwhile = await state();
  check("others are answered while someone's download waits", meanwhile, heard);
  const sent = meanwhile?.sent;
  await sleep(4000);
  const later = (await state())?.sent;
  check("a download that nobody is reading waits in the sandbox", sent > 0 && later === sent, `${Math.round(sent / MB)} MB were sent, and ${Math.round((later - sent) / MB)} more in the next 4 seconds`);
  const [inRunner, inApi] = (await memory()).map((now, i) => Math.round(now - free[i]));
  check("and not in the runner or the API", inRunner < 120 && inApi < 120, `${inRunner} MB and ${inApi} MB more`);
  endless.destroy();
  check("the server hears that they've gone", await until(async () => (await state())?.left === left + 1, 10_000), JSON.stringify(await state()));

  // An upload.
  const given = randomBytes(MB);
  const sum = createHash("sha256");
  const upload = ask("/", { as, method: "POST", headers: { origin: `http://${link.host}`, "content-length": SIZE } });
  const answered = answerOf(upload);
  for (let at = 0; at < SIZE; at += MB) {
    sum.update(given);
    if (!upload.write(given)) await new Promise((resolve) => upload.once("drain", resolve));
  }
  upload.end();
  let said = "";
  for await (const chunk of await answered) said += chunk;
  check("an upload arrives whole", said === sum.digest("hex"), said.slice(0, 80));
} catch (error) {
  check("the test ran to its end", false, error.stack);
} finally {
  if (room) check("the room is gone", [200, 204].includes((await api("DELETE", `rooms/${room}`)).status));
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
