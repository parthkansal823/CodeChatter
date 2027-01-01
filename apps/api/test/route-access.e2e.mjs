// Who gets into every route the API has. The routes come from the built controllers (routes.mjs), so a new one is tested the day it's added:
// nobody without a session, nobody from outside the room or the organisation, and nothing that changes the room for a viewer. It starts an API of
// its own that lets any input past the schemas (any-input.mjs), so what refuses a request is who sent it, never what was in it.
//   node --env-file=../../.env test/route-access.e2e.mjs        (from apps/api, with the dev stack running and the dev watcher's dist built)
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { apiRoutes } from "./routes.mjs";

const PORT = 4027;
const API = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${detail}` : ""}`);
};

/** The routes anyone may call, and what stands in for a session. Adding one here is a decision, so it's written out. */
const PUBLIC = {
  "GET /api/healthz": "says only that it's up",
  "GET /api/readyz": "says only that it's ready",
  "GET /api/meta": "the sign-in page's settings",
  "POST /api/demo/start": "makes a guest, where the demo is on",
  "GET /api/sso/for": "whose single sign-on a domain uses, for the sign-in page",
  "ALL /api/scim/v2/*path": "the organisation's directory token",
  "GET /api/published/:roomId/:pageId/:token": "the page's own link, while it's published",
  "GET /api/published/:roomId/:pageId/:token/pictures/:sha256": "the page's own link, for the pictures on it",
  "GET /api/published-at/:space/:name": "the address its author chose, while it's published",
  "GET /api/published-at/:space/:name/pictures/:sha256": "the same, for the pictures on it",
  "GET /api/apps/:token": "the link to an Android app, for its 15 minutes",
  "GET /api/interview-invites/:token": "the invitation's token",
  "POST /api/interview-invites/:token/guest": "the invitation's token",
  "POST /api/github/webhooks/:roomId": "GitHub's signature",
  "ALL /api/hooks/automations/:roomId/:token": "the flow's token",
  "ALL /api/hooks/automations/:roomId/:token/test": "the flow's token",
  "ALL /api/hooks/automations/resume/:roomId/:runId/:token": "the run's token",
  "ALL /api/hooks/automations/resume/:roomId/:runId/:token/sync": "the run's token",
  "GET /api/internal/ai-gateway/v1/models": "a service token",
  "POST /api/internal/ai-gateway/v1/chat/completions": "a service token",
  "POST /api/internal/ai-gateway/v1/embeddings": "a service token",
  "POST /api/internal/automations/chat": "a service token",
  "POST /api/internal/automations/events": "a service token",
  "POST /api/internal/automations/steering": "a service token",
  "POST /api/internal/usage/sandboxes": "the runner's service token",
  "GET /api/internal/usage/sandboxes/:room": "the runner's service token",
  "GET /api/internal/rooms/:roomId/files/:sha256": "a service token for that room's files",
  "PUT /api/internal/rooms/:roomId/files/:sha256": "a service token for that room's files",
  "POST /api/mcp": "an agent's token",
  "ALL /api/mcp": "only says that it takes POST",
  "GET /api/v1/openapi.json": "describes the API, and nothing in it",
  "GET /api/v1/rooms": "an agent's token",
  "GET /api/v1/rooms/:room/files": "an agent's token",
  "POST /api/v1/rooms/:room/files/read": "an agent's token",
  "GET /api/v1/rooms/:room/file": "an agent's token",
  "PUT /api/v1/rooms/:room/file": "an agent's token",
  "POST /api/v1/rooms/:room/files/change": "an agent's token",
  "POST /api/v1/rooms/:room/commands": "an agent's token",
  "GET /api/v1/rooms/:room/pipelines": "an agent's token",
  "POST /api/v1/rooms/:room/pipelines/runs": "an agent's token",
  "GET /api/v1/rooms/:room/pipelines/runs/:run": "an agent's token",
  "GET /api/v1/rooms/:room/pipelines/runs/:run/log": "an agent's token",
  "POST /api/v1/rooms/:room/pipelines/runs/:run/stop": "an agent's token",
  "GET /api/v1/rooms/:room/pipelines/runs/:run/kept/:step": "an agent's token",
  "GET /api/v1/rooms/:room/messages": "an agent's token",
  "POST /api/v1/rooms/:room/messages": "an agent's token",
};
/** Instance admin's own guard answers for these, and hides that they exist. */
const isAdmin = (route) => route.path.startsWith("/api/admin");

