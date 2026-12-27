import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { createBinaryFile, createFile, createFolder } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { resolveRequest } from "../../../../../../packages/contracts/src/http-studio/request";
import { readSendFrame } from "../../../../../../packages/contracts/src/http-studio/multipart";
import { DeviceFiles, loadParts, MissingFileError, pickedFor } from "./device-files";
import { createRequest, duplicateRequest, readRequest, setMethod, setUrl, updateRow } from "./model";
import { sendRequest, TooBigError, type StreamWatcher } from "./send-request";

const SHA = "a".repeat(64);
const nobody: StreamWatcher = { onHead: () => assert.fail("not a stream"), onText: () => {} };
const input = { method: "POST" as const, url: "https://example.test/upload", headers: [], body: null };

/** A room with a text file in a folder and an image. */
function room() {
  const files = new Y.Doc();
  const docs = createFolder(files, { name: "docs" });
  const plan = createFile(files, { name: "plan.md", parentId: docs, content: "# Plan 你好" });
  const logo = createBinaryFile(files, { name: "logo.png", blob: { sha256: SHA, size: 3, type: "image/png" } });
  const readBlob = (sha: string) => (assert.equal(sha, SHA), Promise.resolve(new Uint8Array([1, 2, 255]).buffer));
  return { files, plan, logo, from: (device = new DeviceFiles()) => ({ files, picks: device.snapshot(), readBlob }) };
}

test("the room's files are read as they are now, wherever they moved to", async () => {
  const { plan, logo, from } = room();
  const parts = await loadParts([{ name: "note", value: "hi" }, { name: "a", file: { fileId: plan, fileName: "old/name.md" } }, { name: "b", contentType: "image/x-mine", file: { fileId: logo, fileName: "logo.png" } }, { name: "c", file: { fileId: "deleted", fileName: "docs/plan.md" } }], from());
  assert.deepEqual(parts, [
    { name: "note", contentType: undefined, bytes: "hi" },
    { name: "a", contentType: "text/markdown", fileName: "plan.md", bytes: "# Plan 你好" },
    { name: "b", contentType: "image/x-mine", fileName: "logo.png", bytes: new Uint8Array([1, 2, 255]) },
    { name: "c", contentType: "text/markdown", fileName: "plan.md", bytes: "# Plan 你好" },
  ]);
  await assert.rejects(loadParts([{ name: "x", file: { fileId: "gone", fileName: "gone.txt" } }], from()), new MissingFileError('gone.txt isn\'t in this room any more. Choose another file for "x".'));
});

test("a file from a device is its owner's alone, and only for the row as it was picked for", async () => {
  const { from } = room();
  const device = new DeviceFiles();
  const file = new File(["mine"], "photo.png", { type: "image/png" });
  device.pick("row", file, { fileName: "photo.png" });
  const part = { name: "photo", file: { rowId: "row", fileName: "photo.png" } };
  assert.deepEqual(await loadParts([part], from(device)), [{ name: "photo", contentType: "image/png", fileName: "photo.png", bytes: file }]);
  // Somebody else, who has only the name.
  await assert.rejects(loadParts([part], from()), /"photo.png" is on someone's device, not in the room. Choose your own file for "photo"/);
  // Someone changed the row to another file since.
  assert.equal(pickedFor(device.snapshot(), { id: "row", fileName: "other.png" }), null);
  assert.equal(pickedFor(device.snapshot(), { id: "row", fileId: "f1", fileName: "photo.png" }), null);
});

test("a shared request keeps a device file's name and never its path, and a copy keeps the fields", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Upload", method: "POST", url: "https://example.test", body: { mode: "multipart", form: [{ key: "a", value: "", enabled: true, kind: "file", fileName: "C:\\Users\\ada\\secret-project\\a.png" }, { key: "b", value: "", enabled: true, kind: "file", fileId: "f1", fileName: "docs/plan.md", contentType: "text/x-plan" }, { key: "t", value: "1", enabled: false }] } });
  const { form } = readRequest(doc, id)!.body;
  assert.deepEqual(form.map(({ id: _id, ...row }) => row), [{ key: "a", value: "", enabled: true, kind: "file", fileName: "a.png" }, { key: "b", value: "", enabled: true, kind: "file", fileId: "f1", fileName: "docs/plan.md", contentType: "text/x-plan" }, { key: "t", value: "1", enabled: false }]);
  assert.ok(!JSON.stringify(doc.getMap("nodes").toJSON()).includes("secret-project"));
  assert.deepEqual(readRequest(doc, duplicateRequest(doc, id)!)!.body.form.map((row) => [row.key, row.kind, row.fileName]), [["a", "file", "a.png"], ["b", "file", "docs/plan.md"], ["t", undefined, undefined]]);
  // From the room to a device: the room's id goes.
  updateRow(doc, id, "form", form[1]!.id, { fileId: "", fileName: "b.png" });
  assert.deepEqual(resolveRequest(readRequest(doc, id)!, () => undefined).parts?.[1], { name: "b", file: { rowId: form[1]!.id, fileId: undefined, fileName: "b.png" }, contentType: "text/x-plan" });
});

