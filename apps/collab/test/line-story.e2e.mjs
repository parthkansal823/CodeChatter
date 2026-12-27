/** "Why is this code here?" over the files document's connection (extensions/line-story.ts), in a disposable room with real edits and the real database: who wrote which
 *  characters, the AI's changes, the chat, the checkpoint and the commit around them, the same answer after everyone has left, and who may ask (an interview's candidate
 *  may not, during it or after).
 *    node --env-file=../../.env test/line-story.e2e.mjs        (from apps/collab, with the dev stack running) */
import { randomUUID } from "node:crypto";

import { createDb, schema } from "@codechatter/db";
import { createFileAtPath, findByPath, textOf, writtenRanges } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import WebSocket from "ws";
import * as Y from "yjs";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600)}`}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function signIn(email) {
  const headers = { origin: ORIGIN, "content-type": "application/json" };
  const answer = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!answer.ok) throw new Error(`sign-in ${email}: ${answer.status}`);
  const cookie = answer.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  const call = async (method, path, json) => {
    const response = await fetch(`${ORIGIN}/api${path}`, { method, headers: { ...headers, cookie }, ...(json && { body: JSON.stringify(json) }) });
    const text = await response.text();
    return { status: response.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null, text };
  };
  return Object.assign(call, { cookie });
}

const connections = [];
async function connect(call, name) {
  class CookieSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { headers: { cookie: call.cookie, origin: ORIGIN } });
    }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: `${ORIGIN.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: "cookie" });
  const replies = [];
  provider.on("stateless", ({ payload }) => replies.push(JSON.parse(payload)));
  provider.attach();
  const connection = { doc, provider, replies, close: () => (provider.destroy(), socket.destroy()) };
  connections.push(connection);
  await new Promise((resolve, reject) => {
    provider.on("synced", resolve);
    provider.on("authenticationFailed", ({ reason }) => reject(new Error(`${name}: ${reason}`)));
    setTimeout(() => reject(new Error(`${name} didn't open`)), 15_000);
  });
  return connection;
}

const fileOf = (one, path) => textOf(one.doc, findByPath(one.doc, path).id);
/** Asks as the browser does; the answer with each moment's own characters in it. */
async function ask(one, path, over = {}, from = 0, to = Infinity) {
  const request = randomUUID();
  const file = fileOf(one, path);
  const whole = file.toString();
  const ranges = writtenRanges(file, from, Math.min(to, file.length));
  one.provider.sendStateless(JSON.stringify({ type: "line-story", request, path, ranges, words: [path.split("/").at(-1)], ...over }));
  for (let i = 0; i < 200; i++) {
    const reply = one.replies.find((message) => message.request === request);
    if (reply) {
      const starts = [];
      ranges.reduce((at, [, , length], index) => ((starts[index] = at), at + length), from);
      reply.story?.moments.forEach((moment) => (moment.text = moment.wrote.map(([range, at, length]) => whole.slice(starts[range] + at, starts[range] + at + length)).join("|")));
      return reply;
    }
    await sleep(100);
  }
  return { ok: false, error: "no answer" };
}
const told = (reply) => reply.story?.moments.map((moment) => [moment.by?.name ?? moment.kind, moment.text]);