/** What a viewer may send, as looking and chatting is all their role has. Everything else that isn't a GET is refused. */
const VIEWER_MAY = {
  "POST /api/rooms/:id/leave": "leaving is anyone's to do",
  "POST /api/rooms/:id/fork": "a copy of what they can read, in a room of their own",
  "POST /api/rooms/:id/messages/read": "how far they've read",
  "POST /api/rooms/:roomId/notifications/comment": "telling people about a comment, which is chat",
  "POST /api/rooms/:roomId/call": "joining the room's call",
  "POST /api/rooms/:roomId/ai/chat": "asking about the code",
  "POST /api/rooms/:roomId/ai/prompt": "asking a model, within their own limit",
  "POST /api/rooms/:roomId/preview": "seeing the room's app",
  "POST /api/rooms/:roomId/latex": "reading the built paper; building one needs Run rights, checked below",
  "POST /api/rooms/:roomId/repo/gist": "sharing what they can read, with a GitHub token of their own",
  "POST /api/rooms/:roomId/dependencies/check": "looking packages up in a public list",
  "POST /api/rooms/:roomId/databases/:kind/preview": "a table's rows",
  "POST /api/rooms/:roomId/sqlite/tables": "a file's tables",
  "POST /api/rooms/:roomId/sqlite/schema": "what a file's tables are made of",
  "POST /api/rooms/:roomId/sqlite/preview": "a table's rows",
  "POST /api/rooms/:roomId/duckdb/tables": "a file's tables",
  "POST /api/rooms/:roomId/duckdb/schema": "what a file's tables are made of",
  "POST /api/rooms/:roomId/duckdb/preview": "a table's rows",
};

async function request(route, params, cookie, origin = ORIGIN) {
  const path = route.path.replace(/:([A-Za-z0-9]+)/g, (_, name) => encodeURIComponent(params[name] ?? params.other[name] ?? "x"));
  const method = route.method === "ALL" ? "POST" : route.method;
  const body = method === "GET" || method === "HEAD" ? undefined : "{}";
  const response = await fetch(`${API}${path}`, { method, body, redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { origin, ...(body && { "content-type": "application/json" }), ...(cookie && { cookie }) } });
  const text = await response.text();
  return { status: response.status, text: text.slice(0, 120) };
}
/** Several at a time; the wrong ones come back as readable lines. */
async function wrongOnes(routes, params, cookie, right, origin) {
  const wrong = [];
  const queue = [...routes];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let route = queue.shift(); route; route = queue.shift()) {
      const { status, text } = await request(route, params, cookie, origin);
      if (!right(status, text)) wrong.push(`\n        ${route.method} ${route.path}: ${status} ${text}`);
    }
  }));
  return wrong;
}

