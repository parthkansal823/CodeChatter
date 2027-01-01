/** An example response as it's written, edited together and served. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { mockRoutesOf } from "@codechatter/workspace-model/api-mock";
import * as Y from "yjs";

import { contentTypeOf, exampleName, headerLines, nextExample, parseHeaderLines, withContentType } from "./example";
import { addExample, apiMaps, createRequest, duplicateRequest, exampleText, patchExample, readRequest, removeExample, replaceExample, sendExample, type SavedExample } from "./model";

const saved = (body: string, more: Partial<SavedExample> = {}): SavedExample => ({ status: 200, statusText: "OK", headers: [["Content-Type", "application/json; charset=utf-8"]], body, bodyEncoding: "text", savedAt: 1, savedBy: "Ana", ...more });
const FIRST = "example";
const bodies = (doc: Y.Doc, id: string) => readRequest(doc, id)!.examples.map(({ body }) => body);
const served = (doc: Y.Doc) => mockRoutesOf(doc).map(({ example }) => example);

test("two people can write in an example at once, and the mock server has it", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pets", url: "{{baseUrl}}/pets" });
  addExample(doc, id, saved("[1]", { headers: [["Content-Type", "application/json"], ["Set-Cookie", "sid=1"], ["X-Total", "1"]] }));
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  exampleText(doc, id, FIRST)!.insert(1, "0, ");
  exampleText(other, id, FIRST)!.insert(2, ", 2");
  patchExample(other, id, FIRST, { status: 203 });
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  assert.deepEqual(bodies(doc, id), ["[0, 1, 2]"]);
  assert.deepEqual(served(doc), [{ name: "OK", status: 203, headers: [["Content-Type", "application/json"], ["X-Total", "1"]], body: "[0, 1, 2]", base64: false, waitMs: 0 }]);
});

test("one saved before examples could be written in is read, served, and made into one that can", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pets", url: "/pets" });
  apiMaps(doc).nodes.get(id)!.set("example", saved("[]"));
  assert.deepEqual(bodies(doc, id), ["[]"]);
  assert.equal(served(doc)[0]?.body, "[]");
  assert.equal(exampleText(doc, id, FIRST), undefined);
  patchExample(doc, id, FIRST, { status: 201 });
  assert.equal(exampleText(doc, id, FIRST)?.toString(), "[]");
  assert.equal(readRequest(doc, id)?.examples[0]?.status, 201);
});

test("a file stays as it came, a copy has its own, and removing it leaves none", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Photo", url: "/photo", examples: [saved("AAAA", { bodyEncoding: "base64" })] });
  assert.equal(exampleText(doc, id, FIRST), undefined);
  assert.equal(served(doc)[0]?.base64, true);
  replaceExample(doc, id, FIRST, saved("{}"));
  const copy = duplicateRequest(doc, id)!;
  exampleText(doc, copy, FIRST)!.insert(1, '"a":1');
  assert.deepEqual(bodies(doc, id), ["{}"]);
  assert.deepEqual(bodies(doc, copy), ['{"a":1}']);
  removeExample(doc, id, FIRST);
  patchExample(doc, id, FIRST, { status: 500 });
  assert.deepEqual(bodies(doc, id), []);
});

test("a request has several, the first is sent until another is chosen, and a copy keeps them and the choice", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pet", url: "/pet" });
  addExample(doc, id, saved("good"));
  const missing = addExample(doc, id, saved("missing", { name: "No such pet", status: 404, waitMs: 2_000 }))!;
  const broken = addExample(doc, id, saved("broken", { status: 500 }))!;
  assert.deepEqual(bodies(doc, id), ["good", "missing", "broken"]);
  assert.equal(served(doc)[0]?.body, "good");
  sendExample(doc, id, missing);
  assert.deepEqual([served(doc)[0]?.name, served(doc)[0]?.waitMs, readRequest(doc, id)?.sentExample], ["No such pet", 2_000, missing]);
  const copy = readRequest(doc, duplicateRequest(doc, id)!)!;
  assert.deepEqual(copy.examples.map(({ body }) => body), ["good", "missing", "broken"]);
  assert.equal(copy.examples.find(({ key }) => key === copy.sentExample)?.body, "missing");
  // The one that's sent goes, and the first is sent again; then the first goes too.
  removeExample(doc, id, missing);
  assert.equal(served(doc)[0]?.body, "good");
  removeExample(doc, id, FIRST);
  assert.equal(served(doc)[0]?.body, "broken");
  addExample(doc, id, saved("another"));
  assert.deepEqual(bodies(doc, id), ["broken", "another"]);
  replaceExample(doc, id, broken, saved("mended", { status: 500 }));
  assert.deepEqual(bodies(doc, id), ["mended", "another"]);
});

test("two people who each add one keep both", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pet", url: "/pet", examples: [saved("good")] });
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  addExample(doc, id, saved("mine", { status: 404 }));
  addExample(other, id, saved("theirs", { status: 500 }));
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  assert.deepEqual(bodies(doc, id).sort(), ["good", "mine", "theirs"]);
  assert.deepEqual(bodies(doc, id), bodies(other, id));
});

test("there's an end to how many, and the next one is an error there isn't yet", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pet", url: "/pet" });
  const added = Array.from({ length: 25 }, () => addExample(doc, id, saved("x")));
  assert.equal(added.filter(Boolean).length, 20);
  assert.equal(nextExample([200]).status, 404);
  assert.equal(nextExample([200, 404]).status, 500);
  assert.equal(nextExample([404, 500, 401, 422, 403, 429]).status, 200);
  assert.equal(exampleName({ name: " Empty ", status: 200, statusText: "OK" }), "Empty");
  assert.equal(exampleName({ status: 404, statusText: "" }), "Not Found");
});

test("its type has a field of its own, beside the other headers' lines", () => {
  const headers: Array<[string, string]> = [["X-Total", "12"], ["content-type", "Text/CSV; charset=utf-8"], ["ETag", '"v:1"']];
  assert.equal(contentTypeOf(headers), "text/csv");
  assert.equal(contentTypeOf([]), "");
  assert.equal(headerLines(headers), 'X-Total: 12\nETag: "v:1"');
  assert.deepEqual(withContentType(headers, "application/json"), [["Content-Type", "application/json"], ["X-Total", "12"], ["ETag", '"v:1"']]);
  assert.deepEqual(withContentType(headers, ""), [["X-Total", "12"], ["ETag", '"v:1"']]);
  assert.deepEqual(parseHeaderLines('X-Total: 12\r\n\nno colon\n: nothing\nbad name: 1\nETag:"v:1"'), [["X-Total", "12"], ["ETag", '"v:1"']]);
});
