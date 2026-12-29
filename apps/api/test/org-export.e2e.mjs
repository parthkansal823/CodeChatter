// An organisation taken out as one zip, on the dev stack, in a throwaway organisation: its owner gets exactly what's in the rooms they may open (files, chat,
// pages, drawings, tasks and the rest), and by name only those they may not; an admin and a stranger are refused; no secret and nobody's private notes are
// anywhere in the bytes; no sandbox is started; a download that's cut short says so; and, with APIs of its own whose runner or collab is away, the rest still comes.
//   node --env-file=../../.env test/org-export.e2e.mjs        (from apps/api, with the dev stack running and the dev watcher's dist built)
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Redis } from "ioredis";

// The app's own reader of zips, which shares nothing with what writes this one.
import { unzip } from "../../web/lib/zip.ts";

const run = promisify(execFile);
const API = `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api`;
const AWAY = "http://127.0.0.1:4028/api";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 600)}`}`);
};

/** Yjs and the live document, as collab has them: the API has neither. */
const collab = new URL("../../collab/node_modules/", import.meta.url);
const Y = await import(new URL("yjs/dist/yjs.mjs", collab));
const { addTask, addTour, addTourStop, createBinaryFileAtPath, createCommentThread, filesDocName, findByPath, roomDocName } = await import(new URL("@codechatter/workspace-model/dist/index.js", collab));
const { createPage, trashPage } = await import(new URL("@codechatter/workspace-model/dist/docs/pages-model.js", collab));
const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import(new URL("@hocuspocus/provider/dist/hocuspocus-provider.esm.js", collab));
const { default: WebSocket } = await import("ws");

const { db, close } = createDb(process.env.DATABASE_URL, { max: 3 });
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const { auditEvents, interviews, interviewScorecards, member, messages, orgAi, organization, orgPolicies, orgScim, orgSso, orgSsoDomains, roomMembers, rooms, scimGroup, scimGroupMember, scimUser, usageDaily, webhooks } = schema;
const tag = `org-export-${randomBytes(4).toString("hex")}`;
/** In everything that must not come out, each with its own ending to say which did. */
const HIDDEN = `HIDDEN${randomBytes(6).toString("hex")}`;
const hidden = (what) => `${HIDDEN}-${what}`;