test("ws:// makes a request a WebSocket, http:// makes it one that's sent, and choosing either changes the address", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Feed", method: "POST", url: "https://example.test/feed?x=1" });
  const now = () => (({ protocol, method, url }) => ({ protocol, method, url }))(readRequest(doc, id)!);
  setMethod(doc, id, "WS");
  assert.deepEqual(now(), { protocol: "ws", method: "POST", url: "wss://example.test/feed?x=1" });
  setMethod(doc, id, "PUT");
  assert.deepEqual(now(), { protocol: "http", method: "PUT", url: "https://example.test/feed?x=1" });
  setUrl(doc, id, "WS://localhost:3000");
  assert.equal(now().protocol, "ws");
  setUrl(doc, id, "{{server}}/feed");
  assert.equal(now().protocol, "ws");
  setUrl(doc, id, "http://localhost:3000");
  assert.equal(now().protocol, "http");
});

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
const answering = (answer: (url: string, init: RequestInit) => Response) => void (globalThis.fetch = ((url: string, init: RequestInit) => Promise.resolve(answer(url, init))) as typeof fetch);
const lines = (...all: unknown[]) => all.map((line) => (line === null ? "\n" : `${JSON.stringify(line)}\n`)).join("");
const HEAD = { type: "head", head: { target: "internet", status: 200, statusText: "OK", headers: [["Content-Type", "text/event-stream"]], firstByteMs: 12 } };
const ndjson = (body: BodyInit) => new Response(body, { headers: { "content-type": "application/x-ndjson" } });

test("a form goes as a frame: the request with its boundary, then every byte", async () => {
  let sent: Blob | undefined;
  answering((url, init) => {
    assert.equal(url, "/api/rooms/ROOM01/http/send-files");
    assert.equal((init.headers as Record<string, string>)["content-type"], "application/octet-stream");
    sent = init.body as Blob;
    return Response.json({ ok: false, target: "internet", code: "dns", message: "No", timing: { totalMs: 1 } });
  });
  const result = await sendRequest("ROOM01", input, [{ name: "title", bytes: "Plan" }, { name: "f", fileName: "a.bin", contentType: "application/octet-stream", bytes: new Uint8Array([0, 255, 13, 10]) }], nobody);
  assert.equal(result.ok, false);
  const bytes = new Uint8Array(await sent!.arrayBuffer());
  const frame = readSendFrame(bytes)!;
  const { headers, body } = frame.input as { headers: Array<{ name: string; value: string }>; body: string | null };
  assert.equal(body, null);
  const form = await new Response(bytes.slice(frame.bodyAt), { headers: { "content-type": headers[0]!.value } }).formData();
  assert.equal(form.get("title"), "Plan");
  assert.deepEqual(new Uint8Array(await (form.get("f") as File).arrayBuffer()), new Uint8Array([0, 255, 13, 10]));
  await assert.rejects(sendRequest("ROOM01", input, [{ name: "f", fileName: "big", bytes: new Uint8Array(10 * 1024 * 1024) }], nobody), TooBigError);
});

test("an event stream is told as it comes, and its answer is everything that came", async () => {
  const text = lines(HEAD, null, { type: "text", text: "data: 你" }, { type: "text", text: "好\n\n" }, { type: "end", end: { reason: "server", totalMs: 900 } });
  const bytes = new TextEncoder().encode(text);
  // In pieces of five bytes, which cut lines and characters in two.
  answering(() => ndjson(new ReadableStream({ start: (to) => { for (let i = 0; i < bytes.length; i += 5) to.enqueue(bytes.slice(i, i + 5)); to.close(); } })));
  const told: string[] = [];
  const result = await sendRequest("ROOM01", { ...input, method: "GET" }, null, { onHead: (head) => told.push(`head ${head.status}`), onText: (piece) => told.push(piece) });
  assert.deepEqual(told, ["head 200", "data: 你", "好\n\n"]);
  assert.deepEqual(result, { ok: true, target: "internet", status: 200, statusText: "OK", headers: [["Content-Type", "text/event-stream"]], body: "data: 你好\n\n", bodyEncoding: "text", size: 14, truncated: false, timing: { totalMs: 900, firstByteMs: 12 }, ended: { reason: "server", totalMs: 900 } });
});

test("stopping an event stream keeps what came, and so does a connection that breaks", async () => {
  const stop = new AbortController();
  const open = () => new ReadableStream<Uint8Array>({ start: (to) => { to.enqueue(new TextEncoder().encode(lines(HEAD, { type: "text", text: "data: 1\n\n" }))); setTimeout(() => to.error(new DOMException("Aborted", "AbortError")), 20); } });
  answering(() => ndjson(open()));
  const broken = await sendRequest("ROOM01", input, null, { onHead: () => {}, onText: () => {} });
  assert.ok(broken.ok && broken.body === "data: 1\n\n" && broken.ended?.reason === "broken");
  const stopped = await sendRequest("ROOM01", input, null, { onHead: () => {}, onText: () => stop.abort() }, stop.signal);
  assert.ok(stopped.ok && stopped.body === "data: 1\n\n" && stopped.ended?.reason === "you");
  // Before anything came, there's no answer to keep.
  answering(() => ndjson(new ReadableStream({ start: (to) => to.error(new DOMException("Aborted", "AbortError")) })));
  await assert.rejects(sendRequest("ROOM01", input, null, nobody), { name: "AbortError" });
});
