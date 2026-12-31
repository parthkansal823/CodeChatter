// Someone's own agent (n8n's Nod, or any MCP client) in their rooms, as a client sees it: tokens made and shown once, what each access allows,
// files read and changed in the live document, a command in the sandbox, the chat, and everything it's refused. On throwaway rooms, in a
// throwaway organisation, with a throwaway person for bans and expiry.
//   node --env-file=../../.env test/agents.e2e.mjs        (from apps/api, with the dev stack running)
import { createHash, randomBytes } from "node:crypto";

import { createDb, schema } from "@codechatter/db";
import { eq } from "drizzle-orm";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 600)}`}`);
};
async function signIn(email) {
  const response = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}
async function api(cookie, method, path, body) {
  const response = await fetch(`${ORIGIN}/api${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function post(token, body, headers = {}) {
  const response = await fetch(`${ORIGIN}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}
const rpc = async (token, method, params) => (await post(token, { jsonrpc: "2.0", id: 1, method, params })).body;
/** What a tool said, or how it was refused. */
async function tool(token, name, args = {}) {
  const answer = await rpc(token, "tools/call", { name, arguments: args });
  return answer.error ? { ok: false, text: `${answer.error.code} ${answer.error.message}` } : { ok: !answer.result.isError, text: answer.result.content[0].text };
}

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const tag = randomBytes(4).toString("hex");
const stranger = `agents-e2e-${tag}`;
const agents = [];
const rooms = [];
let owner;
let orgId;
try {
  owner = await signIn("test1@codechatter.local");
  const other = await signIn("test2@codechatter.local");
  const otherId = (await api(other, "GET", "/me")).body.user.id;
  const org = await api(owner, "POST", "/auth/organization/create", { name: "Agents test", slug: stranger });
  orgId = org.body.id;
  await api(owner, "POST", "/auth/organization/set-active", { organizationId: orgId });
  const makeRoom = async (name) => {
    const made = await api(owner, "POST", "/rooms", { name, description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" });
    if (made.status >= 300) throw new Error(`room: ${made.status} ${JSON.stringify(made.body)}`);
    rooms.push(made.body.id);
    return made.body.id;
  };
  const room = await makeRoom(`Agents ${tag}`);
  const elsewhere = await makeRoom(`Agents elsewhere ${tag}`);
  const connect = async (cookie, input) => {
    const made = await api(cookie, "POST", "/me/agents", input);
    if (made.body?.agent) agents.push([cookie, made.body.agent.id]);
    return made;
  };

  // Tokens.
  const made = await connect(owner, { name: "Nod", access: "run", rooms: [room], days: 7 });
  const nod = made.body.token;
  check("a token is made, for one room and a week", made.status === 201 && /^ccagent_[\w-]{43}$/.test(nod) && made.body.agent.rooms[0] === room && new Date(made.body.agent.expiresAt) - Date.now() < 7.01 * 86400_000, JSON.stringify(made));
  const [stored] = await db.select().from(schema.agentTokens).where(eq(schema.agentTokens.id, made.body.agent.id));
  check("only its hash is kept", !JSON.stringify(stored).includes(nod.slice(8)) && stored.hash === createHash("sha256").update(nod).digest("hex"));
  const listed = await api(owner, "GET", "/me/agents");
  check("the list doesn't tell it again", listed.body.some((agent) => agent.name === "Nod") && !JSON.stringify(listed.body).includes("ccagent_") && !JSON.stringify(listed.body).includes(stored.hash));
  const looks = (await connect(owner, { name: "Reader" })).body.token;
  const edits = (await connect(owner, { name: "Editor", access: "edit" })).body.token;
  check("a room they aren't in can't be chosen", (await connect(other, { name: "Sneaky", rooms: [room] })).status === 400);
  check("someone else can't remove it", (await api(other, "DELETE", `/me/agents/${made.body.agent.id}`)).status === 404);

  // The protocol.
  const hello = await rpc(nod, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  check("it says hello as an MCP server", hello.result?.protocolVersion === "2025-06-18" && hello.result.serverInfo.name === "codechatter" && hello.result.instructions.includes("list_rooms"), JSON.stringify(hello));
  check("a notification gets 202 and no words", await post(nod, { jsonrpc: "2.0", method: "notifications/initialized" }).then(({ status, body }) => status === 202 && body === null));
  const none = await post(null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  check("without a token: 401, and how to sign in", none.status === 401 && none.headers.get("www-authenticate")?.startsWith("Bearer"));
  check("nor with a made-up one", (await post(`ccagent_${"a".repeat(43)}`, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status === 401);
  check("a session's cookie is no token", (await post(null, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { cookie: owner })).status === 401);
  check("another website is refused", (await post(nod, { jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "https://evil.example" })).status === 403);
  check("an unknown protocol version is refused", (await post(nod, { jsonrpc: "2.0", id: 1, method: "ping" }, { "mcp-protocol-version": "1999-01-01" })).status === 400);
  for (const method of ["GET", "DELETE"]) check(`${method} is answered 405`, (await fetch(`${ORIGIN}/api/mcp`, { method, headers: { authorization: `Bearer ${nod}` } })).status === 405);

  // What each may use.
  const names = async (token) => (await rpc(token, "tools/list")).result.tools.map((entry) => entry.name);
  const [forLooks, forEdits, forNod] = await Promise.all([names(looks), names(edits), names(nod)]);
  check("one that only reads isn't shown the rest", forLooks.length === 5 && !forLooks.includes("write_file"), forLooks.join());
  check("one that edits can't run", forEdits.includes("edit_file") && !forEdits.includes("run_command"), forEdits.join());
  check("one that runs has them all", forNod.length === 10, forNod.join());
  check("and none is allowed by asking anyway", !(await tool(looks, "write_file", { room, path: "x", content: "x" })).ok && !(await tool(edits, "run_command", { room, command: "id" })).ok);
  const seen = await tool(nod, "list_rooms");
  check("it sees only its room, and what it may do", seen.text.includes(room) && !seen.text.includes(elsewhere) && /edit files, chat, run commands/.test(seen.text), seen.text);
  check("one for every room sees both", await tool(looks, "list_rooms").then(({ text }) => text.includes(room) && text.includes(elsewhere) && !text.includes("edit files")));
  check("another room is refused", /isn't for that room/.test((await tool(nod, "list_files", { room: elsewhere })).text));

  // Files.
  const wrote = await tool(nod, "write_file", { room, path: "src/hello.py", content: "print('hello')\nprint('two')\n" });
  check("it makes a file", wrote.ok && wrote.text === "Made src/hello.py, 2 lines.", wrote.text);
  check("another agent reads it from the live document", (await tool(looks, "read_file", { room, path: "src/hello.py" })).text === "print('hello')\nprint('two')\n");
  check("it's in the list", (await tool(looks, "list_files", { room })).text.split("\n").includes("src/hello.py"));
  check("an edit changes just that", (await tool(edits, "edit_file", { room, path: "src/hello.py", old_text: "'hello'", new_text: "6 * 7" })).ok && (await tool(looks, "read_file", { room, path: "src/hello.py", line: 1, lines: 1 })).text.endsWith("\nprint(6 * 7)"));
  check("search finds it", (await tool(looks, "search_files", { room, query: "6 * 7" })).text === "src/hello.py:1: print(6 * 7)");
  const way = await tool(nod, "read_file", { room, path: "../../etc/passwd" });
  check("there's no way out of the room", !way.ok && /isn't a path/.test(way.text), way.text);
  check("a wrong input is explained", /path/.test((await tool(nod, "read_file", { room })).text));
  const history = await api(owner, "GET", `/rooms/${room}/checkpoints`);
  const states = await Promise.all((history.body.checkpoints ?? []).map(async ({ id }) => Buffer.from(await (await fetch(`${ORIGIN}/api/rooms/${room}/checkpoints/${id}/state`, { headers: { origin: ORIGIN, cookie: owner } })).arrayBuffer())));
  check("History has the files from before the agent", states.length > 0 && states.some((state) => state.length > 0 && !state.includes("hello.py")), JSON.stringify(history.body));

  // A command.
  const ran = await tool(nod, "run_command", { room, command: "python3 src/hello.py && mkdir -p out && echo made > out/x.txt && id -un" });
  check("a command runs on the files as they are now", ran.ok && ran.text.startsWith("42\ntwo\n") && !ran.text.includes("root"), ran.text);
  const bad = await tool(nod, "run_command", { room, command: "echo oops >&2; exit 3", folder: "src" });
  check("one that fails says how", !bad.ok && bad.text === "Exit code 3.\noops", bad.text);
  const together = await Promise.all(Array.from({ length: 5 }, () => tool(nod, "run_command", { room, command: "sleep 2; echo ran" })));
  check("three run at once in a room, and more are told to wait", together.filter(({ ok, text }) => ok && text === "ran").length === 3 && together.filter(({ ok, text }) => !ok && /already running/.test(text)).length === 2, JSON.stringify(together));
  let made2 = false;
  for (let tries = 0; tries < 20 && !made2; tries += 1) {
    made2 = (await tool(looks, "read_file", { room, path: "out/x.txt" })).text === "made\n";
    if (!made2) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  check("the files it makes come into the room", made2);
  check("a deleted file is gone", (await tool(nod, "delete_file", { room, path: "out" })).ok && !(await tool(looks, "list_files", { room })).text.includes("out/x.txt"));

  // The chat, and the audit log.
  await tool(nod, "send_chat", { room, text: `The build is green ${tag}` });
  const chat = await tool(looks, "read_chat", { room });
  check("it posts in the chat as itself, for its person", new RegExp(`Nod, for .+: The build is green ${tag}`).test(chat.text), chat.text);
  const audit = await db.select().from(schema.auditEvents).where(eq(schema.auditEvents.targetId, room));
  const changes = audit.filter((event) => event.action === "agent.change");
  check("the audit log has its changes, and not the commands' words", changes.some((event) => event.data.path === "src/hello.py" && event.data.agent === "Nod") && changes.some((event) => event.data.tool === "run_command") && !JSON.stringify(changes).includes("python3"), JSON.stringify(changes));
  check("the token shows it's been used", Boolean((await api(owner, "GET", "/me/agents")).body.find((agent) => agent.name === "Nod").lastUsedAt));

  // Never more than its person may.
  const link = await api(owner, "GET", `/rooms/${room}/invite-link`);
  await api(other, "POST", "/rooms/join", { code: room, inviteToken: link.body.token });
  const theirs = (await connect(other, { name: "Theirs", access: "run" })).body.token;
  check("an editor's agent edits", (await tool(theirs, "write_file", { room, path: "theirs.txt", content: "x" })).ok);
  await api(owner, "PATCH", `/rooms/${room}/people/${otherId}`, { role: "viewer" });
  const viewer = [await tool(theirs, "write_file", { room, path: "theirs.txt", content: "y" }), await tool(theirs, "run_command", { room, command: "id" }), await tool(theirs, "read_file", { room, path: "theirs.txt" })];
  check("made a viewer, it only reads, from the next call", !viewer[0].ok && !viewer[1].ok && viewer[2].text === "x", JSON.stringify(viewer));
  await api(owner, "DELETE", `/rooms/${room}/people/${otherId}`);
  check("removed from the room, it's out", !(await tool(theirs, "read_file", { room, path: "theirs.txt" })).ok);
  await api(owner, "PATCH", `/rooms/${elsewhere}`, { visibility: "public" });
  check("a public room its person isn't in isn't open to it", !(await tool(theirs, "list_files", { room: elsewhere })).ok);

  // What's kept from agents.
  const open = { requireTwoFactor: false, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens: null, sandboxMonthlyHours: null, chatDays: null, auditDays: null, unusedRoomDays: null };
  await api(owner, "PUT", `/orgs/${orgId}/policy`, { ...open, ai: false });
  const off = await tool(nod, "list_files", { room });
  check("an organisation with the AI off keeps agents out", !off.ok && /AI turned off/.test(off.text) && !(await tool(nod, "list_rooms")).text.includes(room), off.text);
  await api(owner, "PUT", `/orgs/${orgId}/policy`, open);
  await db.update(schema.rooms).set({ kind: "interview", visibility: "private" }).where(eq(schema.rooms.id, elsewhere));
  const interview = await tool(looks, "list_files", { room: elsewhere });
  check("interview rooms keep them out", !interview.ok && /interview/.test(interview.text) && !(await tool(looks, "list_rooms")).text.includes(elsewhere), interview.text);

  // Expiry, a ban, and too many calls: a person made for it.
  const [person] = await db.insert(schema.user).values({ id: stranger, name: "Agents test", email: `${stranger}@codechatter.local`, emailVerified: true }).returning();
  const token = `ccagent_${randomBytes(32).toString("base64url")}`;
  const [row] = await db.insert(schema.agentTokens).values({ userId: person.id, name: "Theirs", hash: createHash("sha256").update(token).digest("hex"), access: "read", expiresAt: new Date(Date.now() + 60_000) }).returning();
  const ping = () => post(token, { jsonrpc: "2.0", id: 1, method: "ping" });
  const status = async () => (await ping()).status;
  check("their token works", (await status()) === 200);
  await db.update(schema.user).set({ banned: true }).where(eq(schema.user.id, person.id));
  check("not while they're banned", (await status()) === 401);
  await db.update(schema.user).set({ banned: false }).where(eq(schema.user.id, person.id));
  const many = await Promise.all(Array.from({ length: 140 }, ping));
  const slowed = many.filter((answer) => answer.status === 429);
  check("too many calls are told to wait", slowed.length >= 10 && Number(slowed[0].headers.get("retry-after")) > 0, `${slowed.length} of 140`);
  await db.update(schema.agentTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.agentTokens.id, row.id));
  check("nor past its time", (await status()) === 401);
  check("the export says which agents there are, without their tokens", await api(owner, "GET", "/me/export").then(({ status: code, body }) => code === 429 || (body.agents.some((agent) => agent.name === "Nod") && !JSON.stringify(body.agents).includes(stored.hash))));

  await api(owner, "DELETE", `/me/agents/${made.body.agent.id}`);
  check("removed, it's out at once", (await post(nod, { jsonrpc: "2.0", id: 1, method: "ping" })).status === 401);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  await db.delete(schema.user).where(eq(schema.user.id, stranger));
  for (const [cookie, id] of agents) await api(cookie, "DELETE", `/me/agents/${id}`);
  for (const id of rooms) check("a test room is deleted", (await api(owner, "DELETE", `/rooms/${id}`)).status < 300);
  if (orgId) await api(owner, "POST", "/auth/organization/delete", { organizationId: orgId });
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
