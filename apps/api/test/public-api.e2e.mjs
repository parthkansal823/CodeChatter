// The REST API at /api/v1, and the cc tool on it, as a person's script meets them: what each token may do, several files changed together or not
// at all, pipelines run from outside, a room and a folder kept the same, conflicts left alone, and nothing written outside the folder. On throwaway rooms.
//   node --env-file=../../.env test/public-api.e2e.mjs        (from apps/api, with the dev stack running)
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const CC = fileURLToPath(new URL("../../web/public/cc.mjs", import.meta.url));
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 600)}`}`);
};
const signed = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
const cookie = signed.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
async function app(method, path, body) {
  const response = await fetch(`${ORIGIN}/api${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function v1(token, method, path, body) {
  const response = await fetch(`${ORIGIN}/api/v1${path}`, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  const json = /[/+]json/.test(response.headers.get("content-type") ?? "");
  return { status: response.status, headers: response.headers, body: json && text ? JSON.parse(text) : text };
}
const versionOf = (text) => createHash("sha256").update(text).digest("hex");

const home = await mkdtemp(join(tmpdir(), "cc-e2e-"));
const started = [];
/** cc, with a home folder of its own, so this computer's own tokens are never touched. */
function cc(folder, args, env = {}) {
  const child = spawn(process.execPath, [CC, ...args], { cwd: folder, env: { ...process.env, HOME: home, USERPROFILE: home, CODECHATTER_URL: "", CODECHATTER_TOKEN: "", ...env } });
  started.push(child);
  const run = { child, out: "" };
  child.stdout.on("data", (chunk) => (run.out += chunk));
  child.stderr.on("data", (chunk) => (run.out += chunk));
  run.done = new Promise((done) => child.on("close", (code) => done({ code, out: run.out })));
  return run;
}
const until = async (is, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 250))) if (await is()) return true;
  return false;
};

const tag = randomBytes(3).toString("hex");
const rooms = [];
const tokens = [];
try {
  const makeRoom = async (name) => {
    const made = await app("POST", "/rooms", { name, description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" });
    rooms.push(made.body.id);
    return made.body.id;
  };
  const connect = async (input) => {
    const { body } = await app("POST", "/me/agents", { days: 7, ...input });
    tokens.push(body.agent.id);
    return body.token;
  };
  const [room, elsewhere] = [await makeRoom(`API ${tag}`), await makeRoom(`API elsewhere ${tag}`)];
  const [runs, looks] = [await connect({ name: "CI", access: "run", rooms: [room] }), await connect({ name: "Looker", access: "read", rooms: [room] })];

  // Who gets in.
  check("a stranger doesn't", (await v1(null, "GET", "/rooms")).status === 401 && (await v1("ccagent_nope", "GET", `/rooms/${room}/files`)).status === 401);
  const mine = await v1(runs, "GET", "/rooms");
  check("a token has its room, and what it may do there", mine.body.rooms.length === 1 && mine.body.rooms[0].code === room && mine.body.rooms[0].may.join() === "read,edit,chat,run", JSON.stringify(mine.body));
  check("and no other room", (await v1(runs, "GET", `/rooms/${elsewhere}/files`)).status === 403);
  const refused = await Promise.all([v1(looks, "POST", `/rooms/${room}/files/change`, { write: [{ path: "a", content: "" }] }), v1(looks, "POST", `/rooms/${room}/commands`, { command: "id" }), v1(looks, "GET", `/rooms/${room}/pipelines`), v1(looks, "POST", `/rooms/${room}/pipelines/runs`, { pipeline: "check" }), v1(looks, "POST", `/rooms/${room}/messages`, { text: "hi" })]);
  check("one that only looks changes nothing", refused.every((answer) => answer.status === 403), refused.map((answer) => answer.status).join());

  // Files.
  const change = (body) => v1(runs, "POST", `/rooms/${room}/files/change`, body);
  const made = await change({ write: [{ path: "src/a.js", content: "console.log('one');\n", was: null }, { path: "नमस्ते.md", content: "हाँ\n" }] });
  check("files are made together", made.status === 200 && made.body.versions["src/a.js"] === versionOf("console.log('one');\n"), JSON.stringify(made.body));
  const files = (await v1(looks, "GET", `/rooms/${room}/files`)).body.files;
  check("the list has each one's version", files.find((file) => file.path === "नमस्ते.md")?.version === versionOf("हाँ\n"), JSON.stringify(files));
  const one = await v1(looks, "GET", `/rooms/${room}/file?path=${encodeURIComponent("नमस्ते.md")}`);
  check("one file is given as it is", one.body === "हाँ\n" && one.headers.get("content-type").startsWith("text/plain") && one.headers.get("x-content-type-options") === "nosniff");
  check("one that isn't there is a 404", (await v1(looks, "GET", `/rooms/${room}/file?path=gone`)).status === 404);
  const clash = await change({ write: [{ path: "new.js", content: "x", was: null }, { path: "src/a.js", content: "mine", was: versionOf("older") }] });
  check("a change to something that's changed since is refused, all of it", clash.status === 409 && clash.body.errors[0].path === "src/a.js" && !(await v1(looks, "GET", `/rooms/${room}/files`)).body.files.some((file) => file.path === "new.js"), JSON.stringify(clash.body));
  const bad = await Promise.all([{ write: [{ path: "../x", content: "" }] }, { write: [{ path: "a", content: "" }, { path: "a", content: "" }] }, {}, { write: [{ path: "a", content: "", was: "x" }] }].map(change));
  check("nonsense is a 400", bad.every((answer) => answer.status === 400), bad.map((answer) => answer.status).join());

  // Commands and the chat.
  const failing = await v1(runs, "POST", `/rooms/${room}/commands`, { command: "node src/a.js; exit 7" });
  check("a command's output and exit code", failing.status === 200 && failing.body.exitCode === 7 && failing.body.output === "one\n" && failing.body.timedOut === false, JSON.stringify(failing.body));
  check("a message is posted, and says who for", (await v1(runs, "POST", `/rooms/${room}/messages`, { text: `Build ${tag} is green` })).status === 204 && (await v1(looks, "GET", `/rooms/${room}/messages?count=5`)).body.messages.at(-1)?.text.match(new RegExp(`^CI, for .+: Build ${tag} is green$`)));
  // Someone named in it is told, as for a person's message: here the person whose token it is.
  const me = (await app("GET", "/me")).body.user;
  await v1(runs, "POST", `/rooms/${room}/messages`, { text: `@${me.name} ${tag} is out` });
  let told;
  for (let i = 0; i < 20 && !told; i++, await new Promise((done) => setTimeout(done, 250))) told = (await app("GET", "/me/notifications")).body.items.find((item) => item.payload.excerpt?.includes(`${tag} is out`));
  check("someone it names is told, and by which agent", told?.type === "mention" && told.room?.id === room && told.actor === null && told.payload.by === `CI, for ${me.name},`, JSON.stringify(told));
  const description = await v1(null, "GET", "/openapi.json");
  check("it describes itself", description.body.openapi === "3.1.0" && Object.keys(description.body.paths).length === 13 && !JSON.stringify(description.body).includes("undefined"));

  // cc: getting a room.
  const env = { CODECHATTER_TOKEN: runs };
  const login = await cc(home, ["login", ORIGIN], env).done;
  check("cc login keeps the token", login.code === 0 && login.out.includes("1 room") && (await readFile(join(home, ".codechatter.json"), "utf8")).includes(runs) && !login.out.includes(runs), login.out);
  check("cc rooms lists it", (await cc(home, ["rooms"]).done).out.includes(`${room}  API ${tag}`));
  const cloned = await cc(home, ["clone", room, "work"]).done;
  const work = join(home, "work");
  check("cc clone copies its files", cloned.code === 0 && (await readFile(join(work, "नमस्ते.md"), "utf8")) === "हाँ\n" && (await readFile(join(work, "src/a.js"), "utf8")) === "console.log('one');\n", cloned.out);
  check("then both are the same", (await cc(work, ["status"]).done).out.trim() === "Both the same.");

  // Pipelines, from outside.
  const pipelines = `/rooms/${room}/pipelines`;
  await change({
    write: [
      { path: "pipelines/check.yaml", content: "name: Check it\nstages:\n  - { name: Build, when: api, run: 'mkdir -p out && echo built > out/app.txt && echo made it', keep: out }\n  - { name: By hand, when: manual, run: echo hand }\n" },
      { path: "pipelines/broken.yaml", content: "stages:\n  - { name: Break, run: 'echo oh no; exit 4' }\n  - { name: Never, run: echo never }\n" },
    ],
  });
  let list;
  await until(async () => (list = (await v1(runs, "GET", pipelines)).body.pipelines)?.length === 2, 30_000);
  check("a room's pipelines are listed", list?.map((each) => `${each.path} ${each.name} ${each.last}`).sort().join() === "pipelines/broken.yaml broken null,pipelines/check.yaml Check it null", JSON.stringify(list));
  const [begun, missing, empty] = await Promise.all([v1(runs, "POST", `${pipelines}/runs`, { pipeline: "check it" }), v1(runs, "POST", `${pipelines}/runs`, { pipeline: "deploy" }), v1(runs, "POST", `${pipelines}/runs`, {})]);
  check("one is started by its name", begun.status === 201 && begun.body.path === "pipelines/check.yaml" && missing.status === 404 && /Check it/.test(missing.body.detail) && empty.status === 400, JSON.stringify([begun.body, missing.body, empty.status]));
  const at = `${pipelines}/runs/${begun.body.id}`;
  let run;
  await until(async () => (run = (await v1(runs, "GET", at)).body).finishedAt, 30_000);
  check("its run says how it went, and that it came from outside", run.state === "succeeded" && run.trigger === "api" && run.stages.map((stage) => stage.state).join() === "succeeded,skipped", JSON.stringify(run));
  const [log, zip] = [await v1(runs, "GET", `${at}/log?step=0-0`), await v1(runs, "GET", `${at}/kept/0-0`)];
  check("with what it printed, and what it kept", log.body.text === "made it\n" && zip.status === 200 && zip.headers.get("content-type") === "application/zip" && zip.body.startsWith("PK") && zip.body.includes("out/app.txt"), JSON.stringify([log.body, zip.status]));
  const others = await Promise.all([v1(looks, "GET", at), v1(looks, "GET", `${at}/kept/0-0`), v1(looks, "POST", `${at}/stop`), v1(null, "GET", at), v1(runs, "GET", `/rooms/${elsewhere}/pipelines/runs/${begun.body.id}`), v1(runs, "GET", `${pipelines}/runs/..%2F..`)]);
  check("and to no one else", others.map((answer) => answer.status).join() === "403,403,403,401,403,400", others.map((answer) => answer.status).join());
  const listing = await cc(work, ["pipelines"]).done;
  check("cc pipelines lists them", listing.code === 0 && /Check it {2}pipelines\/check\.yaml {2}passed/.test(listing.out) && /broken .* hasn't run yet/.test(listing.out), listing.out);
  const good = await cc(work, ["pipeline", "check", "--save", "kept"]).done;
  check("cc pipeline shows what it prints, and saves what it kept", good.code === 0 && /== Build\nmade it\n-- passed/.test(good.out) && /Check it passed\./.test(good.out) && (await readFile(join(work, "kept/Build.zip"))).subarray(0, 2).toString() === "PK", good.out);
  const poor = await cc(work, ["pipeline", "broken"]).done;
  check("and fails where the pipeline does", poor.code === 1 && poor.out.includes("oh no\n") && /failed/.test(poor.out) && !poor.out.includes("never"), poor.out);
  const which = await cc(work, ["pipeline", "deploy"]).done;
  check("a name that isn't there says which are", which.code === 1 && /There's no pipeline called deploy.*Check it/.test(which.out), which.out);
  await rm(join(work, "kept"), { recursive: true });
  await cc(work, ["pull"]).done;

  // Changes each way.
  await writeFile(join(work, "src/b.js"), "console.log('two');\n");
  await mkdir(join(work, "node_modules/x"), { recursive: true });
  await writeFile(join(work, "node_modules/x/index.js"), "no");
  await writeFile(join(work, ".env"), "SECRET=1");
  await change({ write: [{ path: "theirs.txt", content: "from the room\n" }] });
  const status = await cc(work, ["status"]).done;
  check("cc status tells them apart, and leaves packages and secrets out", /Changed here[^]*\+ src\/b\.js[^]*Changed in the room[^]*\+ theirs\.txt/.test(status.out) && !/node_modules|\.env/.test(status.out), status.out);
  const [push, pull] = [await cc(work, ["push"]).done, await cc(join(work, "src"), ["pull"]).done];
  check("cc push sends mine", push.code === 0 && (await v1(looks, "GET", `/rooms/${room}/file?path=src/b.js`)).body === "console.log('two');\n", push.out);
  check("cc pull gets theirs, from any folder inside", pull.code === 0 && (await readFile(join(work, "theirs.txt"), "utf8")) === "from the room\n", pull.out);

  // Both at once.
  await writeFile(join(work, "theirs.txt"), "mine\n");
  await change({ write: [{ path: "theirs.txt", content: "newer\n" }] });
  const conflicts = [await cc(work, ["push"]).done, await cc(work, ["pull"]).done];
  check("where both changed, neither is overwritten", conflicts.every(({ code, out }) => code === 1 && out.includes("! theirs.txt")) && (await readFile(join(work, "theirs.txt"), "utf8")) === "mine\n" && (await v1(looks, "GET", `/rooms/${room}/file?path=theirs.txt`)).body === "newer\n", conflicts.map(({ out }) => out).join());
  const theirs = await cc(work, ["pull", "--theirs"]).done;
  check("until you say whose", theirs.code === 0 && (await readFile(join(work, "theirs.txt"), "utf8")) === "newer\n", theirs.out);

  // Deleting.
  await rm(join(work, "src/b.js"));
  const kept = await cc(work, ["push"]).done;
  const stays = (await v1(looks, "GET", `/rooms/${room}/file?path=src/b.js`)).status === 200;
  await cc(work, ["push", "--delete"]).done;
  check("deleting there takes --delete", kept.out.includes("push --delete") && stays && (await v1(looks, "GET", `/rooms/${room}/file?path=src/b.js`)).status === 404, kept.out);

  // Run and say.
  const ran = await cc(work, ["run", "echo", "hello;", "exit", "3"]).done;
  check("cc run prints, and ends as the command did", ran.code === 3 && ran.out === "hello\n", JSON.stringify(ran));
  // As it prints, and stopped from here.
  const slow = cc(work, ["run", "echo first; sleep 4; echo second >&2"]);
  const first = await until(() => slow.out === "first\n");
  check("it prints as the command does", first && slow.child.exitCode === null && (await slow.done).out === "first\nsecond\n", JSON.stringify(slow.out));
  const letters = await cc(work, ["run", "printf '\\303'; sleep 1; printf '\\251\\342\\200\\250x'"]).done;
  check("a letter that comes in two pieces is one", letters.out === "é\u2028x\n", JSON.stringify(letters.out));
  const mark = `cc${tag}`;
  const left = cc(work, ["run", `trap 'echo ${mark} > /tmp/${mark}; exit' TERM; echo up; while :; do sleep 0.2; done`]);
  await until(() => left.out === "up\n");
  left.child.kill();
  check("stopping cc stops the command", await until(async () => (await v1(runs, "POST", `/rooms/${room}/commands`, { command: `cat /tmp/${mark}` })).body.output === `${mark}\n`));
  check("and leaves nothing behind", (await v1(runs, "POST", `/rooms/${room}/commands`, { command: "sleep 1; ls /tmp | grep -c cc-agent-" })).body.output === "0\n");
  const flood = await cc(work, ["run", "head -c 6000000 /dev/zero | tr '\\0' x; exit 5"]).done;
  check("a flood is cut, and it still ends as it did", flood.code === 5 && flood.out.replace(/[^x]/g, "").length === 5_000_000 && flood.out.includes("more than this shows"), `${flood.code}, ${flood.out.length}`);
  const lines = await v1(runs, "POST", `/rooms/${room}/commands`, { command: "echo a; exit 2", live: true });
  check("the same for a script of your own", lines.headers.get("content-type").includes("x-ndjson") && lines.body === '{"type":"output","text":"a\\n"}\n{"type":"end","exitCode":2,"timedOut":false,"cut":false}\n', JSON.stringify([lines.status, [...lines.headers], lines.body]));
  const busy = ["a", "b", "c"].map(() => cc(work, ["run", "echo up; sleep 60"]));
  await until(() => busy.every(({ out }) => out === "up\n"), 30_000);
  const fourth = await v1(runs, "POST", `/rooms/${room}/commands`, { command: "true", live: true });
  check("three at once, as before", fourth.status === 429 && fourth.headers.get("retry-after") === "5", JSON.stringify([fourth.status, fourth.body, busy.map(({ out }) => out)]));
  for (const { child } of busy) child.kill();
  check("and each that's stopped makes room", await until(async () => (await v1(runs, "POST", `/rooms/${room}/commands`, { command: "true" })).status === 200));
  check("in CI: no login, no folder", (await cc(tmpdir(), ["run", "--room", room.toLowerCase(), "node", "src/a.js"], { CODECHATTER_URL: `${ORIGIN}/`, CODECHATTER_TOKEN: runs, HOME: tmpdir(), USERPROFILE: tmpdir() }).done).out === "one\n");
  check("cc say posts", (await cc(work, ["say", "Shipped", tag]).done).code === 0 && (await v1(looks, "GET", `/rooms/${room}/messages?count=1`)).body.messages[0].text.endsWith(`Shipped ${tag}`));

  // Keeping both the same.
  const watch = cc(work, ["watch"]);
  await until(() => watch.out.includes("Ctrl+C"));
  await writeFile(join(work, "live.txt"), "typed here\n");
  await change({ write: [{ path: "live2.txt", content: "typed there\n" }], remove: [{ path: "theirs.txt" }] });
  check("cc watch sends what's typed here", await until(async () => (await v1(looks, "GET", `/rooms/${room}/file?path=live.txt`)).body === "typed here\n"), watch.out);
  check("and brings what's typed and deleted there", await until(async () => existsSync(join(work, "live2.txt")) && !existsSync(join(work, "theirs.txt"))), watch.out);
  watch.child.kill();
  await watch.done;

  // Someone who means harm.
  await change({ write: [{ path: ".git/hooks/post-checkout", content: "echo pwned" }, { path: "aux.txt", content: "x" }] });
  await cc(work, ["pull"]).done;
  const shady = await cc(work, ["status"]).done;
  check("a room can't put anything in git's own folder", !existsSync(join(work, ".git")) && /Not synced:.*\.git\/hooks\/post-checkout/.test(shady.out), shady.out);
  let asked = 0;
  const trap = createServer((_, response) => { asked += 1; response.end("{}"); }).listen(0, "127.0.0.1");
  await new Promise((done) => trap.once("listening", done));
  await mkdir(join(home, "trap"));
  await writeFile(join(home, "trap/.cc.json"), JSON.stringify({ server: `http://127.0.0.1:${trap.address().port}`, room, files: {} }));
  const trapped = await cc(join(home, "trap"), ["push"], { CODECHATTER_URL: ORIGIN, CODECHATTER_TOKEN: runs }).done;
  trap.close();
  check("a folder can't send the token to a server of its choosing", trapped.code === 1 && asked === 0, trapped.out);
  if (process.platform !== "win32") check("only you can read the kept token", ((await stat(join(home, ".codechatter.json"))).mode & 0o77) === 0);

  // Taken away.
  await app("DELETE", `/me/agents/${tokens[0]}`);
  const after = await cc(work, ["status"]).done;
  check("a removed token stops at once", after.code === 1 && after.out.includes("token that's still good"), after.out);
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  for (const child of started) if (child.exitCode === null) child.kill();
  for (const id of tokens) await app("DELETE", `/me/agents/${id}`);
  for (const id of rooms) await app("DELETE", `/rooms/${id}`);
  await rm(home, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
