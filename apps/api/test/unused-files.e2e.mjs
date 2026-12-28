// Stored files that nothing in their room names any more, on the dev stack's database, Valkey and object store, in a throwaway room: what's in the file
// tree, on a page, in an old version of a page or in a checkpoint stays; what was replaced, or never used, goes once its time is up, and not before.
//   node --env-file=../../.env test/unused-files.e2e.mjs        (from apps/api, with the dev stack running and the dev watcher's dist built)
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";

import { objectStoreFromEnv } from "@codechatter/auth/s3";
import { signServiceToken } from "@codechatter/auth/service-token";
import { blobKey, roomBlobPrefix } from "@codechatter/contracts";
import { createDb, schema } from "@codechatter/db";
import { eq } from "drizzle-orm";
import { Redis } from "ioredis";

import { RoomFiles } from "../dist/blobs/room-files.js";
import { unnamedIn } from "../dist/blobs/unused-files.service.js";
import { letGoOfUnused } from "../dist/blobs/unused-files.js";
import { UnusedMarks } from "../dist/blobs/unused-marks.js";

const API = `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api`;
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const DAY = 24 * 60 * 60_000;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600)}`}`);
};

/** Yjs and the live document, as collab has them: the API has neither. */
const collab = new URL("../../collab/node_modules/", import.meta.url);
const Y = await import(new URL("yjs/dist/yjs.mjs", collab));
const { createBinaryFileAtPath, filesDocName, roomDocName, setBlob } = await import(new URL("@codechatter/workspace-model/dist/index.js", collab));
const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import(new URL("@hocuspocus/provider/dist/hocuspocus-provider.esm.js", collab));
const { default: WebSocket } = await import("ws");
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

const handle = createDb(process.env.DATABASE_URL, { max: 2, dataKey: process.env.DATA_KEY });
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const store = objectStoreFromEnv(process.env);
if (!store) throw new Error("This needs the dev object store (S3_* in .env).");
const files = new RoomFiles(store, handle.vault);
const marks = new UnusedMarks(redis);

