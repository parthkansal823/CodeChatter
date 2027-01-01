// A room's mock server on the dev stack: what a program with its address gets, what a page on another site may read of it, that nothing it sends can act as
// one of our own pages, what never comes with it, what one call can cost, and everything that closes it: turning it off, archiving the room, an interview, a
// demo guest's room, and an organisation that keeps its rooms to itself.
//   node --env-file=../../.env test/mock-server.e2e.mjs        (from apps/api, with the dev stack running)
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { signServiceToken } from "@codechatter/auth/service-token";
import { mockSubject } from "@codechatter/contracts";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";

const API = `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api`;
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 700)}`}`);
};

/** Yjs and the live document, as collab has them: the API has neither. */
const collab = new URL("../../collab/node_modules/", import.meta.url);
const Y = await import(new URL("yjs/dist/yjs.mjs", collab));
const { roomDocName } = await import(new URL("@codechatter/workspace-model/dist/index.js", collab));
const { mockTokenOf, setMockServer } = await import(new URL("@codechatter/workspace-model/dist/api-mock.js", collab));
const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import(new URL("@hocuspocus/provider/dist/hocuspocus-provider.esm.js", collab));
const { default: WebSocket } = await import("ws");

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const { organization, orgPolicies, rooms, user } = schema;
const tag = `mock-${randomBytes(4).toString("hex")}`;
// Built here, so that no scan of the repo finds a key in it.
const KEY = ["sk", "proj", randomBytes(24).toString("hex")].join("-");

async function signIn(email) {
  const response = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const api = async (method, path, body) => {
    const answer = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  return { api, id: (await api("GET", "/me")).user.id };
}

/** Changes the room's saved requests, as someone with them open does, and waits until it's sent. */
async function edit(room, change) {
  const doc = new Y.Doc();
  const name = roomDocName(room, "api");
  const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: () => signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub: name }, 300) });
  provider.attach();
  await Promise.race([new Promise((resolve) => provider.on("synced", resolve)), sleep(15_000).then(() => Promise.reject(new Error(`${name} didn't come`)))]);
  const answer = change(doc);
  for (let i = 0; i < 100 && provider.hasUnsyncedChanges; i += 1) await sleep(50);
  provider.destroy();
  socket.destroy();
  return answer;
}
let order = 0;
/** A saved request, as API Studio writes it, with only what the mock server reads. */
function save(doc, name, method, url, example, { others = {}, ...more } = {}) {
  const node = new Y.Map();
  const text = new Y.Text();
  text.insert(0, url);
  for (const [key, value] of Object.entries({ id: name, kind: "request", name, parentId: null, order: (order += 1), protocol: "http", method, url: text, ...more })) node.set(key, value);
  for (const [key, one] of Object.entries({ ...(example && { example }), ...others })) {
    const saved = new Y.Map();
    const { body = "", encoding = "text", status = 200, headers = [["Content-Type", "application/json"]], ...rest } = one;
    const written = new Y.Text();
    written.insert(0, body);
    for (const [key, value] of Object.entries({ status, statusText: "", headers, body: encoding === "base64" ? body : written, bodyEncoding: encoding, savedAt: 1, savedBy: "Test", ...rest })) saved.set(key, value);
    node.set(key, saved);
  }
  doc.getMap("nodes").set(name, node);
}

/** A program somewhere, with an address of its own so the limits aren't shared with whoever else is testing. */
const caller = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
const us = caller();
async function call(base, path, { method = "GET", headers = {}, body, ip = us } = {}) {
  const response = await fetch(`${API}/mock/${base}${path}`, { method, redirect: "manual", headers: { "x-forwarded-for": ip, ...headers }, body });
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString("utf8");
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // It isn't JSON.
  }
  return { status: response.status, headers: response.headers, bytes, text, json };
}
/** Asks until it's as expected: what's written is saved a moment later, and a room is remembered for a moment. */
async function until(base, path, right, options) {
  let answer;
  for (let i = 0; i < 40; i += 1) {
    answer = await call(base, path, options);
    if (right(answer)) return answer;
    await sleep(500);
  }
  return answer;
}

