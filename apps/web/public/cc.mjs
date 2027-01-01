#!/usr/bin/env node
/**
 * cc: a CodeChatter room from your own terminal, or from CI. One file, with nothing to install but Node.js 20 or later.
 * `node cc.mjs help` says what it does; docs/api.md is its guide. It talks to /api/v1 with a token from Settings, Agents.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const HELP = `cc: a CodeChatter room from your terminal

  cc login <address>          save a token for a server (make one in Settings, under Agents)
  cc rooms                    the rooms you can use
  cc clone <room> [folder]    copy a room's files into a new folder

In that folder:
  cc status                   what's changed here, and in the room
  cc pull [--theirs]          bring the room's changes here (--theirs: where both changed, take the room's)
  cc push [--delete]          send your changes to the room (--delete: remove there what you deleted here)
  cc watch                    keep both the same until you stop it, for working in your own editor
  cc run <command>            run a command in the room's sandbox, and end as it ended
                              (Ctrl+C stops it there too)
  cc pipelines                the room's pipelines, and how each last ended
  cc pipeline <name>          run one, show what it prints, and end with 1 if it failed
                              (--save FOLDER: bring what it kept here, as zips)
  cc say <message>            post in the room's chat

Outside a room's folder, add --room CODE to run, pipelines, pipeline and say.
For CI, set CODECHATTER_URL and CODECHATTER_TOKEN instead of logging in.`;

const STATE = ".cc.json";
const CONFIG = join(homedir(), ".codechatter.json");
/** Left alone in a folder that isn't a git repository. In one, git's own rules say. */
const SKIP = new Set([".git", "node_modules", ".venv", "vendor", "dist", "build", "target", ".next", "__pycache__", STATE]);
const SECRET = /^\.env(?!\.(?:example|sample|template)$)(?:\..+)?$|\.(?:jks|keystore|p12|pfx)$|^\.DS_Store$/;
/** Never text, whatever their bytes: a PDF can be all ordinary letters. The server says the same of them (contracts' blobs.ts). */
export const BINARY = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|pdf|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm|zip|gz|tar|jar|wasm|sqlite|db|parquet|xlsx|docx|pptx)$/i;
const MOST_AT_ONCE = 200;
const MOST_BYTES = 700_000;
const LONGEST_FILE = 400_000;
const BIGGEST_BINARY = 20 * 1024 * 1024;
const WATCH_MS = 3_000;
const LOOK_MS = 1_500;
const OVER = { succeeded: "passed", warned: "passed with warnings", failed: "failed", stopped: "was stopped", lost: "was lost", skipped: "skipped" };