let cookie;
const api = async (method, path, body) => {
  const binary = body instanceof Uint8Array;
  const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, ...(cookie && { cookie }), ...(body && { "content-type": binary ? "application/octet-stream" : "application/json" }) }, body: binary ? body : body && JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 200)}`);
  return { response, body: text ? JSON.parse(text) : null };
};

let room;
try {
  const signedIn = await api("POST", "/auth/sign-in/email", { email: "test1@codechatter.local", password: "codechatter123" });
  cookie = signedIn.response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  room = (await api("POST", "/rooms", { name: "Unused files", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id;
  const bytesOf = new Map();
  const upload = async (name, bytes = randomBytes(200)) => {
    const { body } = await api("POST", `/rooms/${room}/blobs?name=${name}&type=image/png`, bytes);
    bytesOf.set(body.sha256, bytes);
    return body;
  };
  const [inTree, onPage, inVersion, inCheckpoint, inRepository, replaced, neverUsed] = await Promise.all(["tree", "page", "version", "checkpoint", "repository", "replaced", "never"].map((name) => upload(`${name}.png`)));
  const names = { [inTree.sha256]: "tree", [onPage.sha256]: "page", [inVersion.sha256]: "version", [inCheckpoint.sha256]: "checkpoint", [inRepository.sha256]: "repository", [replaced.sha256]: "replaced", [neverUsed.sha256]: "never" };
  const left = async () => (await files.hashesOf(room)).map((hash) => names[hash] ?? hash).sort().join(" ");

  const tree = await edit(filesDocName(room), (doc) => {
    const ids = [createBinaryFileAtPath(doc, "tree.png", inTree), createBinaryFileAtPath(doc, "checkpoint.png", inCheckpoint), createBinaryFileAtPath(doc, "replaced.png", replaced)];
    return ids;
  });
  // A checkpoint of when the picture was there.
  const checkpoint = new Y.Doc();
  createBinaryFileAtPath(checkpoint, "checkpoint.png", inCheckpoint);
  await handle.db.insert(schema.checkpoints).values({ roomId: room, docName: filesDocName(room), seq: 1, kind: "manual", label: "With the picture", state: handle.vault.sealBytes("checkpoint", room, Y.encodeStateAsUpdate(checkpoint)) });
  // What the room was made from on GitHub, which its changes can be taken back to.
  const base = gzipSync(JSON.stringify({ "logo.png": `\0blob:${JSON.stringify(inRepository)}` }));
  await handle.db.insert(schema.roomRepos).values({ roomId: room, owner: "octocat", name: "Spoon-Knife", branch: "main", commitSha: "0".repeat(40), files: handle.vault.sealBytes("repository", room, base) });
  await edit(roomDocName(room, "page", "pictures1"), (doc) => {
    const picture = new Y.XmlElement("roomImage");
    doc.getXmlFragment("content").push([picture]);
    picture.setAttribute("sha256", onPage.sha256);
  });
  await edit(roomDocName(room, "page", "pictures1-history"), (doc) => doc.getArray("snapshots").push([{ at: 1, content: { type: "doc", content: [{ type: "roomImage", attrs: { sha256: inVersion.sha256 } }] } }]));
  // A recording lives beside them, and has a life of its own (interview-recordings.service.ts).
  const recording = `${roomBlobPrefix(room)}recordings/i1/webcam/${randomBytes(4).toString("hex")}`;
  await files.put(recording, randomBytes(50), "video/webm");

  const start = Date.now();
  const sweep = (days) => letGoOfUnused(room, { files, marks, unnamed: (id, hashes) => unnamedIn(handle, id, hashes) }, 30 * DAY, start + days * DAY);
  // What's edited is saved a moment later.
  for (let i = 0; i < 40 && (await unnamedIn(handle, room, [inTree, onPage, inVersion, replaced].map(({ sha256 }) => sha256))).size > 0; i += 1) await sleep(250);
  await sweep(0);
  check("at first, only what was never used is waiting", [...(await marks.of(room)).keys()].join() === neverUsed.sha256, [...(await marks.of(room)).keys()].map((hash) => names[hash]));

  await edit(filesDocName(room), (doc) => tree.slice(1).forEach((id) => setBlob(doc, id, inTree)));
  // The saved copy without it is made when everyone has left.
  for (let i = 0; i < 60 && !(await unnamedIn(handle, room, [replaced.sha256])).size; i += 1) await sleep(500);
  await sweep(1);
  check("then what was replaced is too", (await marks.of(room)).size === 2 && (await marks.of(room)).has(replaced.sha256), [...(await marks.of(room)).keys()].map((hash) => names[hash]));
  check("nothing goes before its time", (await sweep(29)).length === 0 && (await left()) === "checkpoint never page replaced repository tree version", await left());

  await upload("never.png", bytesOf.get(neverUsed.sha256));
  check("uploading the same bytes again starts the wait again", !(await marks.of(room)).has(neverUsed.sha256));
  const went = await sweep(32);
  check("what was replaced goes, for good", went.join() === replaced.sha256 && (await left()) === "checkpoint never page repository tree version", await left());
  await sweep(63);
  check("and in its turn what was never used; the tree's, the pages', their versions', the checkpoints' and the repository's stay", (await left()) === "checkpoint page repository tree version", await left());
  const back = await api("POST", `/rooms/${room}/blobs?name=replaced.png&type=image/png`, bytesOf.get(replaced.sha256));
  const read = await files.get(blobKey(room, back.body.sha256));
  check("the same bytes can be uploaded again", read && createHash("sha256").update(read.body).digest("hex") === replaced.sha256);
  check("a recording beside them is left alone", (await store.head(recording)) !== null);

  // A document that this server can't open might name anything.
  await handle.db.insert(schema.docUpdates).values({ docName: roomDocName(room, "page", "pictures2"), origin: "test", update: Buffer.concat([Buffer.from("\0\0CC", "latin1"), randomBytes(80)]) });
  const refused = process.env.DATA_KEY ? await sweep(200).then(() => false, () => true) : true;
  check("where something saved can't be read, nothing goes", refused && (await store.head(blobKey(room, replaced.sha256))) !== null);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  if (room) {
    await api("DELETE", `/rooms/${room}`).catch(() => {});
    await handle.db.delete(schema.rooms).where(eq(schema.rooms.id, room));
    await files.deleteRoom(room);
    await redis.del(`files:unused:${room}`);
  }
  await handle.close();
  redis.disconnect();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
