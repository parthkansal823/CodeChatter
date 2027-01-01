// The right each of a room's routes asks for, written down here, so none can change (or a new one come) without somebody reading this list. The
// routes come from the built controllers (routes.mjs). A request goes in as the room's owner and stops where the right is asked for
// (stop-at-rights.mjs), so nothing is really done. What each role has is packages/contracts/src/permissions.ts and its tests; strangers, people
// from outside and viewers are route-access.e2e.mjs.
//   node --env-file=../../.env test/room-rights.e2e.mjs        (from apps/api, with the dev stack running and the dev watcher's dist built)
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { apiRoutes } from "./routes.mjs";

const PORT = 4046; // not 4045: fetch refuses it, as browsers do
const API = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:8080";
/** The dev stack's own API, to make the room and delete it: the test's stops before anything is done. */
const DEV = "http://127.0.0.1:4000";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${detail}` : ""}`);
};

/** By right, under /api/rooms/. Some look again further on: git asks for files.edit when it changes files, a paper for code.run when it's built, Werk for both when it may change files. */
const RIGHTS = {
  // Everyone in the room, and visitors to a public one.
  "room.view": `
    GET :id  GET :id/members  POST :id/leave  POST :id/fork  GET :id/messages  GET :roomId/sandbox  GET :roomId/sandbox/android  GET :roomId/dev  POST :roomId/latex  POST :roomId/preview
    GET :roomId/databases  GET :roomId/databases/:kind/tables  GET :roomId/databases/:kind/schema  POST :roomId/databases/:kind/preview
    GET :roomId/sqlite  POST :roomId/sqlite/tables  POST :roomId/sqlite/schema  POST :roomId/sqlite/preview
    GET :roomId/duckdb  POST :roomId/duckdb/tables  POST :roomId/duckdb/schema  POST :roomId/duckdb/preview
    POST :roomId/repo/gist  GET :roomId/repo  GET :roomId/repo/files  GET :roomId/repo/branches  GET :roomId/repo/pulls  GET :roomId/repo/pulls/:number
    GET :roomId/checkpoints  GET :roomId/checkpoints/:id/state  GET :roomId/activity  POST :roomId/dependencies/check  GET :roomId/blobs/:sha256  GET :roomId/interview
    GET :roomId/pages/:pageId/address`,
  "room.chat": `
    GET :id/messages/unread  POST :id/messages/read  GET :id/messages/search  GET :id/messages/context  DELETE :id/messages/:messageId
    POST :roomId/repo/pulls/:number/comments  POST :roomId/notifications/comment  POST :roomId/call
    POST :roomId/ai/chat  GET :roomId/ai/models  POST :roomId/ai/prompt  GET :roomId/ai/traces`,
  // Runners too.
  "code.run": `
    POST :roomId/check  POST :roomId/lakehouse  POST :roomId/flow  POST :roomId/lighthouse  POST :roomId/data/summary  POST :roomId/mcp  POST :roomId/evals
    POST :roomId/werk  POST :roomId/analysis  POST :roomId/kube  POST :roomId/when-broke  POST :roomId/ai/retrieve  POST :roomId/databases/postgres/nearest  POST :roomId/judge  POST :roomId/git
    GET :roomId/databases/:kind/export  GET :roomId/databases/:kind/dump  GET :roomId/sqlite/export  GET :roomId/sqlite/dump  GET :roomId/duckdb/export  GET :roomId/duckdb/dump
    POST :roomId/notebooks/:fileId/run  POST :roomId/notebooks/:fileId/:action  POST :roomId/http/send  POST :roomId/http/send-files  POST :roomId/interview/run-tests
    POST :roomId/automations  GET :roomId/automations/triggers  POST :roomId/automations/triggers  PATCH :roomId/automations/triggers/:id
    POST :roomId/automations/triggers/:id/rotate  DELETE :roomId/automations/triggers/:id  POST :roomId/automations/triggers/poll-test  GET :roomId/automations/triggers/:id/test-event
    GET :roomId/automations/connections  POST :roomId/automations/connections/:name/test  GET :roomId/automations/internet  GET :roomId/automations/variables
    GET :roomId/sandbox/android/app  POST :roomId/sandbox/android/link
    POST :roomId/pipelines  GET :roomId/pipelines/runs/:run/kept/:step  GET :roomId/pipelines/starts  POST :roomId/pipelines/starts`,
  // Editors.
  "files.edit": `
    POST :roomId/references/lookup  POST :roomId/format  POST :roomId/repo/commit  POST :roomId/repo/pulls  POST :roomId/repo/pull  PATCH :roomId/checkpoints/:id  DELETE :roomId/checkpoints/:id
    POST :roomId/ai/restore  POST :roomId/ai/complete  POST :roomId/blobs  POST :roomId/blobs/copy
    PUT :roomId/pages/:pageId/address  DELETE :roomId/pages/:pageId/address`,
  "terminal.open": `
    POST :roomId/dev  DELETE :roomId/dev  POST :roomId/sandbox/restart  GET :roomId/dependencies/search  GET :roomId/dependencies/package
    POST :roomId/databases/:kind  POST :roomId/databases/:kind/stop  DELETE :roomId/databases/:kind  POST :roomId/databases/:kind/query  POST :roomId/databases/:kind/change
    POST :roomId/databases/postgres/meaning  POST :roomId/databases/:kind/reset  POST :roomId/databases/:kind/load  POST :roomId/sqlite/change  POST :roomId/sqlite/query  POST :roomId/sqlite/load  POST :roomId/duckdb/change  POST :roomId/duckdb/query`,
  "room.invite": `GET :id/invite-link`,
  // Owners.
  "room.manage": `
    PATCH :id  GET :id/people  POST :id/people/:userId/approve  PATCH :id/people/:userId  POST :id/people/:userId/handover  DELETE :id/people/:userId  POST :id/people/:userId/allow
    POST :id/invite-link  PUT :roomId/sandbox/image  PUT :roomId/sandbox/size  POST :roomId/repo/publish  POST :roomId/repo/webhook  DELETE :roomId/repo/webhook
    PUT :roomId/automations/connections  DELETE :roomId/automations/connections/:name  PUT :roomId/automations/variables/:name  DELETE :roomId/automations/variables/:name`,
  "sandbox.network": `PUT :roomId/sandbox/installs  DELETE :roomId/sandbox/installs  GET :roomId/sandbox/android/licence  PUT :roomId/sandbox/android/licence  PUT :roomId/automations/internet`,
  "room.delete": `DELETE :id`,
};
/** An interview's own: who may is in the interview, not in the room (interviews.service.ts), and any other room has none. */
const INTERVIEWS = `PUT :roomId/interview/answers/:questionId  POST :roomId/interview/submit  POST :roomId/interview/heartbeat  POST :roomId/interview/recordings`;
const listed = (text) => text.trim().split(/\s{2,}|\n/).map((each) => each.trim()).filter(Boolean);
const expected = new Map([...Object.entries(RIGHTS).flatMap(([right, routes]) => listed(routes).map((route) => [route, right])), ...listed(INTERVIEWS).map((route) => [route, null])]);