async function signIn(email) {
  const response = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const api = async (method, path, body, base = API) => {
    const binary = body instanceof Uint8Array;
    const response = await fetch(`${base}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": binary ? "application/octet-stream" : "application/json" }) }, body: binary ? body : body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  return { cookie, api, id: (await api("GET", "/me")).body.user.id };
}

/** Files into a room's live document, through the runner, as a person's agent writes them. */
async function write(room, files) {
  const response = await fetch(`${RUNNER}/rooms/${room}/files`, {
    method: "POST",
    headers: { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "runner", sub: room, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" },
    body: JSON.stringify({ op: "change", write: Object.entries(files).map(([path, content]) => ({ path, content })) }),
  });
  const answer = await response.json();
  if (!answer.ok) throw new Error(`Couldn't write ${room}'s files: ${JSON.stringify(answer)}`);
}
/** Changes one of a room's live documents, as someone with it open does. */
async function edit(name, change) {
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100", WebSocketPolyfill: WebSocket });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: () => signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub: name }, 300) });
  provider.attach();
  await Promise.race([new Promise((resolve) => provider.on("synced", resolve)), sleep(15_000).then(() => Promise.reject(new Error(`${name} didn't come`)))]);
  const answer = change(doc);
  for (let i = 0; i < 100 && provider.hasUnsyncedChanges; i += 1) await sleep(50);
  provider.destroy();
  socket.destroy();
  return answer;
}
/** Binary files into its tree; their bytes are uploaded apart. */
const writeBinary = (room, blobs) => edit(filesDocName(room), (doc) => {
  for (const [path, blob] of Object.entries(blobs)) createBinaryFileAtPath(doc, path, blob);
});

const mapOf = (fields) => new Y.Map(Object.entries(fields));
const say = (text) => (doc) => {
  const block = new Y.XmlElement("paragraph");
  block.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment("content").push([block]);
};
const put = (map, entries) => (doc) => {
  for (const [id, fields] of Object.entries(entries)) doc.getMap(map).set(id, mapOf(fields));
};
/** A page, a drawing of each kind, a task and one of each other thing, with `word` in them all. */
async function fill(room, by, word) {
  const id = (what) => `${what}-${randomBytes(6).toString("hex")}`;
  const [board, bin, design, diagram] = ["board", "bin", "design", "diagram"].map(id);
  const [page, gone] = await edit(roomDocName(room, "pages"), (doc) => {
    const ids = [`Plan ${word}`, `Old ${hidden("trashed-page")}`].map((title) => createPage(doc, { title, createdBy: by.id }));
    createPage(doc, { title: "Inside", parentId: ids[0], createdBy: by.id });
    trashPage(doc, ids[1]);
    return ids;
  });
  const { file, stop, about } = await edit(filesDocName(room), (doc) => {
    const found = findByPath(doc, "src/app.ts");
    const [comments, tours] = [new Y.Doc(), new Y.Doc()];
    if (found) {
      createCommentThread(comments, doc, { fileId: found.id, from: 0, to: 6, by, text: `Why ${word}?` });
      addTourStop(tours, doc, addTour(tours, { title: `Tour ${word}`, createdBy: by.id }), { fileId: found.id, startLine: 1, endLine: 1, title: "Here" });
    }
    return { file: found, about: Y.encodeStateAsUpdate(comments), stop: Y.encodeStateAsUpdate(tours) };
  });
  const item = (name, trashedAt = null) => ({ name, createdAt: Date.now(), trashedAt });
  const shape = (text) => ({ s1: { type: "text", x: 0, y: 0, w: 200, h: 30, z: "a0", text, fill: "var(--foreground)" } });
  await Promise.all([
    edit(roomDocName(room, "page", page), (doc) => {
      say(`On the page: ${word}`)(doc);
      doc.getMap("comments").set("t1", mapOf({ quote: "On the page", at: Date.now(), messages: Y.Array.from([{ id: "m1", by, at: Date.now(), text: `Beside it: ${word}` }]) }));
    }),
    edit(roomDocName(room, "page", gone), say(hidden("trashed-page-text"))),
    edit(roomDocName(room, "notes"), say(`Shared: ${word}`)),
    edit(roomDocName(room, "mine", by.id), say(hidden("private-notes"))),
    edit(roomDocName(room, "boards"), put("items", { [board]: item("Ideas: one"), [bin]: item("Thrown away", Date.now()) })),
    edit(roomDocName(room, "board", board), put("shapes", shape(`Drawn ${word}`))),
    edit(roomDocName(room, "board", bin), put("shapes", shape(hidden("trashed-board")))),
    edit(roomDocName(room, "designs"), put("items", { [design]: item("Home") })),
    edit(roomDocName(room, "design", design), put("shapes", shape(`Designed ${word}`))),
    edit(roomDocName(room, "diagrams"), put("items", { [diagram]: item("Flow") })),
    edit(roomDocName(room, "diagram", diagram), (doc) => doc.getMap("diagram").set("xml", `<mxfile ${word}="1"/>`)),
    edit(roomDocName(room, "tasks"), (doc) => addTask(doc, { title: `=Do ${word}`, createdBy: by.id })),
    edit(roomDocName(room, "prompts"), put("prompts", { p1: { id: "p1", name: `Ask ${word}`, createdAt: 1 } })),
    edit(roomDocName(room, "api"), (doc) => {
      put("nodes", { r1: { id: "r1", kind: "request", name: `Get ${word}`, parentId: null, order: 1, method: "GET", url: new Y.Text("https://api.example.test") } })(doc);
      put("environments", { e1: { id: "e1", name: "Live", order: 1, variables: Y.Array.from([mapOf({ id: "v1", key: "token", value: hidden("api-secret"), secret: true, enabled: true })]) } })(doc);
      doc.getMap("settings").set("mockToken", hidden("mock-token"));
    }),
    file && edit(roomDocName(room, "comments"), (doc) => Y.applyUpdate(doc, about)),
    file && edit(roomDocName(room, "tours"), (doc) => Y.applyUpdate(doc, stop)),
  ]);
}
/** An API of the test's own on :4028, with something of its settings changed. */
async function apiWith(changed) {
  child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], { env: { ...process.env, API_PORT: "4028", LOG_LEVEL: "silent", NODE_ENV: "test", APP_URL: ORIGIN, ...changed }, stdio: ["ignore", "ignore", "inherit"] });
  for (let tries = 0; !(await fetch(`${AWAY}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 80) throw new Error("The test's own API didn't start.");
    await sleep(500);
  }
  return async () => {
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await ended;
  };
}

let owner;
let other;
let orgId;
let child;
const made = [];
const exportsOf = (id) => `/orgs/${id}/export`;
const quota = async () => {
  for (const id of [owner?.id, other?.id].filter(Boolean)) for (const key of await redis.keys(`org:export:${id}:*`)) await redis.del(key);
};
/** Asks for one and takes it all, as the page and the browser do. */
async function exported(base = API) {
  const ticket = await owner.api("POST", exportsOf(orgId), undefined, base);
  if (ticket.status !== 201) throw new Error(`No export: ${ticket.status} ${JSON.stringify(ticket.body)}`);
  const response = await fetch(`${base}${exportsOf(orgId)}/${ticket.body.id}/zip`, { headers: { cookie: owner.cookie } });
  const bytes = new Uint8Array(await response.arrayBuffer());
  await sleep(300);
  const { entries, skipped } = await unzip(bytes);
  const files = new Map(entries.map(({ path, data }) => [path, Buffer.from(data)]));
  return { id: ticket.body.id, response, bytes, files, skipped, text: (path) => files.get(path)?.toString("utf8") ?? "", json: (path) => JSON.parse(files.get(path)?.toString("utf8") ?? "null"), progress: (await owner.api("GET", `${exportsOf(orgId)}/${ticket.body.id}`, undefined, base)).body };
}

try {
  owner = await signIn("test1@codechatter.local");
  other = await signIn("test2@codechatter.local");
  await quota();
  orgId = (await owner.api("POST", "/auth/organization/create", { name: "=Export, Inc.", slug: tag })).body.id;

  const routes = [["GET", ""], ["POST", ""], ["GET", `/${randomUUID()}`], ["GET", `/${randomUUID()}/zip`]];
  const answers = async (who, id) => (await Promise.all(routes.map(([method, path]) => who.api(method, `${exportsOf(id)}${path}`)))).map(({ status, body }) => `${status} ${body.detail}`);
  const [stranger, nowhere] = [await answers(other, orgId), await answers(other, "no-such-organisation")];
  check("a stranger is refused by all four routes", stranger.every((answer) => answer.startsWith("403 ")), stranger.join(", "));
  check("in the words they'd get if the organisation didn't exist", JSON.stringify(stranger) === JSON.stringify(nowhere), nowhere.join(", "));

  await db.insert(member).values({ id: randomUUID(), organizationId: orgId, userId: other.id, role: "admin", createdAt: new Date() });
  const admin = await answers(other, orgId);
  check("so is an admin", admin.every((answer) => answer.startsWith("403 ")), admin.join(", "));

  // The organisation, with a secret in each place it has one.
  for (const who of [owner, other]) await who.api("POST", "/auth/organization/set-active", { organizationId: orgId });
  const room = async (who, name, visibility = "private") => {
    const { status, body } = await who.api("POST", "/rooms", { name, description: `About ${name}`, templateId: "blank", visibility, joinPolicy: "invite" });
    if (status >= 300) throw new Error(`No room: ${status} ${JSON.stringify(body)}`);
    made.push([who, body.id]);
    return body;
  };
  const open = await room(owner, "Main: API/v2");
  const closed = await room(other, "Board only");
  const shown = await room(other, "Open to all", "public");
  await db.insert(orgAi).values({ orgId, provider: "anthropic", model: "claude-sonnet-5-6", vision: true, keySealed: hidden("ai-key"), keyHint: hidden("ai-hint") });
  await db.insert(orgSso).values({ orgId, name: "Export Ltd", issuer: "https://id.example.test", clientId: "codechatter", clientSecretSealed: hidden("sso-secret"), endpoints: { authorization: "https://id.example.test/a", token: "https://id.example.test/t", userInfo: null, jwks: "https://id.example.test/k", tokenAuth: "client_secret_basic" } });
  await db.insert(orgSsoDomains).values({ orgId, domain: "export.example.test", token: hidden("sso-token") });
  const [scimId, now] = [`scim-${orgId}`, new Date()];
  const from = { connectionId: orgId, provisioningDomainId: orgId, createdAt: now, updatedAt: now };
  await db.insert(orgScim).values({ orgId, tokenHash: hidden("scim-hash"), tokenEnd: "wxyz", tokenAt: now, createdBy: owner.id, adminGroupId: scimId });
  await db.insert(scimUser).values({ ...from, id: scimId, userId: other.id, connectionUserKey: scimId, userName: "tess@export.example.test", userNameKey: scimId, primaryEmail: "tess@export.example.test", workEmailValueIndex: "", emailValueIndex: "", displayName: "Tess", formattedName: "Tess", serializedEmails: "[]", active: true, orderKey: scimId });
  await db.insert(scimGroup).values({ ...from, id: scimId, displayName: "Admins there", displayNameKey: scimId, orderKey: scimId });
  await db.insert(scimGroupMember).values({ id: scimId, connectionId: orgId, groupId: scimId, scimUserId: scimId, membershipKey: scimId, createdAt: now });
  await db.insert(webhooks).values({ orgId, url: `https://hooks.example.test/in?token=${hidden("hook-query")}`, secretSealed: hidden("hook-secret"), events: ["org.export", "room.create"], active: false, description: "To the archive" });
  await db.insert(usageDaily).values([["2026-10-30", 2, 1500], ["2026-10-31", 3, 500], ["2026-11-01", 7, 4000]].map(([day, count, ms]) => ({ orgId, day, kind: "run", roomId: open.id, userId: owner.id, count, ms })));
  await db.insert(auditEvents).values({ orgId, actorId: owner.id, action: "room.update", targetType: "room", targetId: "GONE01", data: { name: "=1+1" }, userAgent: '=HYPERLINK("https://example.test")' });
  const secretSettings = { connections: { c1: { sealed: hidden("connection") } }, variables: { TOKEN: { value: hidden("variable") } }, inviteGeneration: hidden("invite") };
  await db.update(rooms).set({ settings: sql`${rooms.settings} || ${JSON.stringify(secretSettings)}::jsonb` }).where(eq(rooms.id, open.id));

  const files = { "README.md": "# Hello\r\nनमस्ते 🎉\n", "src/app.ts": "export const a = 1;\n", "src/empty.txt": "", "aux.txt": "a device on Windows\n", "a:b/one.txt": "1\n", "a?b/two.txt": "2\n", "readme.md": "the other one\n", "=cmd.csv": "kept as it is\n" };
  await write(open.id, files);
  const picture = randomBytes(70_000);
  const uploaded = await owner.api("POST", `/rooms/${open.id}/blobs?name=logo.png&type=image/png`, picture);
  await writeBinary(open.id, { "img/logo.png": uploaded.body, "img/gone.png": { sha256: createHash("sha256").update(tag).digest("hex"), size: 9, type: "image/png" } });
  await write(closed.id, { "secret.txt": hidden("closed-file") });
  await write(shown.id, { "public.txt": "for everyone\n" });
  const [me, them] = [{ id: owner.id, name: "Owner" }, { id: other.id, name: "Other" }];
  await Promise.all([fill(open.id, me, "INSIDE"), fill(closed.id, them, hidden("closed-room"))]);
  const chat = Array.from({ length: 1_203 }, (_, i) => ({ roomId: open.id, userId: i % 2 ? owner.id : other.id, body: `Message ${i} "quoted" 🎉` }));
  for (const message of chat.splice(0, 3)) await db.insert(messages).values(message);
  await db.insert(messages).values(chat);
  await db.insert(messages).values([{ roomId: open.id, userId: owner.id, body: hidden("deleted-message"), deletedAt: new Date() }, { roomId: closed.id, userId: other.id, body: hidden("closed-chat") }]);

  const question = await owner.api("POST", "/interview-questions", {
    title: "Add two numbers", kind: "coding", prompt: "Read two numbers and print the sum.", file: "main.py", starterFiles: [{ path: "main.py", content: "# start here\n" }],
    tests: [{ id: "t1", input: "1 2", expected: "3", hidden: false }, { id: "t2", input: hidden("test-in"), expected: hidden("test-out"), hidden: true }], rubric: [{ id: "r1", label: "Clear code" }], durationMinutes: 60, timeLimitMs: 2000,
  });
  const sitting = async (who, name) => {
    if (!question.body.id) throw new Error(`No question: ${question.status} ${JSON.stringify(question.body)}`);
    const { status, body } = await who.api("POST", "/interviews", { questionId: question.body.id, candidateName: name, candidateEmail: `${name.toLowerCase()}@example.test` });
    if (status >= 300) throw new Error(`No interview: ${status} ${JSON.stringify(body)}`);
    const interview = body.interview ?? body;
    made.push([who, interview.roomId]);
    return interview;
  };
  const mine = await sitting(owner, "Asha");
  const theirs = await sitting(other, "Bela");
  await db.update(interviews).set({ status: "finished", startedAt: new Date(), finishedAt: new Date(), aiReview: { at: "", model: "", summary: hidden("ai-review"), findings: [], questions: [], looked: { camera: false, screen: false }, note: null } }).where(eq(interviews.id, mine.id));
  await db.insert(roomMembers).values({ roomId: mine.roomId, userId: other.id, role: "interviewer" }).onConflictDoNothing();
  await db.insert(interviewScorecards).values({ interviewId: mine.id, interviewerId: other.id, notes: hidden("scorecard"), overall: 4, recommendation: "yes", submittedAt: new Date() });
  await write(theirs.roomId, { "answer.py": hidden("their-interview") });
  await sleep(500);

  const view = await owner.api("GET", exportsOf(orgId));
  check("the owner is told how many rooms would come in full", view.status === 200 && JSON.stringify(view.body) === JSON.stringify({ rooms: 5, open: 3, refusal: null }) && view.headers.get("cache-control")?.includes("no-store"), JSON.stringify(view.body));

  const all = await exported();
  check("it's a zip to save, and not to keep in a cache", all.response.status === 200 && all.response.headers.get("content-type") === "application/zip" && /^attachment; filename="org-export-[0-9a-f]+-\d{4}-\d\d-\d\d\.zip"$/.test(all.response.headers.get("content-disposition")) && all.response.headers.get("cache-control").includes("no-store"), JSON.stringify([...all.response.headers]));
  const names = [...all.files.keys()];
  const base = `rooms/${open.id} Main_ API_v2/`;
  const wanted = ["README.md", "readme (2).md", "src/app.ts", "src/empty.txt", "_aux.txt", "a_b/one.txt", "a_b (2)/two.txt", "=cmd.csv", "img/logo.png"].map((name) => `${base}files/${name}`);
  check("every name in it is safe to unpack", all.skipped.length === 0 && names.every((name) => !/[<>:"\\|?*\u0000-\u001f]/.test(name)) && new Set(names.map((name) => name.toLowerCase())).size === names.length, names.join("\n"));
  check("it has the room's files, each of them", wanted.every((name) => all.files.has(name)) && names.filter((name) => name.startsWith(`${base}files/`)).length === wanted.length, names.filter((name) => name.startsWith(base)).join("\n"));
  const same = (name, content) => all.text(`${base}files/${name}`) === content;
  check("with exactly what's in them", same("README.md", files["README.md"]) && same("readme (2).md", files["readme.md"]) && same("src/app.ts", files["src/app.ts"]) && same("src/empty.txt", "") && same("_aux.txt", files["aux.txt"]) && same("a_b/one.txt", "1\n") && same("a_b (2)/two.txt", "2\n") && all.files.get(`${base}files/img/logo.png`)?.equals(picture));

  const about = all.json(`${base}room.json`);
  check("room.json has its settings and members", about?.code === open.id && about.name === "Main: API/v2" && about.settings.description === "About Main: API/v2" && about.settings.visibility === "private" && about.yourRole === "owner" && about.members.length === 1 && about.members[0].id === owner.id, JSON.stringify(about));
  check("the names its files had, and the one whose contents are gone", about.files.count === 9 && about.files.renamed.which.some(({ from, to }) => from === "a?b/two.txt" && to === "a_b (2)/two.txt") && about.files.leftOut.which.length === 1 && about.files.leftOut.which[0].path === "img/gone.png", JSON.stringify(about.files));
  const talk = all.json(`${base}chat.json`);
  check("the chat is all there, in order, without what was deleted", talk.complete === true && talk.messages.length === 1_203 && talk.messages.every((message, i) => message.text === `Message ${i} "quoted" 🎉`) && talk.messages[1].from.id === owner.id, `${talk.messages.length} ${JSON.stringify(talk.messages.slice(0, 2))}`);
  check("a public room of the organisation comes in full too", all.text(`rooms/${shown.id} Open to all/files/public.txt`) === "for everyone\n");

  const text = (path) => all.text(`${base}${path}`);
  const rest = names.filter((name) => name.startsWith(base) && !name.startsWith(`${base}files/`)).map((name) => name.slice(base.length)).sort();
  check("its pages, drawings, tasks and the rest are in it, without what's in a bin", rest.join() === ["api-requests.json", "chat.json", "comments.json", "designs/Home.svg", "diagrams/Flow.drawio", "notes.md", "pages/Plan INSIDE.md", "pages/Plan INSIDE/Inside.md", "postman/Live.postman_environment.json", "postman/requests.postman_collection.json", "prompts.json", "room.json", "tasks.csv", "tours.json", "whiteboards/Ideas_ one.svg"].sort().join(), rest.join("\n"));
  check("a page is Markdown, with what's said beside it", text("pages/Plan INSIDE.md").startsWith("# Plan INSIDE\n\nOn the page: INSIDE\n") && text("pages/Plan INSIDE.md").includes("> On the page\n\n- **Owner**, ") && text("pages/Plan INSIDE.md").includes(": Beside it: INSIDE") && text("notes.md") === "# Notes\n\nShared: INSIDE\n", text("pages/Plan INSIDE.md"));
  check("drawings open anywhere", /^<svg /.test(text("whiteboards/Ideas_ one.svg")) && text("whiteboards/Ideas_ one.svg").includes("Drawn INSIDE") && !text("whiteboards/Ideas_ one.svg").includes("var(") && text("designs/Home.svg").includes("Designed INSIDE") && text("diagrams/Flow.drawio") === '<mxfile INSIDE="1"/>', text("whiteboards/Ideas_ one.svg"));
  check("tasks are a table that a spreadsheet won't run, with people's names", /^\ufeffColumn,Title,/.test(text("tasks.csv")) && text("tasks.csv").includes(",'=Do INSIDE,"), text("tasks.csv"));
  const [comment, tour, saved] = ["comments.json", "tours.json", "api-requests.json"].map((name) => all.json(`${base}${name}`));
  check("comments and tours say which file and line", comment?.[0].file === "src/app.ts" && comment[0].line === 1 && comment[0].messages[0].text === "Why INSIDE?" && tour?.[0].stops[0].file === "src/app.ts", JSON.stringify([comment, tour]));
  check("saved requests come with their environments, and a secret by its name only", saved?.requests[0].name === "Get INSIDE" && saved.requests[0].url === "https://api.example.test" && JSON.stringify(saved.environments) === JSON.stringify([{ name: "Live", variables: [{ key: "token", secret: true, enabled: true }] }]) && all.json(`${base}prompts.json`)?.[0].name === "Ask INSIDE", JSON.stringify(saved));
  const [collection, live] = ["requests.postman_collection.json", "Live.postman_environment.json"].map((name) => all.json(`${base}postman/${name}`));
  check("and as files that Postman imports, with the room's name", collection?.info.name === "Main: API/v2" && /\/collection\/v2\.1\.0\//.test(collection.info.schema) && collection.item[0].name === "Get INSIDE" && collection.item[0].request.url.raw === "https://api.example.test" && JSON.stringify(live?.values) === JSON.stringify([{ key: "token", value: "", type: "secret", enabled: true }]), JSON.stringify([collection, live]));

  const inside = `${(process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100").replace(/^ws/, "http")}/internal/rooms/${open.id}/take-out`;
  const token = (sub, aud = "collab") => ({ authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud, sub })}` });
  const right = token(`take-out:${open.id}`);
  const refused = await Promise.all([{}, token(`take-out:${closed.id}`), token(filesDocName(open.id)), token(`take-out:${open.id}`, "runner"), { ...right, "x-forwarded-for": "203.0.113.9" }].map(async (headers) => (await fetch(inside, { headers })).status));
  check("collab gives them to the API's own token for that room, and to nothing else", (await fetch(inside, { headers: right })).status === 200 && refused.every((status) => status === 404) && (await fetch(`${ORIGIN}/collab/internal/rooms/${open.id}/take-out`, { headers: right })).status !== 200, refused.join(" "));

  const shut = `rooms/${closed.id} Board only/`;
  check("a private room the owner isn't in is its name and dates, and nothing else", names.filter((name) => name.startsWith(`rooms/${closed.id}`)).join() === `${shut}room.json` && Object.keys(all.json(`${shut}room.json`)).sort().join() === "code,createdAt,inFull,kind,lastActiveAt,name,why", JSON.stringify(all.json(`${shut}room.json`)));
  check("and so is an interview they don't run", names.filter((name) => name.startsWith(`rooms/${theirs.roomId}`)).length === 1);

  const folder = names.find((name) => name.startsWith(`rooms/${mine.roomId}`))?.split("/").slice(0, 2).join("/");
  const interview = all.json(`${folder}/interview.json`);
  check("their own interview has its question, the candidate and their scorecard", interview?.title === "Add two numbers" && interview.candidate.name === "Asha" && interview.yourRole === "interviewer" && interview.scorecards.yours.submittedAt === null && all.text(`${folder}/files/main.py`) === "# start here\n", JSON.stringify(interview));
  check("and says that another scorecard waits for theirs", interview?.scorecards.submitted.length === 0 && /once you've submitted yours/.test(interview.scorecards.note));

  const org = all.json("organisation.json");
  check("organisation.json has the people, the rules and the AI account", org.name === "=Export, Inc." && org.members.map(({ id, role }) => `${id} ${role}`).sort().join() === [`${owner.id} owner`, `${other.id} admin`].sort().join() && org.policies.publicRooms === true && JSON.stringify(org.aiAccount) === JSON.stringify({ provider: "anthropic", model: "claude-sonnet-5-6", completeModel: null }), JSON.stringify(org));
  check("its single sign-on, without the secret", org.singleSignOn?.provider?.issuer === "https://id.example.test" && org.singleSignOn.provider.membersUseItOnly === false && org.singleSignOn.domains[0]?.domain === "export.example.test" && org.singleSignOn.domains[0].provedAt === null, JSON.stringify(org.singleSignOn));
  const { people, groups, adminsAreTheGroup } = org.companyDirectory ?? {};
  check("its company directory, without the token", people?.length === 1 && people[0].member === other.id && people[0].active === true && adminsAreTheGroup === "Admins there" && groups[0].people.join() === "tess@export.example.test" && !JSON.stringify(org.companyDirectory).includes("wxyz"), JSON.stringify(org.companyDirectory));
  check("webhooks by their server only, and what each month used", org.webhooks.length === 1 && org.webhooks[0].address === "https://hooks.example.test/…" && org.webhooks[0].events.join() === "org.export,room.create" && org.usageByMonth.map(({ month, kind, count, seconds }) => `${month} ${kind} ${count} ${seconds}`).join() === "2026-10 run 5 2,2026-11 run 7 4", JSON.stringify([org.webhooks, org.usageByMonth]));
  const log = all.text("audit-log.csv");
  check("the audit log is there, with this export in it", log.startsWith("\ufeffTime,Person,Email,Action") && log.includes(",org.export,organization,") && log.includes(",room.create,room,"), log.slice(0, 400));
  check("and no cell that a spreadsheet would run", log.includes(`,'=1+1,`) && log.includes(`"'=HYPERLINK(""https://example.test"")"`) && !/(^|,)"?[=+@-]/m.test(log), log);
  const readme = all.text("README.txt");
  check("README.txt lists the rooms that are there by name only, and what's missing", readme.includes("5 rooms: 3 in full, 2 by name only.") && readme.includes(`- ${closed.id}  Board only`) && readme.includes(`- ${theirs.roomId}`) && readme.includes("1 file was left out: img/gone.png"), readme);

  const leaked = [...all.files].filter(([path, data]) => path.includes(HIDDEN) || data.includes(HIDDEN)).map(([path, data]) => `${path}: ${data.toString().match(new RegExp(`${HIDDEN}-[\\w-]+`))?.[0]}`);
  const invite = await owner.api("GET", `/rooms/${open.id}/invite-link`);
  check("no secret, and nothing from a room they can't open, is anywhere in it", leaked.length === 0 && ![...all.files.values()].some((data) => data.includes(invite.body.token)) && !Buffer.from(all.bytes).includes(HIDDEN), leaked.join("\n"));
  check("the page is told it's done", all.progress.state === "done" && all.progress.rooms === 5 && all.progress.done === 5 && all.progress.closed === 2 && all.progress.incomplete === 1 && all.progress.bytes === all.bytes.length, `${JSON.stringify(all.progress)} ${all.bytes.length}`);

  const again = await owner.api("GET", `${exportsOf(orgId)}/${all.id}/zip`);
  check("a download works once", again.status === 409, `${again.status}`);
  await db.update(member).set({ role: "owner" }).where(and(eq(member.organizationId, orgId), eq(member.userId, other.id)));
  check("and only for the person who asked for it, owner or not", (await other.api("GET", `${exportsOf(orgId)}/${all.id}`)).status === 404);
  await db.update(member).set({ role: "admin" }).where(and(eq(member.organizationId, orgId), eq(member.userId, other.id)));
  const [event] = await db.select({ actor: auditEvents.actorId, target: auditEvents.targetId, data: auditEvents.data }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, "org.export")));
  check("the audit log says who exported it", event?.actor === owner.id && event.target === orgId && event.data.rooms === 5, JSON.stringify(event));

  const containers = await Promise.all(made.map(async ([, id]) => (await run("docker", ["ps", "-a", "--filter", `label=codechatter.room=${id}`, "--format", "{{.Names}}"])).stdout.trim()));
  check("no sandbox was started, nor anything else for a room", containers.every((name) => name === ""), containers.join(" "));

  // The rules of the organisation keep an owner out of rooms as they do anyone.
  const policy = (requireTwoFactor) => ({ requireTwoFactor, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens: null, sandboxMonthlyHours: null, chatDays: null, auditDays: null, unusedRoomDays: null });
  await db.insert(orgPolicies).values({ orgId, policy: policy(true) }).onConflictDoUpdate({ target: orgPolicies.orgId, set: { policy: policy(true) } });
  const ruled = await exported();
  check("without the two-factor sign-in the policies ask for, every room is by name only, and why is said", (await owner.api("GET", exportsOf(orgId))).body.open === 0 && ruled.progress.closed === 5 && ![...ruled.files.keys()].some((name) => name.includes("/files/") || name.endsWith("chat.json")) && ruled.text("README.txt").includes("needs two-factor sign-in"), [...ruled.files.keys()].join("\n"));
  await db.update(orgPolicies).set({ policy: policy(false) }).where(eq(orgPolicies.orgId, orgId));

  // An API whose runner is away: files can't be read, and everything else can.
  let stop = await apiWith({ RUNNER_URL: "http://127.0.0.1:9" });
  const partly = await exported(AWAY);
  check("with the runner away, the chat, the rest and what's missing still come", partly.progress.state === "done" && partly.progress.incomplete === 3 && partly.json(`${base}chat.json`).messages.length === 1_203 && ![...partly.files.keys()].some((name) => name.includes("/files/")) && partly.json(`${base}room.json`).notes.includes("Its files couldn't be read.") && partly.text("README.txt").includes("ROOMS WITH SOMETHING MISSING"), JSON.stringify(partly.progress));
  check("the pages and drawings among them", partly.text(`${base}pages/Plan INSIDE.md`) === text("pages/Plan INSIDE.md") && partly.files.has(`${base}whiteboards/Ideas_ one.svg`));
  await stop();

  // And one whose collab is away.
  stop = await apiWith({ COLLAB_INTERNAL_URL: "ws://127.0.0.1:9" });
  await quota();
  const without = await exported(AWAY);
  check("with collab away, the files and the chat still come, and what's missing is said", without.progress.state === "done" && without.progress.incomplete === 3 && without.text(`${base}files/src/app.ts`) === files["src/app.ts"] && without.json(`${base}chat.json`).messages.length === 1_203 && !without.files.has(`${base}tasks.csv`) && without.json(`${base}room.json`).notes.includes("Its pages, drawings, tasks and the rest couldn't be read.") && without.text("README.txt").includes("Its pages, drawings, tasks and the rest couldn't be read."), `${JSON.stringify(without.progress)} ${without.text("README.txt")}`);
  await stop();

  // More than the connection's buffers hold, so a browser that goes is noticed.
  const heavy = await room(owner, "Heavy");
  const blob = (await owner.api("POST", `/rooms/${heavy.id}/blobs?name=a.bin`, randomBytes(19 * 1024 * 1024))).body;
  await writeBinary(heavy.id, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}.bin`, blob])));
  const ticket = (await owner.api("POST", exportsOf(orgId))).body.id;
  const leaving = new AbortController();
  const response = await fetch(`${API}${exportsOf(orgId)}/${ticket}/zip`, { headers: { cookie: owner.cookie }, signal: leaving.signal });
  await response.body.getReader().read();
  await sleep(1_800);
  const during = (await owner.api("GET", `${exportsOf(orgId)}/${ticket}`)).body;
  check("while it runs, the page sees how far it's got, and a slow browser is waited for", during.state === "running" && during.bytes > 0 && during.bytes < 6 * blob.size, JSON.stringify(during));
  leaving.abort();
  let after;
  for (let i = 0; i < 20 && after?.state !== "stopped"; i += 1) {
    await sleep(250);
    after = (await owner.api("GET", `${exportsOf(orgId)}/${ticket}`)).body;
  }
  await sleep(1_000);
  const later = (await owner.api("GET", `${exportsOf(orgId)}/${ticket}`)).body;
  check("when the browser goes, the work stops and says so", after.state === "stopped" && later.bytes === after.bytes, JSON.stringify([after, later]));

  await quota();
  const tries = [];
  for (let i = 0; i < 7; i += 1) tries.push((await owner.api("POST", exportsOf(orgId))).status);
  check("five an hour are enough for anyone", tries.filter((status) => status === 201).length === 5 && tries.at(-1) === 429, tries.join(" "));
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  child?.kill();
  for (const [who, id] of made.reverse()) await who.api("DELETE", `/rooms/${id}`).catch(() => {});
  const left = made.length > 0 ? await db.select({ id: rooms.id }).from(rooms).where(inArray(rooms.id, made.map(([, id]) => id))) : [];
  if (left.length > 0) await db.delete(rooms).where(inArray(rooms.id, left.map(({ id }) => id)));
  if (orgId) await db.delete(organization).where(eq(organization.id, orgId));
  await quota();
  check("the test's organisation and rooms are gone", !orgId || (await db.select({ id: rooms.id }).from(rooms).where(eq(rooms.orgId, orgId))).length === 0);
  await close();
  redis.disconnect();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
