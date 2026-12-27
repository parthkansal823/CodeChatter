// A preview's address only ever reaches the dev server it names. Someone who may only look at a room asks its preview for paths that climb
// out ("/../../terminal"), as a browser never would, and has to be refused: behind the preview is the runner, which runs and deletes things.
//   node --env-file=../../.env test/preview-paths.e2e.mjs        (from apps/api, with the dev stack running)
import { request } from "node:http";
import WebSocket from "ws";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
/** The API itself: the proxy in front tidies some paths ("\\" becomes "%5C"), which isn't what should be keeping anyone out. */
const API = `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
};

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

/** To the preview's host, with the path exactly as given: fetch and browsers would tidy it first. */
function raw(host, path, { method = "GET", cookie, body, door = API } = {}) {
  const { hostname, port } = new URL(door);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, method, path, headers: { host, ...(cookie && { cookie }), ...(body && { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) } }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.setTimeout(30_000, () => req.destroy(new Error("no answer")));
    req.on("error", reject);
    req.end(body);
  });
}

/** A WebSocket to the preview's host, the path exactly as given. Says what came of it: opened, or the refusal's status. */
function rawSocket(host, path, cookie, door = API) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${door.replace(/^http/, "ws")}/`, {
      headers: { host, cookie, origin: `http://${host}` },
      finishRequest: (req) => {
        req.path = path;
        req.end();
      },
    });
    const done = (outcome) => {
      resolve(outcome);
      ws.terminate();
    };
    setTimeout(() => done("no answer"), 30_000).unref();
    ws.on("open", () => done("opened"));
    ws.on("unexpected-response", (_req, res) => done(res.statusCode));
    ws.on("error", () => done("closed"));
  });
}

const [owner, viewer] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
const two = (await api(viewer, "/api/me")).body.user.id;
let room = null;

try {
  const created = await api(owner, "/api/rooms", "POST", { name: `Preview paths ${Date.now().toString(36)}`, templateId: "blank" });
  room = created.body.id;
  await api(viewer, "/api/rooms/join", "POST", { code: room, inviteToken: created.body.inviteToken });
  await api(owner, `/api/rooms/${room}/people/${two}`, "PATCH", { role: "viewer" });
  record("theyAreAViewer", (await api(viewer, `/api/rooms/${room}/preview`, "POST", { port: 3000 })).status === 200 && (await api(viewer, `/api/rooms/${room}`)).body.role === "viewer");

  const ticket = new URL((await api(viewer, `/api/rooms/${room}/preview`, "POST", { port: 3000 })).body.url);
  const host = ticket.host;
  const entered = await raw(host, `${ticket.pathname}${ticket.search}`);
  const cookie = (entered.headers["set-cookie"] ?? []).map((one) => one.split(";")[0]).join("; ");
  record("aViewerMayLookAtAPreview", entered.status === 302 && cookie.length > 0, `HTTP ${entered.status}`);

  // Every spelling a URL parser takes for "..".
  const climbs = ["/../..", "/%2e%2e/%2E%2E", "/.%2e/%2e.", "/..\\..", "/x/../../.."];
  for (const up of climbs) {
    const answer = await raw(host, `${up}/format`, { method: "POST", cookie, body: JSON.stringify({ path: "a.py", text: "x=1" }) });
    record(`cantClimbToTheRunner ${up}`, answer.status === 400 && !answer.text.includes("formatted"), `HTTP ${answer.status} ${answer.text.slice(0, 90)}`);
    const shell = await rawSocket(host, `${up}/terminal?session=dev&cols=80&rows=24`, cookie);
    record(`cantClimbToATerminal ${up}`, shell === 400, shell);
  }
  record("norThroughTheFrontDoor", (await rawSocket(host, "/../../terminal?session=dev&cols=80&rows=24", cookie, ORIGIN)) === 400);
  const gone = await raw(host, `/../../../${room}`, { method: "DELETE", cookie });
  record("cantDeleteTheSandbox", gone.status === 400, `HTTP ${gone.status} ${gone.text.slice(0, 80)}`);

  // What a dev server's own pages ask for still goes to it (nothing listens here, and the page that says so is the runner's preview).
  for (const path of ["/", "/a..b/..c?next=/../x", "/@fs/%2Fhome%2F..%2Fx.js"]) {
    const answer = await raw(host, path, { cookie });
    record(`stillReachesTheDevServer ${path}`, answer.status === 502 || answer.status === 503, `HTTP ${answer.status} ${answer.text.replace(/<[^>]+>/g, " ").slice(-120)}`);
  }
} finally {
  if (room) await api(owner, `/api/rooms/${room}`, "DELETE").catch(() => {});
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