const made = [];
let orgId;
let owner;
try {
  owner = await signIn("test1@codechatter.local");
  orgId = (await owner.api("POST", "/auth/organization/create", { name: "Mock server", slug: tag })).id;
  await owner.api("POST", "/auth/organization/set-active", { organizationId: orgId });
  const room = (await owner.api("POST", "/rooms", { name: "Mock server", templateId: "blank", visibility: "private", joinPolicy: "invite" })).id;
  made.push(room);
  await db.update(rooms).set({ orgId }).where(eq(rooms.id, room));

  const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const token = await edit(room, (doc) => {
    doc.transact(() => {
      save(doc, "Pets", "GET", "{{baseUrl}}/pets", { body: '[{"id":1,"name":"रेक्स"}]', headers: [["Content-Type", "application/json"], ["X-Total-Count", "1"], ["Set-Cookie", "sid=1"], ["Location", "https://example.org"]] });
      save(doc, "One pet", "GET", "{{baseUrl}}/pets/{{petId}}", { body: '{"id":{{petId}},"link":"/pets/{{petId}}","made":"{{$guid}}"}' });
      save(doc, "New pet", "POST", "{{baseUrl}}/pets", { status: 201, body: '{"id":2}', headers: [["Content-Type", "application/json"], ["Location", "/pets/2"]] });
      save(doc, "Remove pet", "DELETE", "{{baseUrl}}/pets/{{petId}}", { status: 204, headers: [] });
      save(doc, "Not written", "GET", "{{baseUrl}}/later");
      save(doc, "Photo", "GET", "{{baseUrl}}/photo", { body: DOT, encoding: "base64", headers: [["Content-Type", "image/png"]] });
      save(doc, "Page", "GET", "{{baseUrl}}/page", { body: "<script>alert(document.domain)</script>", headers: [["Content-Type", "text/html"]] });
      save(doc, "Script", "GET", "{{baseUrl}}/app.js", { body: "alert(1)", headers: [["Content-Type", "text/javascript"]] });
      save(doc, "Moved", "GET", "{{baseUrl}}/moved", { status: 302, body: "", headers: [["Location", "https://example.org"]] });
      save(doc, "Sign in", "POST", "{{baseUrl}}/login", { body: JSON.stringify({ token: KEY, name: "Rex" }), headers: [["Content-Type", "application/json"], ["X-Key", KEY]] });
      save(doc, "Hook", "POST", `https://hooks.example.com/services/T0/B0/${randomBytes(16).toString("hex")}`, { body: "{}" });
      save(doc, "Grows", "GET", "{{baseUrl}}/grows/{{a}}", { body: `["${"{{a}}".repeat(60_000)}"]` });
      save(doc, "Order", "GET", "{{baseUrl}}/orders/{{id}}", { body: '{"id":{{id}}}' }, { others: { "example:b": { status: 404, name: "कोई ऑर्डर नहीं", body: '{"gone":{{id}}}', order: 2 }, "example:c": { status: 500, name: `Broken ${KEY}`, body: "{}", waitMs: 1_500, order: 3 } } });
      save(doc, "Slow", "GET", "{{baseUrl}}/slow", { body: '{"slow":true}', waitMs: 10_000 });
      setMockServer(doc, true);
    });
    return mockTokenOf(doc);
  });
  const base = `${room}/${token}`;

  const pets = await until(base, "/pets", ({ status }) => status === 200);
  check("a saved example answers at the mock server's address, to anyone", pets.status === 200 && pets.json?.[0]?.name === "रेक्स", pets.text);
  check("with its type and its own headers", pets.headers.get("content-type") === "application/json; charset=utf-8" && pets.headers.get("x-total-count") === "1" && decodeURIComponent(pets.headers.get("x-mock-request")) === "Pets", [...pets.headers]);
  check("never a cookie, nor a way to somewhere else", !pets.headers.has("set-cookie") && !pets.headers.has("location"), [...pets.headers]);
  const one = await call(base, "/pets/7");
  const named = await call(base, `/pets/${encodeURIComponent('re"x')}`);
  check("what the call has in a variable's place is filled in, as JSON", one.json?.id === 7 && one.json.link === "/pets/7" && /^[0-9a-f-]{36}$/.test(one.json.made) && named.json?.id === 're"x', [one.text, named.text]);
  const created = await call(base, "/pets", { method: "POST", headers: { "content-type": "application/json" }, body: '{"name":"Mo"' });
  const removed = await call(base, "/pets/7", { method: "DELETE" });
  check("each method has its own, whatever is sent with it", created.status === 201 && created.json?.id === 2 && created.headers.get("location") === "/pets/2" && removed.status === 204 && removed.text === "", [created.status, created.text, removed.status]);
  const large = await call(base, "/pets", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(3 * 1024 * 1024) }).catch((error) => ({ status: 0, text: String(error) }));
  check("a large body is no matter: nobody reads it", large.status === 201, large);
  const head = await call(base, "/pets", { method: "HEAD" });
  check("HEAD is GET without its body", head.status === 200 && head.text === "" && Number(head.headers.get("content-length")) === pets.bytes.length, [head.status, ...head.headers]);
  const photo = await call(base, "/photo");
  check("a file comes as it was saved", photo.headers.get("content-type") === "image/png" && photo.bytes.equals(Buffer.from(DOT, "base64")), [...photo.headers]);

  const later = await call(base, "/later");
  const nothing = await call(base, "/cats");
  const wrong = await call(base, "/pets", { method: "PATCH" });
  check("a request with no example says so", later.status === 404 && /“Not written” has no example response yet/.test(later.json?.error), later.text);
  check("an address that isn't saved gets what there is", nothing.status === 404 && nothing.json?.requests.includes("GET /pets/{{petId}}") && !nothing.json.requests.includes("GET /later"), nothing.text);
  check("without the part of an address that's a key by itself", nothing.json?.requests.includes("POST /services/T0/B0/[hidden]"), nothing.text);
  check("another method is told which there are", wrong.status === 405 && wrong.headers.get("allow") === "GET, POST", [wrong.status, wrong.text]);
  const signed = await call(base, "/login", { method: "POST" });
  check("what looks like a key doesn't come out", signed.json?.name === "Rex" && !signed.text.includes(KEY) && ![...signed.headers].join().includes(KEY), signed.text);

  // Several examples for one request, and answers that take their time.
  const first = await call(base, "/orders/7");
  const gone = await call(base, "/orders/7", { headers: { "x-mock-response-code": "404" } });
  const byName = await call(base, "/orders/7", { headers: { "x-mock-response-name": encodeURIComponent("कोई ऑर्डर नहीं") } });
  check("a call can ask for another example, by its status or its name", first.status === 200 && first.json?.id === 7 && gone.status === 404 && gone.json?.gone === 7 && byName.status === 404 && decodeURIComponent(byName.headers.get("x-mock-example")) === "कोई ऑर्डर नहीं", [first.text, gone.text, byName.text]);
  const startedSlow = Date.now();
  const broken = await call(base, "/orders/7", { headers: { "x-mock-response-code": "500" } });
  check("one that waits comes when it says", broken.status === 500 && Date.now() - startedSlow >= 1_450 && Date.now() - startedSlow < 6_000, [broken.status, Date.now() - startedSlow]);
  const noSuch = await call(base, "/orders/7", { headers: { "x-mock-response-code": "418" } });
  check("one that isn't there is said, with what there is, and no key", noSuch.status === 404 && noSuch.json?.examples.length === 3 && noSuch.json.examples[1] === "404 कोई ऑर्डर नहीं" && !noSuch.text.includes(KEY) && ![...broken.headers].join().includes(KEY), noSuch.text);
  await edit(room, (doc) => doc.getMap("nodes").get("Order").set("sentExample", "example:b"));
  const chosen = await until(base, "/orders/7", ({ status }) => status === 404);
  const still = await call(base, "/orders/7", { headers: { "x-mock-response-code": "200" } });
  check("the one that's chosen in the room is sent to everyone", chosen.status === 404 && chosen.json?.gone === 7 && still.status === 200, [chosen.text, still.status]);
  // They go away without waiting, so others aren't told that there are too many.
  const impatient = Array.from({ length: 80 }, () => fetch(`${API}/mock/${base}/slow`, { headers: { "x-forwarded-for": caller() }, signal: AbortSignal.timeout(700) }).then(({ status }) => status, () => "left"));
  const waited = await Promise.all(impatient);
  await sleep(300);
  const next = fetch(`${API}/mock/${base}/slow`, { headers: { "x-forwarded-for": us }, signal: AbortSignal.timeout(900) }).then(({ status }) => status, () => "waiting");
  check("only so many wait at once, and those who leave make room", waited.filter((one) => one === 429).length === 20 && waited.filter((one) => one === "left").length === 60 && (await next) === "waiting", waited.join());
  const meanwhile = await call(base, "/pets");
  check("and the others are answered meanwhile", meanwhile.status === 200, meanwhile.status);
  await edit(room, (doc) => doc.getMap("settings").set("mockWaitMs", 1_000));
  let slow = 0;
  for (let i = 0; i < 20 && slow < 950; i += 1) {
    const from = Date.now();
    await call(base, "/pets");
    slow = Date.now() - from;
    if (slow < 950) await sleep(500);
  }
  await edit(room, (doc) => doc.getMap("settings").delete("mockWaitMs"));
  let quick = Infinity;
  for (let i = 0; i < 20 && quick > 900; i += 1) {
    const from = Date.now();
    await call(base, "/pets");
    quick = Date.now() - from;
    if (quick > 900) await sleep(500);
  }
  check("every answer can be slow, and quick again", slow >= 950 && slow < 6_000 && quick < 900, [slow, quick]);

  const site = "https://shop.example.org";
  const read = await call(base, "/pets", { headers: { origin: site } });
  check("a page on any site may read it, with its cookies too", read.headers.get("access-control-allow-origin") === site && read.headers.get("access-control-allow-credentials") === "true" && /x-total-count/.test(read.headers.get("access-control-expose-headers")) && /origin/i.test(read.headers.get("vary")), [...read.headers]);
  const asked = await call(base, "/pets/7", { method: "OPTIONS", headers: { origin: site, "access-control-request-method": "DELETE", "access-control-request-headers": "authorization, content-type" } });
  check("and may send any method and headers", asked.status === 204 && asked.headers.get("access-control-allow-methods") === "DELETE" && asked.headers.get("access-control-allow-headers") === "authorization, content-type", [...asked.headers]);

  const page = await call(base, "/page");
  const script = await call(base, "/app.js");
  const plain = [page, script].every(({ headers }) => headers.get("content-type") === "text/plain; charset=utf-8" && headers.get("x-content-type-options") === "nosniff" && /^sandbox; default-src 'none'/.test(headers.get("content-security-policy")));
  check("a page or a script is sent as text, and nothing can run on our own address", plain, [...page.headers]);
  const moved = await call(base, "/moved");
  check("it can't send anyone from our address to another", moved.status === 302 && !moved.headers.has("location"), [...moved.headers]);

  const started = Date.now();
  const grows = await call(base, `/grows/${"x".repeat(4000)}`);
  check("an example that grows without end isn't sent, and costs little", grows.status === 500 && /too large to send/.test(grows.json?.error) && Date.now() - started < 3_000, [grows.status, Date.now() - started]);
  const long = await call(base, `/${"x".repeat(5000)}`);
  check("nor is an address without end looked for", long.status === 414, long.status);
  const together = await Promise.all(Array.from({ length: 40 }, () => call(base, "/pets")));
  check("many calls at once all get it", together.every(({ status }) => status === 200), together.map(({ status }) => status));

  await edit(room, (doc) => doc.getMap("nodes").get("Pets").get("example").get("body").insert(1, '{"id":0},'));
  const changed = await until(base, "/pets", ({ json }) => json?.length === 2);
  check("what's changed is there a few seconds later", changed.json?.length === 2, changed.text);

  // What closes it.
  const isOpen = async () => (await until(base, "/pets", ({ status }) => status === 200)).status === 200;
  const set = (fields) => owner.api("GET", `/orgs/${orgId}/policy`).then((view) => owner.api("PUT", `/orgs/${orgId}/policy`, { ...(view.policy ?? view), ...fields }));
  await set({ publicRooms: false });
  const noPublic = await call(base, "/pets");
  await set({ publicRooms: true });
  check("an organisation without public rooms has none, at once", noPublic.status === 404 && !noPublic.text.includes("Rex") && (await isOpen()), noPublic.text);
  await db.insert(user).values({ id: tag, name: "A guest", email: `${tag}@guest.codechatter.local`, emailVerified: true });
  for (const [name, fields, back] of [["a demo guest's room", { createdBy: tag }, { createdBy: owner.id }], ["an archived room", { archivedAt: new Date() }, { archivedAt: null }], ["an interview", { kind: "interview" }, { kind: "workspace" }]]) {
    await db.update(rooms).set(fields).where(eq(rooms.id, room));
    const shut = (await call(base, "/pets")).status;
    await db.update(rooms).set(back).where(eq(rooms.id, room));
    check(`${name} has none`, shut === 404 && (await isOpen()), shut);
  }
  const strangers = [await call(`${room}/${"0".repeat(32)}`, "/pets"), await call(`AAAAAA/${token}`, "/pets"), await call(`${room}/x`, "/pets"), await call(room, "")];
  check("a wrong address says the same, whatever is wrong with it", strangers.every(({ status }) => status === 404) && new Set(strangers.slice(0, 3).map(({ text }) => text)).size === 1, strangers.map(({ status, text }) => [status, text]));

  const answer = (path, sub, headers = {}) => fetch(`${COLLAB.replace(/^ws/, "http")}/internal/rooms/${room}/mock/${path}?method=GET&path=%2Fpets&query=`, { headers: { ...(sub && { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub })}` }), ...headers } }).then(({ status }) => status);
  const direct = [await answer(token, mockSubject(room)), await answer(token, null), await answer(token, mockSubject("OTHER2")), await answer("0".repeat(32), mockSubject(room)), await answer(token, mockSubject(room), { "x-forwarded-for": "203.0.113.9" })];
  check("collab answers only the API, for this room and with its token", direct.join() === "200,404,404,404,404", direct);

  const guesser = caller().replace("198.51.100", "192.0.2");
  const guesses = [];
  for (let i = 0; i < 5; i += 1) guesses.push(...(await Promise.all(Array.from({ length: 16 }, (_, k) => call(`${room}/${(i * 16 + k).toString(16).padStart(32, "0")}`, "/pets", { ip: guesser })))).map(({ status }) => status));
  check("someone trying addresses is soon told to wait, and nobody else is", guesses.includes(429) && guesses.every((status) => status === 404 || status === 429) && (await call(base, "/pets")).status === 200, guesses.join());

  await edit(room, (doc) => setMockServer(doc, false));
  const off = await until(base, "/pets", ({ status }) => status === 404);
  const again = await edit(room, (doc) => (setMockServer(doc, true), mockTokenOf(doc)));
  const fresh = await until(`${room}/${again}`, "/pets", ({ status }) => status === 200);
  check("turned off it's gone, and turned on again it has another address", off.status === 404 && again !== token && fresh.status === 200 && (await call(base, "/pets")).status === 404, [off.status, fresh.status]);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  for (const id of made) await owner.api("DELETE", `/rooms/${id}`).catch(() => {});
  if (made.length > 0) await db.delete(rooms).where(inArray(rooms.id, made));
  if (orgId) {
    await db.delete(orgPolicies).where(eq(orgPolicies.orgId, orgId));
    await db.delete(organization).where(eq(organization.id, orgId));
  }
  await db.delete(user).where(eq(user.id, tag));
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