const handle = createDb(process.env.DATABASE_URL, { max: 2 });
const { db } = handle;
const { auditEvents, checkpoints, docUpdates, messages } = schema;
const [one, two] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
let room = null;
let interview = null;
let question = null;
try {
  const ids = await Promise.all([one, two].map(async (call) => (await call("GET", "/auth/get-session")).body.user.id));
  room = (await one("POST", "/rooms", { name: "Line story", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).body.id;
  const docName = `room:${room}:files`;
  const a = await connect(one, docName);
  const first = a.doc.getMap("nodes").size ? null : "empty";
  check("the room has its template's files", first === null);
  const seeded = await ask(a, "main.py");
  check("what came with the room was there from the start", seeded.ok && seeded.story.moments.length === 1 && seeded.story.moments[0].kind === "start" && !seeded.story.moments[0].before, seeded);

  // Anyone who can see the room may ask, someone only looking too.
  const looker = await connect(two, docName);
  check("someone looking at a public room can ask", (await ask(looker, "main.py")).ok);
  looker.close();
  await two("POST", "/rooms/join", { code: room });
  const people = (await one("GET", `/rooms/${room}/members`)).body.members;
  if (people.find((person) => person.id === ids[1])?.role !== "editor") await one("PATCH", `/rooms/${room}/people/${ids[1]}`, { role: "editor" });
  const b = await connect(two, docName);

  createFileAtPath(a.doc, "calc.py", "def add(a, b):\n    return a + b\n");
  await sleep(600);
  const node = fileOf(b, "calc.py");
  node.doc.transact(() => {
    node.delete(28, 1);
    node.insert(28, "-");
  });
  for (let i = 0; i < 100 && !fileOf(a, "calc.py").toString().includes("-"); i++) await sleep(20);
  const now = await ask(a, "calc.py");
  check("it answers at once about an edit made a moment ago", now.ok && now.story.moments.length === 2 && now.story.moments[1].text === "-", told(now));

  // Give the edits a past: the file an hour ago, the change half an hour ago. Then the chat around them.
  const HOUR = 3_600_000;
  const base = Date.now() - 2 * HOUR;
  await sleep(1500);
  const mine = (id) => and(eq(docUpdates.docName, docName), eq(docUpdates.userId, id));
  await db.update(docUpdates).set({ ts: new Date(base) }).where(mine(ids[0]));
  await db.update(docUpdates).set({ ts: new Date(base + HOUR) }).where(mine(ids[1]));
  await db.update(checkpoints).set({ createdAt: new Date(base - 60_000) }).where(eq(checkpoints.roomId, room));
  const id = (at) => `${Math.floor(at).toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-")}-7${randomUUID().slice(15)}`;
  const say = (at, userId, body, over = {}) => ({ id: id(at), roomId: room, userId, body, createdAt: new Date(at), ...over });
  await db.insert(messages).values([
    say(base - 24 * HOUR, ids[0], "calc.py should take one from the other"),
    say(base - 24 * HOUR + 1000, ids[0], "miscalc.pyx is something else"),
    say(base + HOUR - 120_000, ids[0], "customers get the wrong total"),
    say(base + HOUR - 100_000, ids[1], "a secret I took back", { deletedAt: new Date() }),
    say(base + HOUR - 90_000, null, "someone joined", { kind: "system" }),
    say(base + HOUR + 5 * 60_000, ids[1], `calc.py is fixed ${"x".repeat(400)}`),
    say(base + HOUR + 6 * 60_000, ids[0], "off to lunch"),
  ]);
  connections.forEach((connection) => connection.close());
  // Everyone gone, collab lets the document go and reads the history from the database again.
  await sleep(4000);
  const c = await connect(two, docName);
  const later = await ask(c, "calc.py");
  const [wrote, changed] = later.story?.moments ?? [];
  check("after everyone has left, it still knows who wrote what", JSON.stringify(told(later)) === JSON.stringify([["test1", "def add(a, b):\n    return a | b\n"], ["test2", "-"]]), told(later));
  check("and when", wrote?.from === base && changed?.from === base + HOUR && changed?.to === base + HOUR, [wrote?.from - base, changed?.from - base]);
  check("the lines alone can be asked about", JSON.stringify(told(await ask(c, "calc.py", {}, 0, 14))) === JSON.stringify([["test1", "def add(a, b):"]]));
  const said = (moment) => JSON.stringify(moment?.chat.map((one) => [one.by, one.text.slice(0, 20), one.about]));
  check(
    "with what was said around then, the messages about the file marked, and none that were deleted",
    said(changed) === JSON.stringify([["test1", "customers get the wr", false], ["test2", "calc.py is fixed xxx", true]]),
    changed?.chat,
  );
  check("what was said about the file the day before is beside the edit it's closest to", said(wrote) === JSON.stringify([["test1", "calc.py should take ", true]]), wrote?.chat);
  check("a long message is cut", changed?.chat.at(-1).text.length === 281);
  check("the files as they were before it can be opened", Boolean(changed?.before) && changed.before.at < changed.from && (await two("GET", `/rooms/${room}/checkpoints/${changed.before.id}/state`)).status < 500, changed?.before);
  check("no commit is made up", later.story?.commit === null);

  // An AI's change someone accepted, and typing right after it: the browser says which characters were the AI's.
  const note = (connection, clock, length, client = connection.doc.clientID) => connection.provider.sendStateless(JSON.stringify({ type: "ai-edit", client, clock, length }));
  const state = () => Y.getState(c.doc.store, c.doc.clientID);
  const clock = state();
  fileOf(c, "calc.py").insert(0, "# Takes b from a.\n");
  note(c, clock, state() - clock);
  fileOf(c, "calc.py").insert(0, "# typed\n");
  await sleep(300);
  const withAi = (await ask(c, "calc.py")).story?.moments ?? [];
  check("an AI's change they accepted is said to be that, and what they typed isn't", JSON.stringify(withAi.slice(2).map((moment) => [moment.by?.name, moment.withAi, moment.text])) === JSON.stringify([["test2", true, "# Takes b from a.\n"], ["test2", false, "# typed\n"]]) || JSON.stringify(withAi.slice(2).map((moment) => [moment.by?.name, moment.withAi, moment.text])) === JSON.stringify([["test2", false, "# typed\n"], ["test2", true, "# Takes b from a.\n"]]), withAi.slice(2));
  check("nothing else is", withAi.filter((moment) => moment.withAi).length === 1);
  const [theirs] = writtenRanges(fileOf(c, "calc.py"), 26, 27);
  note(c, theirs[1], 5, theirs[0]);
  await sleep(300);
  check("nobody can say someone else's writing was an AI's", (await ask(c, "calc.py")).story?.moments.filter((moment) => moment.withAi).length === 1);

  // The commit after it, as the API records one.
  await db.insert(auditEvents).values({ actorId: ids[0], action: "repo.commit", targetType: "room", targetId: room, data: { branch: "main", commit: "abc1234def", files: 1 }, createdAt: new Date(Date.now() + 1000) });
  const commit = (await ask(c, "calc.py")).story?.commit;
  check("the next commit is told", commit?.by === "test1" && commit.branch === "main" && commit.commit === "abc1234def", commit);

  // Requests that aren't right.
  check("a question with no characters is refused", (await ask(c, "calc.py", { ranges: [] })).error?.includes("isn't a question"));
  check("so is one with too many", (await ask(c, "calc.py", { ranges: Array(2001).fill([1, 0, 1]) })).error?.includes("isn't a question"));
  const nobody = await ask(c, "calc.py", { ranges: [[12345, 0, 5]] });
  check("characters nobody wrote have no story", nobody.ok && nobody.story.moments.length === 0, nobody);
  check("a wildcard in a word looks for itself", (await ask(c, "calc.py", { words: ["%%%", "___"] })).story?.moments.every((moment) => moment.chat.every((said) => !said.about)));
  const many = await Promise.all(Array.from({ length: 12 }, () => ask(c, "calc.py")));
  check("one question at a time from a browser, and each is answered", many.some((reply) => reply.ok) && many.some((reply) => reply.busy) && many.every((reply) => reply.ok || reply.busy), many.map((reply) => reply.error));
  const pages = await connect(two, `room:${room}:pages`);
  pages.provider.sendStateless(JSON.stringify({ type: "line-story", request: "pages", path: "x", ranges: [[1, 0, 1]] }));
  for (let i = 0; i < 50 && !pages.replies.length; i++) await sleep(100);
  check("only the room's files have it", pages.replies[0]?.error?.includes("Only the room's files"), pages.replies);

  // An interview: its interviewer may ask, its candidate may not, during it or after.
  question = (await one("POST", "/interview-questions", { title: "Line story", prompt: "Add.", file: "main.py", starterFiles: [{ path: "main.py", content: "# start\n" }], tests: [{ id: "v1", input: "1\n", expected: "1\n", hidden: false }], rubric: [], durationMinutes: 30, timeLimitMs: 4000 })).body?.id;
  const made = await one("POST", "/interviews", { questionId: question, candidateName: "Ana", durationMinutes: 30 });
  interview = made.body?.id;
  await two("POST", `/interview-invites/${made.body?.candidateToken}/claim`);
  await one("POST", `/interviews/${interview}/start`);
  const files = `room:${made.body?.roomId}:files`;
  const interviewer = await connect(one, files);
  check("an interviewer can ask in the interview's room", (await ask(interviewer, "main.py")).ok);
  const candidate = await connect(two, files);
  check("its candidate can't", (await ask(candidate, "main.py")).error?.includes("only its interviewers"));
  candidate.close();
  await one("POST", `/interviews/${interview}/finish`);
  const looking = await connect(two, files);
  check("nor once it's over", (await ask(looking, "main.py")).error?.includes("only its interviewers"));
} catch (error) {
  check("the flow completes", false, error instanceof Error ? error.stack : String(error));
} finally {
  connections.forEach((connection) => connection.close());
  if (interview) await one("DELETE", `/interviews/${interview}`);
  if (question) await one("DELETE", `/interview-questions/${question}`);
  if (room) {
    const gone = await one("DELETE", `/rooms/${room}`);
    check("the room is removed", gone.status < 300, gone.status);
    await db.delete(auditEvents).where(and(eq(auditEvents.targetId, room), inArray(auditEvents.action, ["repo.commit"])));
    await sleep(1500);
    const [left] = await db.select({ n: sql`count(*)::int` }).from(docUpdates).where(like(docUpdates.docName, `room:${room}:%`));
    check("and nothing of it is left", left.n === 0, left);
  }
  await handle.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