async function signIn(email) {
  const response = await fetch(`${API}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return { cookie, id: (await response.json()).user.id };
}
const call = async (cookie, method, path, body) => {
  const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "--import", "./test/any-input.mjs", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "silent", NODE_ENV: "test", APP_URL: ORIGIN, API_RATE_LIMIT: "0" },
  stdio: ["ignore", "ignore", "inherit"],
});
for (let tries = 0; !(await fetch(`${API}/api/healthz`).then(() => true, () => false)); tries += 1) {
  if (child.exitCode !== null || tries > 80) throw new Error("The API didn't start.");
  await sleep(500);
}

const routes = await apiRoutes();
const key = (route) => `${route.method} ${route.path}`;
const guarded = routes.filter((route) => !route.isPublic);
const inRooms = guarded.filter((route) => /^\/api\/rooms\/:/.test(route.path));
const inOrgs = guarded.filter((route) => route.path.startsWith("/api/orgs/:orgId"));
check("the API's routes are found", routes.length > 200 && inRooms.length > 100 && inOrgs.length > 10 && routes.some(isAdmin), `${routes.length} routes, ${inRooms.length} in rooms, ${inOrgs.length} in organisations`);

const open = routes.filter((route) => route.isPublic && !isAdmin(route)).map(key);
check("only the routes listed here are open without a session", open.every((name) => name in PUBLIC), open.filter((name) => !(name in PUBLIC)).join(", "));
check("and the list has none that are gone", Object.keys(PUBLIC).every((name) => open.includes(name)), Object.keys(PUBLIC).filter((name) => !open.includes(name)).join(", "));

let owner;
let room;
try {
  owner = await signIn("test1@codechatter.local");
  const other = await signIn("test2@codechatter.local");
  const made = await call(owner.cookie, "POST", "/api/rooms", { name: `Route access ${randomBytes(3).toString("hex")}`, template: "blank" });
  if (made.status >= 300) throw new Error(`Couldn't make a room: ${made.status} ${JSON.stringify(made.body)}`);
  room = made.body;
  const orgId = room.orgId ?? room.organisationId ?? room.org?.id;
  const uuid = randomUUID();
  const params = {
    roomId: room.id, orgId, userId: owner.id, kind: "postgres", sha256: "a".repeat(64), fileId: uuid, action: "interrupt", number: "1", messageId: uuid,
    deliveryId: uuid, questionId: "q", clipId: uuid, runId: "run", token: "t".repeat(43), name: "NAME", other: {},
  };
  const inRoom = { ...params, id: room.id };
  // In rooms/:id/… the id is the room; anywhere deeper it's something in it.
  const wrong = async (list, cookie, right) => (await Promise.all([wrongOnes(list.filter((route) => /^\/api\/rooms\/:id/.test(route.path)), inRoom, cookie, right), wrongOnes(list.filter((route) => !/^\/api\/rooms\/:id/.test(route.path)), { ...params, id: uuid }, cookie, right)])).flat();

  const strangers = await wrong(guarded, undefined, (status) => status === 401);
  check(`without a session, all ${guarded.length} other routes answer 401`, strangers.length === 0, strangers.join(""));
  const internal = await wrong(routes.filter((route) => route.path.startsWith("/api/internal")), owner.cookie, (status) => status === 401 || status === 403 || status === 404);
  check("a session doesn't open the services' own routes", internal.length === 0, internal.join(""));
  const admin = await wrong(routes.filter(isAdmin), other.cookie, (status) => status === 404);
  check("instance admin's routes don't exist for anyone else", admin.length === 0, admin.join(""));

  // The owner's cookie, sent along by a page that isn't ours: what a room's own preview is, for one.
  const changing = guarded.filter((route) => route.method !== "GET");
  for (const origin of ["http://p3000-e2etst.preview.localhost:8080", "https://example.com", "null"]) {
    const elsewhere = await wrongOnes(changing, params, owner.cookie, (status, text) => status === 403 && text.includes("another website"), origin);
    check(`a page at ${origin} can't use someone's session on any of the ${changing.length} routes that change something`, elsewhere.length === 0, elsewhere.join(""));
  }
  const refused = (status) => status === 403 || status === 404;
  const outsider = await wrong(inRooms, other.cookie, refused);
  check(`someone from outside is refused by all ${inRooms.length} of a room's routes`, outsider.length === 0, outsider.join(""));
  const org = await wrong(inOrgs, other.cookie, refused);
  check(`and by all ${inOrgs.length} of an organisation's`, org.length === 0, org.join(""));
  check("the room is still there, untouched", (await call(owner.cookie, "GET", `/api/rooms/${room.id}`)).body?.name === room.name);

  const link = await call(owner.cookie, "GET", `/api/rooms/${room.id}/invite-link`);
  await call(other.cookie, "POST", "/api/rooms/join", { code: room.id, inviteToken: room.inviteToken ?? link.body?.token ?? link.body?.inviteToken });
  const role = await call(owner.cookie, "PATCH", `/api/rooms/${room.id}/people/${other.id}`, { role: "viewer" });
  check("they join, and are made a viewer", role.status < 300 && (await call(other.cookie, "GET", `/api/rooms/${room.id}`)).status === 200, `${role.status} ${JSON.stringify(role.body)}`);
  const changes = inRooms.filter((route) => route.method !== "GET" && !(key(route) in VIEWER_MAY));
  const viewer = await wrong(changes, other.cookie, refused);
  check(`a viewer is refused by the ${changes.length} routes that change or run something`, viewer.length === 0, viewer.join(""));
  check("a viewer can't have a paper built", (await call(other.cookie, "POST", `/api/rooms/${room.id}/latex`, { op: "build", path: "main.tex" })).status === 403);
  const gone = Object.keys(VIEWER_MAY).filter((name) => !inRooms.some((route) => key(route) === name));
  check("the viewer's list has no routes that are gone", gone.length === 0, gone.join(", "));
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  if (room && owner) check("the test's room is deleted", (await call(owner.cookie, "DELETE", `/api/rooms/${room.id}`)).status < 300);
}
console.log(`\n${passed}/${passed + failed} passed`);
child.kill();
process.exit(failed ? 1 : 0);
