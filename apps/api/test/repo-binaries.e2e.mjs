// A repository's pictures, fonts and large files, against a mock GitHub (test/mock-github.mjs): they come into a room made from it and with a pull, byte
// for byte; they go back with a commit and with publishing; and what's refused: bytes that aren't in the room, a key inside a large text file, too many at
// once. GitHub asking for a pause is waited for when it's short. On a server without an object store they stay out, and are counted.
// Starts its own APIs on :4052 and :4053 from the dev watcher's build (dist). Signs in as test2, whose GitHub token and rooms go at the end.
//   node --env-file=../../.env test/repo-binaries.e2e.mjs        (from apps/api, with the dev stack running)
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { mockGithub } from "./mock-github.mjs";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 400)}` : ""}`);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const marker = ({ sha256, size, type }) => `\u0000codechatter-blob:${JSON.stringify({ sha256, size, type })}`;
const marked = (content) => (content?.startsWith("\u0000codechatter-blob:") ? JSON.parse(content.slice(18)) : null);

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const FONT = randomBytes(5000);
const ROWS = `id,name\n${Array.from({ length: 90_000 }, (_, i) => `${i},person ${i}`).join("\n")}\n`;

const github = mockGithub({ files: { "README.md": "# Demo\n", "img/logo.png": PNG, "fonts/a.woff2": FONT, "fonts/b.woff2": FONT, "data/rows.csv": ROWS } });
const mockUrl = `http://127.0.0.1:${await github.listen()}`;
const start = (port, extra = {}) =>
  spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
    env: { ...process.env, API_PORT: String(port), GITHUB_API_URL: mockUrl, LOG_LEVEL: "warn", ...extra },
    stdio: ["ignore", "ignore", "inherit"],
  });
const servers = [start(4052), start(4053, { S3_ENDPOINT: "", S3_BUCKET: "" })];

const jar = new Map();
async function call(path, { method = "GET", body, raw, port = 4052 } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(raw !== undefined && { "content-type": "application/octet-stream" }),
      ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }),
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  for (const line of response.headers.getSetCookie()) {
    const [name, value] = line.split(";")[0].split("=");
    if (value) jar.set(name, value);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  let json;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    // not JSON
  }
  return { status: response.status, json, bytes, text: bytes.subarray(0, 600).toString("utf8") };
}