class Problem extends Error {}
const say = (text) => console.log(text);
const many = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
const versionOf = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Whether a room's path may be written here. People in a room choose its names, so none may lead out of the folder, or into git's own. */
export function safePath(path) {
  if (typeof path !== "string" || !path || path.length > 500 || /[\\:*?"<>|\u0000-\u001f]/.test(path)) return false;
  return path !== STATE && path.split("/").every((part) => part && part !== "." && part !== ".." && !/[. ]$/.test(part) && !/^(?:\.git|git~\d+)$/i.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}

/** What to do with each file, from its version when they last agreed, here now, and in the room now. Pure, and the heart of it. */
export function plan(before, here, there) {
  const todo = { pull: [], removeHere: [], push: [], removeThere: [], conflict: [], same: [] };
  for (const path of [...new Set([...Object.keys(before), ...Object.keys(here), ...Object.keys(there)])].sort()) {
    const [was, mine, theirs] = [before[path], here[path], there[path]];
    if (mine === theirs) todo.same.push(path);
    else if (mine === was) (theirs ? todo.pull : todo.removeHere).push(path);
    else if (theirs === was) (mine ? todo.push : todo.removeThere).push(path);
    else todo.conflict.push(path);
  }
  return todo;
}

// The server.
const readJson = async (file) => JSON.parse(await readFile(file, "utf8").catch(() => "{}"));

async function connection(server) {
  const own = (process.env.CODECHATTER_URL ?? "").replace(/\/+$/, "");
  const address = (server ?? own).replace(/\/+$/, "");
  const { servers = {}, last } = await readJson(CONFIG);
  const url = address || last;
  // Only for the server it was given with: a folder from somebody else could name one of theirs.
  const token = process.env.CODECHATTER_TOKEN && url === own ? process.env.CODECHATTER_TOKEN : servers[url];
  if (!url || !token) throw new Problem(`There's no token for ${url || "any server"} yet. Run: cc login <address>`);
  return { url, token };
}

/** What a command prints, a line of JSON at a time. Not split at anything else that some count as the end of a line. */
async function eachLine(response, each) {
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for await (const chunk of response.body) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop();
      for (const line of lines) if (line) each(JSON.parse(line));
    }
  } catch {
    throw new Problem("The connection was lost before the command ended.");
  }
}

/** `bytes`: the answer is a file, rather than JSON. `file`: what's sent is. `each`: told of each line, when the answer comes as lines; nothing is returned then. */
async function call({ url, token }, method, path, body, { bytes = false, file, each } = {}) {
  const type = file ? "application/octet-stream" : body && "application/json";
  for (let tries = 0; ; tries += 1) {
    let response;
    try {
      response = await fetch(`${url}/api/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(type && { "content-type": type }) }, body: file ?? (body && JSON.stringify(body)), redirect: "error" });
    } catch (error) {
      throw new Problem(`Can't reach ${url}: ${error.cause?.message ?? error.message}`);
    }
    if ((response.status === 429 || response.status === 503) && tries < 5) {
      const seconds = Math.min(60, Number(response.headers.get("retry-after")) || 3);
      console.error(`Waiting ${many(seconds, "second")} for the server…`);
      await new Promise((done) => setTimeout(done, seconds * 1000));
      continue;
    }
    if (bytes && response.ok) {
      try {
        return Buffer.from(await response.arrayBuffer());
      } catch {
        throw new Problem("The connection was lost before the whole file came.");
      }
    }
    if (each && response.ok && response.headers.get("content-type")?.includes("ndjson")) return eachLine(response, each);
    const text = await response.text();
    const answer = text ? JSON.parse(text) : null;
    if (!response.ok) throw Object.assign(new Problem(answer?.detail ?? `The server said ${response.status}.`), { status: response.status, errors: answer?.errors });
    return answer;
  }
}

// The folder.
async function openFolder() {
  let root = process.cwd();
  for (;;) {
    const state = await readFile(join(root, STATE), "utf8").catch(() => null);
    if (state) return { root, state: JSON.parse(state) };
    if (dirname(root) === root) throw new Problem("This folder isn't a room's. Get one with: cc clone <room>");
    root = dirname(root);
  }
}
const saveState = ({ root, state }) => writeFile(join(root, STATE), `${JSON.stringify(state, null, 2)}\n`);

async function walk(root, folder = "") {
  const found = [];
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    if (SKIP.has(entry.name) || SECRET.test(entry.name)) continue;
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...(await walk(root, path)));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/** The folder's files: by git's rules in a repository, or else all but what SKIP and SECRET say. */
async function listed(root) {
  try {
    const { stdout } = await promisify(execFile)("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    return stdout.split("\0").filter(Boolean);
  } catch {
    return walk(root);
  }
}

/** Null if a link is in the way: it could lead out of the folder. */
async function plainFile(root, path) {
  const parts = path.split("/");
  for (let index = 1; index <= parts.length; index += 1) {
    const found = await lstat(join(root, ...parts.slice(0, index))).catch(() => null);
    if (!found) return undefined;
    if (found.isSymbolicLink()) return null;
    if (index === parts.length) return found.isFile() ? found : undefined;
  }
}

/** A mark some Windows programs put at a text file's start. The room has none, so it's neither sent nor taken away here. */
const MARK = Buffer.from([0xef, 0xbb, 0xbf]);

/** A file's bytes, and its text if it is text. */
async function contentOf(root, path) {
  const bytes = await readFile(join(root, path));
  if (BINARY.test(path) || bytes.includes(0)) return { bytes, text: null };
  try {
    return { bytes, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { bytes, text: null };
  }
}

/** What each file was when it was last read, as watching looks every few seconds: reading all of them each time is a lot with pictures among them. */
const seen = new Map();

/** A file's version, or why it can't be synced. */
async function look(root, path, { size, mtimeMs, ctimeMs }) {
  // Not even read: outside a git repository there can be anything, such as a film.
  if (size > BIGGEST_BINARY) return { why: "over 20 MB" };
  const at = join(root, path);
  const stamp = `${size} ${mtimeMs} ${ctimeMs}`;
  const known = seen.get(at);
  if (known?.stamp === stamp) return known;
  const { bytes, text } = await contentOf(root, path);
  const found = { stamp, version: versionOf(text ?? bytes), binary: text === null, why: text?.length > LONGEST_FILE && "too long" };
  // One written a moment ago can be written again without its time changing.
  if (Date.now() - Math.max(mtimeMs, ctimeMs) > 2_000) seen.set(at, found);
  return found;
}

/** Both sides, and what to do about them. */
async function compare(server, folder) {
  const { root, state } = folder;
  const { files, more } = await call(server, "GET", `/rooms/${state.room}/files`);
  if (more) throw new Problem(`The room has ${many(more, "file")} more than this can sync.`);
  const skipped = [];
  const there = {};
  for (const file of files) {
    if (!safePath(file.path)) skipped.push([file.path, "its name can't be used here"]);
    else there[file.path] = file.version;
  }
  const apart = new Set(skipped.map(([path]) => path));
  const here = {};
  // A file git ignores is still the room's if it's there, or was.
  for (const path of new Set([...(await listed(root)), ...Object.keys(there), ...Object.keys(state.files)])) {
    if (apart.has(path) || !safePath(path)) continue;
    const found = await plainFile(root, path);
    if (found === null) {
      skipped.push([path, "a link"]);
      delete there[path];
    }
    if (!found) continue;
    const { version, binary, why } = await look(root, path, found);
    // What the server said once (send): it has nowhere to put them.
    const left = why || (binary && server.textOnly && "this server keeps only text");
    if (left) {
      skipped.push([path, left]);
      delete there[path];
    } else here[path] = version;
  }
  for (const [path] of skipped) delete state.files[path];
  const todo = plan(state.files, here, there);
  for (const path of todo.same) {
    if (here[path]) state.files[path] = here[path];
    else delete state.files[path];
  }
  return { todo, here, there, skipped };
}

async function bring(server, folder, paths) {
  const { root, state } = folder;
  for (let left = paths; left.length > 0; ) {
    const asked = left.slice(0, MOST_AT_ONCE);
    const answer = await call(server, "POST", `/rooms/${state.room}/files/read`, { paths: asked });
    const put = async (path, content) => {
      const old = asked.includes(path) && safePath(path) ? await plainFile(root, path) : null;
      if (old === null) return;
      await mkdir(dirname(join(root, path)), { recursive: true });
      const marked = typeof content === "string" && old && (await readFile(join(root, path))).subarray(0, 3).equals(MARK);
      await writeFile(join(root, path), marked ? Buffer.concat([MARK, Buffer.from(content)]) : content);
      state.files[path] = versionOf(content);
    };
    for (const { path, content } of answer.files) await put(path, content);
    for (const { path } of answer.left.filter(({ why }) => why === "binary")) {
      const content = await call(server, "GET", `/rooms/${state.room}/file?${new URLSearchParams({ path })}`, undefined, { bytes: true }).catch((error) => {
        // Removed in the room this moment: the next look sees that.
        if (error.status !== 404) throw error;
      });
      if (content) await put(path, content);
    }
    left = [...answer.left.filter(({ why }) => why === "next").map(({ path }) => path), ...left.slice(MOST_AT_ONCE)];
  }
}

async function dropHere({ root, state }, paths) {
  for (const path of paths) {
    if (safePath(path) && (await plainFile(root, path))) await rm(join(root, path));
    delete state.files[path];
  }
}

/** Sends changes, saying what each file was: the server refuses if somebody has changed it since. Answers with what it did send. */
async function send(server, { root, state }, write, remove, there) {
  let batch = { write: [], remove: [] };
  let bytes = 0;
  const sent = [];
  const binaries = [];
  const flush = async () => {
    if (batch.write.length + batch.remove.length === 0) return;
    const { versions } = await call(server, "POST", `/rooms/${state.room}/files/change`, batch);
    Object.assign(state.files, versions);
    for (const { path } of batch.remove) delete state.files[path];
    batch = { write: [], remove: [] };
    bytes = 0;
  };
  // What goes first: a file in the way of a folder with the same name.
  for (const path of remove) {
    if (batch.remove.length >= MOST_AT_ONCE) await flush();
    batch.remove.push({ path, was: there[path] });
  }
  for (const path of write) {
    const { text: content } = await contentOf(root, path);
    if (content === null) {
      binaries.push(path);
      continue;
    }
    sent.push(path);
    const size = Buffer.byteLength(JSON.stringify(content));
    if (batch.write.length >= MOST_AT_ONCE || (bytes > 0 && bytes + size > MOST_BYTES)) await flush();
    batch.write.push({ path, content, was: there[path] ?? null });
    bytes += size;
  }
  await flush();
  // One at a time, as each can be 20 MB.
  for (const path of binaries) {
    const { bytes: file } = await contentOf(root, path);
    try {
      const { version } = await call(server, "PUT", `/rooms/${state.room}/file?${new URLSearchParams({ path, was: there[path] ?? "none" })}`, undefined, { file });
      state.files[path] = version;
      sent.push(path);
    } catch (error) {
      if (error.status !== 501) throw error;
      server.textOnly = true;
      console.error(`Not sent: ${binaries.filter((each) => !sent.includes(each)).join(", ")}. ${error.message}`);
      break;
    }
  }
  return sent;
}

const show = (mark, paths) => paths.forEach((path) => say(`  ${mark} ${path}`));

const commands = {
  async login([address]) {
    if (!/^https?:\/\/[^/\s]+\/?$/.test(address ?? "")) throw new Problem("Give the server's address, such as: cc login https://code.example.com");
    const url = address.replace(/\/+$/, "");
    if (url.startsWith("http:") && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|$)/.test(url)) console.error("Careful: this address isn't https, so others on the network could read your token.");
    const token = process.env.CODECHATTER_TOKEN ?? (await askHidden(`Token (from ${url}/settings/agents): `));
    const { rooms } = await call({ url, token: token.trim() }, "GET", "/rooms");
    const config = await readJson(CONFIG);
    await writeFile(CONFIG, `${JSON.stringify({ ...config, servers: { ...config.servers, [url]: token.trim() }, last: url }, null, 2)}\n`, { mode: 0o600 });
    await chmod(CONFIG, 0o600).catch(() => {});
    say(`You're in, with ${many(rooms.length, "room")}. The token is kept in ${CONFIG}.`);
  },

  async rooms() {
    const { rooms } = await call(await connection(), "GET", "/rooms");
    for (const room of rooms) say(`${room.code}  ${room.name}  (${room.may.join(", ")})`);
    if (rooms.length === 0) say("This token has no rooms.");
  },

  async clone([room, name]) {
    if (!/^[A-Za-z0-9]{6}$/.test(room ?? "")) throw new Problem("Give a room's code, from: cc rooms");
    const server = await connection();
    const root = resolve(name ?? room.toUpperCase());
    if ((await readdir(root).catch(() => [])).length > 0) throw new Problem(`${root} already has files in it.`);
    const folder = { root, state: { server: server.url, room: room.toUpperCase(), files: {} } };
    // Before making anything: is it there, and may this token see it?
    await call(server, "GET", `/rooms/${folder.state.room}/files`);
    await mkdir(root, { recursive: true });
    await saveState(folder);
    const { todo, skipped } = await compare(server, folder);
    await bring(server, folder, todo.pull);
    await saveState(folder);
    say(`${many(todo.pull.length, "file")} in ${root}`);
    for (const [path, why] of skipped) say(`  left out: ${path} (${why})`);
  },

  async status() {
    const { folder, server } = await here();
    const { todo, skipped } = await compare(server, folder);
    const parts = [
      ["Changed here (cc push):", [["+", todo.push], ["-", todo.removeThere]]],
      ["Changed in the room (cc pull):", [["+", todo.pull], ["-", todo.removeHere]]],
      ["Changed in both:", [["!", todo.conflict]]],
    ].filter(([, groups]) => groups.some(([, paths]) => paths.length > 0));
    for (const [title, groups] of parts) {
      say(title);
      for (const [mark, paths] of groups) show(mark, paths);
    }
    if (parts.length === 0) say("Both the same.");
    if (skipped.length > 0) say(`Not synced: ${skipped.map(([path, why]) => `${path} (${why})`).join(", ")}`);
    await saveState(folder);
  },

  async pull(_, options) {
    const { folder, server } = await here();
    const { todo } = await compare(server, folder);
    const theirs = options.has("--theirs") ? todo.conflict : [];
    const { files } = theirs.length > 0 ? await call(server, "GET", `/rooms/${folder.state.room}/files`) : { files: [] };
    const still = new Set(files.map(({ path }) => path));
    await bring(server, folder, [...todo.pull, ...theirs.filter((path) => still.has(path))]);
    await dropHere(folder, [...todo.removeHere, ...theirs.filter((path) => !still.has(path))]);
    await saveState(folder);
    show("+", [...todo.pull, ...theirs]);
    show("-", todo.removeHere);
    if (todo.pull.length + todo.removeHere.length + theirs.length === 0) say("Nothing new in the room.");
    if (todo.conflict.length > theirs.length) {
      show("!", todo.conflict);
      throw new Problem("Those changed both here and in the room, so they were left as they are here. cc pull --theirs takes the room's.");
    }
  },

  async push(_, options) {
    const { folder, server } = await here();
    const { todo, there } = await compare(server, folder);
    const remove = options.has("--delete") ? todo.removeThere : [];
    const sent = await send(server, folder, todo.push, remove, there);
    await saveState(folder);
    show("+", sent);
    show("-", remove);
    if (todo.push.length + remove.length === 0) say("Nothing new here.");
    if (todo.removeThere.length > remove.length) say(`${many(todo.removeThere.length, "file")} deleted here and still in the room. cc push --delete removes them there too.`);
    if (todo.conflict.length > 0) {
      show("!", todo.conflict);
      throw new Problem("Those changed both here and in the room, so they weren't sent. cc pull --theirs takes the room's.");
    }
  },

  async watch() {
    const { folder, server } = await here();
    say(`Keeping ${folder.root} and room ${folder.state.room} the same. Ctrl+C stops.`);
    let told = "";
    for (;;) {
      try {
        const { todo, there } = await compare(server, folder);
        const sent = await send(server, folder, todo.push, todo.removeThere, there);
        await bring(server, folder, todo.pull);
        await dropHere(folder, todo.removeHere);
        await saveState(folder);
        for (const [mark, paths] of [["sent", sent], ["removed there", todo.removeThere], ["got", todo.pull], ["removed here", todo.removeHere]]) show(mark, paths);
        const conflicts = todo.conflict.join(", ");
        if (conflicts && conflicts !== told) say(`Changed in both, so left alone: ${conflicts}`);
        told = conflicts;
      } catch (error) {
        // Somebody typed in the same file meanwhile, or the server went away: look again.
        if (!(error instanceof Problem) || [401, 403, 404].includes(error.status)) throw error;
        if (error.status !== 409) console.error(error.message);
      }
      await new Promise((done) => setTimeout(done, WATCH_MS));
    }
  },

  async run(words, options) {
    const { room, server } = await somewhere(options);
    if (words.length === 0) throw new Problem("Give the command, such as: cc run npm test");
    let end;
    let last = "\n";
    const print = (text) => {
      process.stdout.write(text);
      last = text || last;
    };
    const whole = await call(server, "POST", `/rooms/${room}/commands`, { command: words.join(" "), live: true }, { each: (line) => (line.type === "output" ? print(line.text) : (end = line)) });
    // A server from before this could tell it as it prints.
    if (whole) print((end = whole).output);
    if (!last.endsWith("\n")) print("\n");
    if (!end) throw new Problem("The connection was lost before the command ended.");
    const { exitCode, timedOut, cut } = end;
    if (cut) console.error("It printed more than this shows.");
    if (timedOut) console.error("It took too long, so it was stopped.");
    process.exitCode = exitCode ?? 1;
  },

  async pipelines(_, options) {
    const { room, server } = await somewhere(options);
    const { pipelines } = await call(server, "GET", `/rooms/${room}/pipelines`);
    for (const { name, path, problem, last } of pipelines) say(`${name}  ${path}  ${problem ? `can't be run: ${problem}` : last ? (OVER[last.state] ?? "is running") : "hasn't run yet"}`);
    if (pipelines.length === 0) say("This room has no pipelines yet.");
  },

  async pipeline(words, options) {
    const { room, server } = await somewhere(options);
    if (words.length === 0) throw new Problem("Give its name, such as: cc pipeline check");
    const { id } = await call(server, "POST", `/rooms/${room}/pipelines/runs`, { pipeline: words.join(" ") });
    const run = await follow(server, `/rooms/${room}/pipelines/runs/${id}`);
    const folder = options.get("--save");
    if (folder) await saveKept(server, `/rooms/${room}/pipelines/runs/${id}`, run, resolve(folder));
    say(`\n${run.name} ${OVER[run.state]}${run.message ? `: ${run.message}` : "."}`);
    process.exitCode = run.state === "succeeded" || run.state === "warned" ? 0 : 1;
  },

  async say(words, options) {
    const { room, server } = await somewhere(options);
    if (words.length === 0) throw new Problem("Give the message, such as: cc say The build is green");
    await call(server, "POST", `/rooms/${room}/messages`, { text: words.join(" ") });
  },
};

/** Shows a run until it's over. A stage's only step prints as it goes; those side by side, each once it's done. */
async function follow(server, path) {
  const read = new Map();
  const told = new Set();
  const once = (key, text) => told.has(key) || (told.add(key), say(text));
  const print = async (step) => {
    for (;;) {
      const from = read.get(step) ?? 0;
      const part = await call(server, "GET", `${path}/log?step=${step}&from=${from}`);
      if (part.text) process.stdout.write(part.text);
      read.set(step, part.next);
      if (part.next >= part.size || part.next === from) return;
    }
  };
  for (;;) {
    const run = await call(server, "GET", path);
    if (run.state === "waiting") once("waiting", "Waiting for its turn…");
    for (const [at, stage] of run.stages.entries()) {
      if (stage.state === "asking") once(`ask ${at}`, `\n${stage.name} asks: ${stage.ask} Someone in the room has to answer.`);
      for (const [number, step] of stage.steps.entries()) {
        const key = `${at}-${number}`;
        if (step.startedAt === null || told.has(`over ${key}`)) continue;
        const over = step.finishedAt !== null;
        if (!over && stage.steps.length > 1) continue;
        once(`start ${key}`, `\n== ${step.name === stage.name ? stage.name : `${stage.name}: ${step.name}`}`);
        await print(key);
        if (over) once(`over ${key}`, `-- ${OVER[step.state] ?? step.state} in ${((step.finishedAt - step.startedAt) / 1000).toFixed(1)}s${step.message ? `. ${step.message}` : ""}${step.kept?.problem ? ` ${step.kept.problem}` : ""}`);
      }
    }
    if (Object.hasOwn(OVER, run.state)) return run;
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
}

/** A step's files as one zip each, named after it. The name is the room's, so only letters, digits, - and _ of it are used. */
async function saveKept(server, path, run, folder) {
  const names = new Set();
  for (const [at, stage] of run.stages.entries()) {
    for (const [number, step] of stage.steps.entries()) {
      if (!step.kept?.files) continue;
      const plain = step.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
      const name = plain && !names.has(plain.toLowerCase()) ? plain : `${plain || "step"}-${at}-${number}`;
      names.add(name.toLowerCase());
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, `${name}.zip`), await call(server, "GET", `${path}/kept/${at}-${number}`, undefined, { bytes: true }));
      say(`Saved ${many(step.kept.files, "file")} in ${join(folder, `${name}.zip`)}`);
    }
  }
}

async function here() {
  const folder = await openFolder();
  return { folder, server: await connection(folder.state.server) };
}

async function somewhere(options) {
  const room = options.get("--room");
  if (room) return { room: room.toUpperCase(), server: await connection() };
  const { folder, server } = await here();
  return { room: folder.state.room, server };
}

function askHidden(question) {
  return new Promise((done) => {
    const input = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let asked = false;
    input._writeToOutput = (text) => !asked && process.stdout.write(text);
    input.question(question, (answer) => {
      input.close();
      say("");
      done(answer);
    });
    asked = true;
  });
}

async function main([name = "help", ...rest]) {
  if (!Object.hasOwn(commands, name)) {
    say(HELP);
    if (!["help", "--help", "-h"].includes(name)) process.exitCode = 2;
    return;
  }
  const options = new Map();
  const words = [];
  // In `cc run npm test --watch`, --watch is npm's, so what these two are given ends their options. The others take them anywhere.
  const verbatim = name === "run" || name === "say";
  while (rest.length > 0) {
    if (verbatim && !rest[0].startsWith("--")) break;
    const option = rest.shift();
    if (option === "--") break;
    if (!option.startsWith("--")) {
      words.push(option);
      continue;
    }
    if (!["--theirs", "--delete", "--room", "--save"].includes(option)) throw new Problem(`There's no ${option}. See: cc help`);
    const takes = option === "--room" || option === "--save";
    if (takes && !rest[0]) throw new Problem(`Say ${option === "--room" ? "which room" : "which folder"} after ${option}.`);
    options.set(option, takes ? rest.shift() : true);
  }
  await commands[name]([...words, ...rest], options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Problem ? error.message : error);
    process.exitCode = 1;
  });
}