const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "--import", "./test/any-input.mjs", "--import", "./test/stop-at-rights.mjs", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "silent", NODE_ENV: "test", APP_URL: ORIGIN, API_RATE_LIMIT: "0" },
  stdio: ["ignore", "ignore", "inherit"],
});

let room;
let cookie;
const send = (method, path, body, base = API) => fetch(`${base}${path}`, { method, redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { origin: ORIGIN, ...(cookie && { cookie }), ...(method !== "GET" && { "content-type": "application/json" }) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
try {
  for (let tries = 0; !(await fetch(`${API}/api/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 80) throw new Error("The API didn't start.");
    await sleep(500);
  }
  const signedIn = await send("POST", "/api/auth/sign-in/email", { email: "test1@codechatter.local", password: "codechatter123" });
  cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  room = (await (await send("POST", "/api/rooms", { name: `Room rights ${randomBytes(3).toString("hex")}`, template: "blank" }, DEV)).json()).id;
  if (!room) throw new Error("Couldn't make a room.");

  const routes = (await apiRoutes()).filter((route) => !route.isPublic && /^\/api\/rooms\/:/.test(route.path)).map(({ method, path }) => ({ method, path, name: `${method} ${path.slice("/api/rooms/".length)}` }));
  const unlisted = routes.filter(({ name }) => !expected.has(name)).map(({ name }) => name);
  check("every route in a room is on the list", routes.length > 120 && unlisted.length === 0, unlisted.join(", "));
  const gone = [...expected.keys()].filter((name) => !routes.some((route) => route.name === name));
  check("and the list has none that are gone", gone.length === 0, gone.join(", "));

  const uuid = randomUUID();
  const params = { roomId: room, userId: "nobody", kind: "postgres", sha256: "a".repeat(64), fileId: uuid, action: "interrupt", number: "1", messageId: uuid, questionId: "q", run: "run", step: "0-0", name: "NAME" };
  const wrong = new Map();
  const queue = [...routes];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let route = queue.shift(); route; route = queue.shift()) {
      const path = route.path.replace(/^\/api\/rooms\/:id/, `/api/rooms/${room}`).replace(/:([A-Za-z0-9]+)/g, (_, name) => encodeURIComponent(params[name] ?? uuid));
      const response = await send(route.method, path);
      const { code = null } = JSON.parse((await response.text()) || "{}");
      const right = response.status === 418 ? code : null;
      if (right !== expected.get(route.name)) wrong.set(route.name, `${right ?? `nothing (${response.status})`}, not ${expected.get(route.name)}`);
      else if (right === null && response.status !== 404) wrong.set(route.name, `${response.status}`);
    }
  }));
  for (const right of [...Object.keys(RIGHTS), null]) {
    const names = [...expected].filter(([, each]) => each === right).map(([name]) => name);
    const off = names.filter((name) => wrong.has(name));
    check(right ? `${right}: asked for by its ${names.length} route${names.length === 1 ? "" : "s"}` : `an interview's own ${names.length} routes are nobody's in an ordinary room`, off.length === 0, off.map((name) => `\n        ${name} asks for ${wrong.get(name)}`).join(""));
  }
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  child.kill();
  if (room) check("the test's room is deleted", (await send("DELETE", `/api/rooms/${room}`, undefined, DEV)).status < 300);
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
