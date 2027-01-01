// Files that aren't text over the REST API and with cc: put in a room and given back byte for byte, who may, what's too big, a picture that's changed
// on both sides, the sandbox having it, and a server that keeps none. On a throwaway room.
//   node --env-file=../../.env test/public-api-files.e2e.mjs        (from apps/api, with the dev stack running: it needs the object store)
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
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
const app = async (method, path, body) => {
  const response = await fetch(`${ORIGIN}/api${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};
const versionOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const home = await mkdtemp(join(tmpdir(), "cc-files-"));
const started = [];
function cc(folder, args, env = {}) {
  const child = spawn(process.execPath, [CC, ...args], { cwd: folder, env: { ...process.env, HOME: home, USERPROFILE: home, CODECHATTER_URL: "", CODECHATTER_TOKEN: "", ...env } });
  started.push(child);
  const run = { child, out: "" };
  for (const from of [child.stdout, child.stderr]) from.on("data", (chunk) => (run.out += chunk));
  run.done = new Promise((done) => child.on("close", (code) => done({ code, out: run.out })));
  return run;
}
const until = async (is, ms = 25_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 250))) if (await is()) return true;
  return false;
};
/** A PNG's start, and then anything: no two alike. */
const picture = (size = 3_000) => Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(size)]);

let room;
const tokens = [];
let keepsNone;
try {
  room = (await app("POST", "/rooms", { name: "API files", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id;
  const connect = async (access) => {
    const { body } = await app("POST", "/me/agents", { name: `Files ${access}`, access, rooms: [room], days: 7 });
    tokens.push(body.agent.id);
    return body.token;
  };
  const [runs, looks] = [await connect("run"), await connect("read")];
  const file = (token, method, path, { was, ...options } = {}) => fetch(`${ORIGIN}/api/v1/rooms/${room}/file?${new URLSearchParams({ path, ...(was && { was }) })}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, duplex: "half", ...options });
  const put = async (path, body, was, token = runs) => {
    const response = await file(token, "PUT", path, { body, was });
    return { status: response.status, body: await response.json() };
  };
  const get = async (path, token = looks) => {
    const response = await file(token, "GET", path);
    return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
  };
  const listed = async (path) => (await (await fetch(`${ORIGIN}/api/v1/rooms/${room}/files`, { headers: { authorization: `Bearer ${looks}` } })).json()).files.find((each) => each.path === path);

  // Over HTTP.
  const [one, two] = [picture(), picture(1_500_000)];
  const made = await put("img/logo.png", one, "none");
  check("a picture is put in the room", made.status === 200 && made.body.version === versionOf(one) && made.body.binary === true, JSON.stringify(made));
  check("and is in the list with its size and version", JSON.stringify(await listed("img/logo.png")) === JSON.stringify({ path: "img/logo.png", size: one.length, version: versionOf(one), binary: true }), JSON.stringify(await listed("img/logo.png")));
  const back = await get("img/logo.png");
  check("it comes back byte for byte", back.status === 200 && back.bytes.equals(one) && back.headers.get("x-file-version") === versionOf(one), `${back.status} ${back.bytes.length}`);
  check("as a download nothing in it can run from, and not kept on the way", back.headers.get("content-type") === "image/png" && /^attachment; filename="logo\.png"/.test(back.headers.get("content-disposition")) && /sandbox/.test(back.headers.get("content-security-policy")) && back.headers.get("x-content-type-options") === "nosniff" && back.headers.get("cache-control") === "no-store", JSON.stringify([...back.headers]));
  const page = await put("img/evil.html", Buffer.concat([Buffer.from("<script>alert(1)</script>"), Buffer.from([0xff, 0])]));
  check("a page that isn't text comes back as plain bytes", page.body.binary && (await get("img/evil.html")).headers.get("content-type") === "application/octet-stream");
  const clashes = [await put("img/logo.png", two, "none"), await put("img/logo.png", two, versionOf(two))];
  check("it isn't replaced by someone who hasn't seen it", clashes.every((each) => each.status === 409 && each.body.errors?.[0].path === "img/logo.png") && (await listed("img/logo.png")).version === versionOf(one), JSON.stringify(clashes));
  check("and is by someone who has", (await put("img/logo.png", two, versionOf(one))).status === 200 && (await get("img/logo.png")).bytes.equals(two));
  const hello = Buffer.from("नमस्ते\n");
  const text = await put("notes.txt", Buffer.concat([Buffer.from("\ufeff"), hello]));
  check("text becomes a file people can edit, without a mark at its start", text.body.version === versionOf(hello) && !text.body.binary && !(await listed("notes.txt")).binary && (await get("notes.txt")).bytes.equals(hello), JSON.stringify(text));
  check("a token that only looks can't, nor a stranger", (await put("a.png", one, undefined, looks)).status === 403 && (await put("a.png", one, undefined, null)).status === 401 && (await get("img/logo.png", null)).status === 401 && !(await listed("a.png")));
  const big = [await put("big.bin", new Blob([Buffer.alloc(20 * 1024 * 1024 + 1)]).stream()), await put("long.txt", "x".repeat(400_001))];
  check("over 20 MB, or 400,000 characters of text, is too much", big.every((each) => each.status === 413) && /20 MB/.test(big[0].body.detail) && /400,000/.test(big[1].body.detail), JSON.stringify(big));
  const wrong = [await put("../a.png", one), await put("img", one), await put("notes.txt/a.png", one), await put("a.png", one, "yesterday")];
  check("nonsense is refused, in words", wrong.every((each) => [400, 409].includes(each.status) && each.body.detail), JSON.stringify(wrong));
  const sum = async () => (await (await fetch(`${ORIGIN}/api/v1/rooms/${room}/commands`, { method: "POST", headers: { authorization: `Bearer ${runs}`, "content-type": "application/json" }, body: JSON.stringify({ command: "sha256sum img/logo.png" }) })).json()).output;
  check("the sandbox has it too", await until(async () => (await sum())?.startsWith(versionOf(two)), 60_000), await sum());

  // With cc.
  const login = await cc(home, ["login", ORIGIN], { CODECHATTER_TOKEN: runs }).done;
  const cloned = await cc(home, ["clone", room, "work"]).done;
  const work = join(home, "work");
  check("cc clone brings the pictures", login.code === 0 && cloned.code === 0 && !/left out/.test(cloned.out) && (await readFile(join(work, "img/logo.png"))).equals(two) && (await readFile(join(work, "notes.txt"))).equals(hello), login.out + cloned.out);
  const [three, mine, paper] = [picture(), picture(), Buffer.from("%PDF-1.4 all ordinary letters\n")];
  await writeFile(join(work, "img/logo.png"), three);
  await writeFile(join(work, "icon.ico"), mine);
  await writeFile(join(work, "paper.pdf"), paper);
  await writeFile(join(work, "release.jks"), picture());
  await writeFile(join(work, "film.mp4"), Buffer.alloc(20 * 1024 * 1024 + 1));
  await put("theirs.png", one);
  const status = await cc(work, ["status"]).done;
  check("cc status tells what's new on each side, and leaves keys out", /Changed here[^]*\+ icon\.ico[^]*\+ img\/logo\.png[^]*\+ paper\.pdf[^]*Changed in the room[^]*\+ theirs\.png/.test(status.out) && !status.out.includes("release.jks") && /film\.mp4 \(over 20 MB\)/.test(status.out), status.out);
  const [push, pull] = [await cc(work, ["push"]).done, await cc(work, ["pull"]).done];
  check("cc push sends them", push.code === 0 && (await get("img/logo.png")).bytes.equals(three) && (await get("icon.ico")).bytes.equals(mine) && (await listed("icon.ico")).binary === true, push.out);
  check("a PDF stays one, though it's all letters", (await listed("paper.pdf")).binary === true && (await get("paper.pdf")).bytes.equals(paper));
  check("cc pull gets theirs", pull.code === 0 && (await readFile(join(work, "theirs.png"))).equals(one), pull.out);
  await writeFile(join(work, "windows.cs"), "\ufeffclass A;\r\n");
  await cc(work, ["push"]).done;
  const unmarked = (await get("windows.cs")).bytes.toString() === "class A;\r\n" && (await cc(work, ["status"]).done).out.startsWith("Both the same.");
  await put("windows.cs", "class B;\r\n");
  await cc(work, ["pull"]).done;
  check("a mark some Windows programs start a file with stays here, and isn't sent", unmarked && (await readFile(join(work, "windows.cs"), "utf8")) === "\ufeffclass B;\r\n", await readFile(join(work, "windows.cs"), "utf8"));
  const same = await cc(work, ["status"]).done;
  check("and then both are the same", same.out.startsWith("Both the same."), same.out);
  const [ours, their] = [picture(), picture()];
  await writeFile(join(work, "theirs.png"), ours);
  await put("theirs.png", their);
  const conflict = await cc(work, ["push"]).done;
  check("one changed on both sides is left alone", conflict.code === 1 && conflict.out.includes("! theirs.png") && (await readFile(join(work, "theirs.png"))).equals(ours) && (await get("theirs.png")).bytes.equals(their), conflict.out);
  const taken = await cc(work, ["pull", "--theirs"]).done;
  check("until you say whose", taken.code === 0 && (await readFile(join(work, "theirs.png"))).equals(their), taken.out);

  // Kept the same while it's watched: the second change is made the moment after the first, at the same length and with the first one's time.
  const watch = cc(work, ["watch"]);
  await until(() => watch.out.includes("Keeping"));
  const [first, second, room2] = [picture(), picture(), picture()];
  await writeFile(join(work, "icon.ico"), first);
  const sentFirst = await until(async () => (await get("icon.ico")).bytes.equals(first));
  const { atime, mtime } = await stat(join(work, "icon.ico"));
  await writeFile(join(work, "icon.ico"), second);
  await utimes(join(work, "icon.ico"), atime, mtime);
  check("cc watch sends each change", sentFirst && (await until(async () => (await get("icon.ico")).bytes.equals(second))), watch.out);
  await put("img/logo.png", room2);
  check("and brings the room's", await until(async () => (await readFile(join(work, "img/logo.png"))).equals(room2)), watch.out);
  watch.child.kill();
  await watch.done;

  // A server with no object store.
  const got = [];
  keepsNone = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk.toString("latin1");
    got.push(`${request.method} ${new URL(request.url, "http://x").pathname.split("/").at(-1)}`);
    const say = (status, json) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
    if (request.method === "GET") say(200, { files: [], more: 0 });
    else if (request.method === "PUT") say(501, { detail: "This server keeps only text files." });
    else say(200, { versions: Object.fromEntries(JSON.parse(body).write.map(({ path, content }) => [path, versionOf(content)])) });
  });
  await new Promise((done) => keepsNone.listen(0, "127.0.0.1", done));
  const plain = join(home, "plain");
  const url = `http://127.0.0.1:${keepsNone.address().port}`;
  await mkdir(plain);
  await writeFile(join(plain, ".cc.json"), JSON.stringify({ server: url, room, files: {} }));
  for (const name of ["a.png", "b.png"]) await writeFile(join(plain, name), picture());
  await writeFile(join(plain, "c.txt"), "text\n");
  const partly = await cc(plain, ["push"], { CODECHATTER_URL: url, CODECHATTER_TOKEN: "ccagent_x" }).done;
  check("where a server keeps only text, the text goes and the rest is named", partly.code === 0 && /Not sent: a\.png, b\.png\. This server keeps only text/.test(partly.out) && /\+ c\.txt/.test(partly.out) && !/\+ a\.png/.test(partly.out) && got.join() === "GET files,POST change,PUT file", `${partly.out}\n${got}`);
} catch (error) {
  check("the test ran to its end", false, `${error.stack}\n${error.cause?.stack ?? ""}`);
} finally {
  for (const child of started) child.kill();
  keepsNone?.close();
  for (const id of tokens) await app("DELETE", `/me/agents/${id}`);
  if (room) check("the room is removed", (await app("DELETE", `/rooms/${room}`)).status < 300);
  await rm(home, { recursive: true, force: true }).catch(() => {});
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