const rooms = [];
try {
  for (const port of [4052, 4053]) {
    for (let i = 0; i < 80 && !(await fetch(`http://127.0.0.1:${port}/api/healthz`).then((r) => r.ok, () => false)); i++) await sleep(500);
  }
  const signIn = await call("/api/auth/sign-in/email", { method: "POST", body: { email: "test2@codechatter.local", password: "codechatter123" } });
  check("signIn", signIn.status === 200, signIn.text);
  const writer = await call("/api/me/github", { method: "PUT", body: { token: `ghp_mockwriter${"w".repeat(26)}` } });
  check("tokenSaved", writer.json?.login === "cc-writer", writer.text);

  // Everything in the repository is in the room.
  const made = await call("/api/rooms", { method: "POST", body: { name: "Repository pictures e2e", repo: { owner: "cc-test", name: "demo" } } });
  const roomId = made.json?.id;
  if (roomId) rooms.push(roomId);
  const { imported } = made.json ?? {};
  check("everyFileComes", made.status === 201 && imported?.files === 5 && imported.skipped === 0 && imported.withoutStore === 0 && imported.truncated === false, made.text);
  const repo = `/api/rooms/${roomId}/repo`;
  const baseOf = async (path = repo) => Object.fromEntries(((await call(`${path}/files`)).json ?? []).map((file) => [file.path, file.content]));
  const bytesOf = async (content) => (await call(`/api/rooms/${roomId}/blobs/${marked(content)?.sha256}`)).bytes;
  const base = await baseOf();
  check("asTheyAreOnGithub", base["README.md"] === "# Demo\n" && PNG.equals(await bytesOf(base["img/logo.png"])) && FONT.equals(await bytesOf(base["fonts/b.woff2"])), Object.keys(base));
  check("withTheirKind", marked(base["img/logo.png"])?.type === "image/png" && marked(base["fonts/a.woff2"])?.type === "font/woff2" && marked(base["img/logo.png"]).size === PNG.length);
  check("aLargeTextFileToo", ROWS.length > 1_000_000 && (await bytesOf(base["data/rows.csv"])).toString("utf8") === ROWS);

  // A commit: a picture changed, one added under two names, one deleted.
  const first = github.refs.get("main");
  const upload = async (name, raw, room = roomId) => (await call(`/api/rooms/${room}/blobs?name=${encodeURIComponent(name)}`, { method: "POST", raw })).json;
  const NEW_LOGO = Buffer.concat([PNG, Buffer.from("changed")]);
  const PHOTO = randomBytes(300_000);
  const [logo, photo] = [await upload("logo.png", NEW_LOGO), await upload("photo.jpg", PHOTO)];
  const changes = [
    { path: "README.md", content: "# Demo with a photo\n" },
    { path: "img/logo.png", content: marker(logo) },
    { path: "img/photo.jpg", content: marker(photo) },
    { path: "img/copy.jpg", content: marker(photo) },
    { path: "fonts/a.woff2", content: null },
  ];
  const commit = (since, list, more = {}) => call(`${repo}/commit`, { method: "POST", body: { since, message: "Pictures", changes: list, ...more } });
  const sent = () => github.requests.filter((r) => r.method === "POST" && r.path.endsWith("/git/blobs")).length;

  const other = await call("/api/rooms", { method: "POST", body: { name: "Repository pictures e2e, another" } });
  if (other.json?.id) rooms.push(other.json.id);
  const elsewhere = await upload("secret.png", randomBytes(2000), other.json?.id);
  const foreign = await commit(first, [...changes, { path: "img/theirs.png", content: marker(elsewhere) }]);
  check("onlyThisRoomsFiles", foreign.status === 409 && /img\/theirs\.png isn't in this room any more/.test(foreign.json?.detail) && sent() === 0, foreign.text);

  const lying = await commit(first, [{ path: "x.bin", content: marker({ ...photo, size: 5 }) }]);
  check("itsRealSize", lying.status === 400 && github.refs.get("main") === first, lying.text);

  const key = ["AKIA", "Z7QK2M4XW9PLR3TB"].join("");
  const leaky = await upload("settings.txt", Buffer.from(`${"nothing here\n".repeat(90_000)}KEY = "${key}"\n`));
  const refused = await commit(first, [...changes, { path: "settings.txt", content: marker(leaky) }]);
  const finding = refused.json?.secrets?.[0];
  check("aKeyInALargeTextFile", refused.status === 422 && finding?.path === "settings.txt" && finding.line === 90_001 && !refused.text.includes(key) && sent() === 0, refused.text);

  const many = await commit(first, Array.from({ length: 301 }, (_, i) => ({ path: `icons/${i}.png`, content: marker(photo) })));
  check("tooManyAtOnce", many.status === 413 && /Send some first/.test(many.json?.detail), many.text);

  github.away.blobs = { times: 1, after: 3600 };
  const long = await commit(first, changes);
  check("aLongPauseIsSaid", long.status === 429 && /asked for a pause.*60 minutes/.test(long.json?.detail) && github.refs.get("main") === first, long.text);

  const before = sent();
  github.away.blobs = { times: 1, after: 1 };
  const committed = await commit(first, changes);
  const now = github.filesAt("main");
  check("committed", committed.status === 200 && github.refs.get("main") === committed.json?.commit, committed.text);
  check("byteForByte", NEW_LOGO.equals(Buffer.from(now["img/logo.png"])) && PHOTO.equals(Buffer.from(now["img/photo.jpg"])) && PHOTO.equals(Buffer.from(now["img/copy.jpg"])) && !("fonts/a.woff2" in now) && FONT.equals(Buffer.from(now["fonts/b.woff2"])), Object.keys(now));
  check("aShortPauseIsWaitedFor", sent() - before === 3, sent() - before);
  const after = await baseOf();
  check("theRoomKnows", after["img/photo.jpg"] === marker(photo) && after["img/logo.png"] === marker(logo) && !("fonts/a.woff2" in after));

  // GitHub's newer picture comes with a pull.
  const THEIRS = Buffer.concat([PNG, Buffer.from("theirs")]);
  const third = github.pushDirect("main", [{ path: "img/logo.png", content: THEIRS }, { path: "img/new.gif", content: Buffer.from("GIF89a\0\0") }]);
  const pulled = await call(`${repo}/pull`, { method: "POST", body: { since: committed.json?.commit } });
  const files = Object.fromEntries((pulled.json?.files ?? []).map((file) => [file.path, file.content]));
  check("pulled", pulled.json?.commit === third && THEIRS.equals(await bytesOf(files["img/logo.png"])) && marked(files["img/new.gif"])?.type === "image/gif", pulled.text);

  // A room that isn't on GitHub, published with its picture.
  const name = `pictures-${Date.now().toString(36)}`;
  const theirs = `/api/rooms/${other.json?.id}`;
  const picture = await upload("a.png", PNG, other.json?.id);
  const gone = await call(`${theirs}/repo/publish`, { method: "POST", body: { name, files: [{ path: "a.png", content: marker(logo) }] } });
  check("nothingMadeForAMissingOne", gone.status === 409 && !github.repos.has(`cc-writer/${name}`), gone.text);
  const published = await call(`${theirs}/repo/publish`, { method: "POST", body: { name, files: [{ path: "main.py", content: "print(1)\n" }, { path: "a.png", content: marker(picture) }] } });
  const there = published.status === 201 ? github.filesOf(`cc-writer/${name}`, "main") : {};
  check("published", there["main.py"] === "print(1)\n" && PNG.equals(Buffer.from(there["a.png"] ?? "")), published.text);

  // A server that keeps no binary files: the code comes, and the rest is counted.
  const plain = await call("/api/rooms", { method: "POST", port: 4053, body: { name: "Repository pictures e2e, no store", repo: { owner: "cc-test", name: "demo" } } });
  if (plain.json?.id) rooms.push(plain.json.id);
  check("withoutAStore", plain.status === 201 && plain.json?.imported?.files === 1 && plain.json.imported.withoutStore === 6, plain.text);
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.stack : String(error));
} finally {
  for (const id of rooms) check("roomDeleted", (await call(`/api/rooms/${id}`, { method: "DELETE" })).status === 204);
  await call("/api/me/github", { method: "DELETE" }).catch(() => {});
  for (const server of servers) server.kill();
  await github.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
