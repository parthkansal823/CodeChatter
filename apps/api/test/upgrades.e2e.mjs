// Nobody can take a server down by asking for a WebSocket and misbehaving. A connection that asks for an upgrade is handed to our code with
// nothing listening for its errors, so one dropped at the wrong moment, or an address that isn't one, used to end the whole process: no
// sign-in needed. It starts an API, a collab server and a runner of its own, so the dev stack isn't what falls over.
//   node --env-file=../../.env test/upgrades.e2e.mjs        (from apps/api, with the dev stack's Postgres and Valkey up and the dev watcher's dist)
import { signServiceToken } from "@codechatter/auth/service-token";
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
};

const app = (name) => fileURLToPath(new URL(`../../${name}/`, import.meta.url));
const PREVIEW = "p3000-e2etst.preview.localhost:8080";
const SERVERS = [
  {
    name: "api",
    port: 4031,
    env: "API_PORT",
    args: ["dist/main.js"],
    health: "/api/healthz",
    paths: ["/nope", "/ws/terminal?room=E2ETST", "/ws/lsp?room=E2ETST&language=python", "/ws/debug?room=E2ETST", "/ws/request?room=E2ETST", "/socket.io/?EIO=4&transport=websocket", "/socket.io/?EIO=9&transport=nope"],
  },
  { name: "collab", port: 4131, env: "COLLAB_PORT", args: ["--import", "tsx", "src/main.ts"], health: "/", paths: ["/", "/nope"] },
  {
    name: "runner",
    port: 4208,
    env: "RUNNER_PORT",
    args: ["--import", "tsx", "src/main.ts"],
    health: "/healthz",
    paths: ["/nope", "/rooms/E2ETST/terminal?session=x", "/rooms/E2ETST/lsp?language=python", "/rooms/E2ETST/debug", "/rooms/E2ETST/preview/3000/"],
    extra: { SANDBOX_NAMESPACE: "upgrades" },
  },
];

/** Asks for a WebSocket, then goes away without a goodbye after `wait`. Gives what was answered by then. */
const ask = (port, path, wait, host = "localhost") =>
  new Promise((resolve) => {
    let answer = "";
    let closed = false;
    const socket = net.connect(port, "127.0.0.1", () => {
      const lines = [`GET ${path} HTTP/1.1`, `Host: ${host}`, "Origin: http://localhost:8080", "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="];
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      setTimeout(() => {
        socket.resetAndDestroy();
        resolve({ answer: answer.split("\r\n")[0], closed });
      }, wait);
    });
    socket.on("data", (chunk) => (answer += chunk));
    socket.on("close", () => (closed = true));
    socket.on("error", () => {});
  });

/** Opens a socket that's allowed, then sends more than any message may hold. Gives the code it was closed with. */
const tooMuch = (url, headers) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    const timer = setTimeout(() => resolve("never closed"), 10_000);
    ws.on("open", () => ws.send(Buffer.alloc(40 * 1024 * 1024)));
    ws.on("unexpected-response", (_req, res) => resolve(`refused with ${res.statusCode}`));
    ws.on("close", (code) => (clearTimeout(timer), resolve(code)));
    ws.on("error", () => {});
  });

async function signIn() {
  const origin = process.env.APP_URL ?? "http://localhost:8080";
  const res = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }),
  });
  if (!res.ok) throw new Error(`sign-in: ${res.status}`);
  return { origin, cookie: res.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") };
}
const signedIn = await signIn();
// Only the debugger is opened on the runner: watching it wakes no sandbox.
const OVERSIZED = {
  api: ["/ws/debug?room=E2ETST", "/ws/request?room=E2ETST", "/ws/lsp?room=E2ETST&language=python", "/ws/terminal?room=E2ETST&n=4"].map((path) => [path, signedIn]),
  collab: [["/", signedIn]],
  runner: [["/rooms/E2ETST/debug", { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "runner", sub: "E2ETST", uid: "test" }, 60)}` }]],
};

async function attack({ name, port, env, args, health, paths, extra }) {
  const child = spawn(process.execPath, ["--env-file-if-exists=../../.env", ...args], {
    cwd: app(name),
    env: { ...process.env, [env]: String(port), LOG_LEVEL: "silent", ...extra },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let said = "";
  child.stderr.on("data", (chunk) => (said += chunk));
  const answers = () => fetch(`http://127.0.0.1:${port}${health}`).then(() => true, () => false);
  const why = () => (child.exitCode === null ? "" : `it ended with ${child.exitCode}: ${said.split("\n").find((line) => /Error/.test(line)) ?? ""}`);
  try {
    for (let tries = 0; tries < 100 && child.exitCode === null && !(await answers()); tries += 1) await sleep(300);
    record(`${name}: starts`, await answers(), why());
    for (const path of paths) {
      await Promise.all([0, 5, 20, 80, 250].map((wait) => ask(port, path, wait)));
      await sleep(150);
      record(`${name}: outlives connections dropped at ${path}`, await answers(), why());
      if (child.exitCode !== null) return;
    }
    for (const [path, headers] of OVERSIZED[name]) {
      const code = await tooMuch(`ws://127.0.0.1:${port}${path}`, headers);
      await sleep(150);
      record(`${name}: outlives far too long a message on ${path}`, typeof code === "number" && (await answers()), why() || `closed with ${code}`);
      if (child.exitCode !== null) return;
    }
    // "//" and "//[" aren't addresses, though a proxy passes them on.
    for (const path of ["//", "//[/../ws/terminal", "/%", "/%zz/../ws/terminal?room=%"]) {
      await ask(port, path, 150);
      if (name === "api") await ask(port, path, 150, PREVIEW);
      record(`${name}: outlives an address like ${path}`, await answers(), why());
      if (child.exitCode !== null) return;
    }
    if (name === "api") {
      const nobody = await ask(port, "/nope", 1000);
      record("api: an address nobody answers is closed, not kept open", nobody.closed && /404/.test(nobody.answer), JSON.stringify(nobody));
    }
  } finally {
    child.kill();
  }
}

await Promise.all(SERVERS.map(attack));
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
