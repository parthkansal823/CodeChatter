/** An example response as it's written, edited together and served. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { mockRoutesOf } from "@codechatter/workspace-model/api-mock";
import * as Y from "yjs";

import { contentTypeOf, headerLines, parseHeaderLines, withContentType } from "./example";
import { apiMaps, createRequest, duplicateRequest, exampleText, patchExample, readRequest, setExample, type SavedExample } from "./model";

const saved = (body: string, more: Partial<SavedExample> = {}): SavedExample => ({ status: 200, statusText: "OK", headers: [["Content-Type", "application/json; charset=utf-8"]], body, bodyEncoding: "text", savedAt: 1, savedBy: "Ana", ...more });
const served = (doc: Y.Doc) => mockRoutesOf(doc).map(({ example }) => example);

test("two people can write in an example at once, and the mock server has it", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pets", url: "{{baseUrl}}/pets" });
  setExample(doc, id, saved("[1]", { headers: [["Content-Type", "application/json"], ["Set-Cookie", "sid=1"], ["X-Total", "1"]] }));
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  exampleText(doc, id)!.insert(1, "0, ");
  exampleText(other, id)!.insert(2, ", 2");
  patchExample(other, id, { status: 203 });
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  assert.equal(readRequest(doc, id)?.example?.body, "[0, 1, 2]");
  assert.deepEqual(served(doc), [{ status: 203, headers: [["Content-Type", "application/json"], ["X-Total", "1"]], body: "[0, 1, 2]", base64: false }]);
});

test("one saved before examples could be written in is read, served, and made into one that can", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Pets", url: "/pets" });
  apiMaps(doc).nodes.get(id)!.set("example", saved("[]"));
  assert.equal(readRequest(doc, id)?.example?.body, "[]");
  assert.equal(served(doc)[0]?.body, "[]");
  assert.equal(exampleText(doc, id), undefined);
  patchExample(doc, id, { status: 201 });
  assert.equal(exampleText(doc, id)?.toString(), "[]");
  assert.equal(readRequest(doc, id)?.example?.status, 201);
});

test("a file stays as it came, a copy has its own, and removing it leaves none", () => {
  const doc = new Y.Doc();
  const id = createRequest(doc, { name: "Photo", url: "/photo", example: saved("AAAA", { bodyEncoding: "base64" }) });
  assert.equal(exampleText(doc, id), undefined);
  assert.equal(served(doc)[0]?.base64, true);
  setExample(doc, id, saved("{}"));
  const copy = duplicateRequest(doc, id)!;
  exampleText(doc, copy)!.insert(1, '"a":1');
  assert.equal(readRequest(doc, id)?.example?.body, "{}");
  assert.equal(readRequest(doc, copy)?.example?.body, '{"a":1}');
  setExample(doc, id, null);
  patchExample(doc, id, { status: 500 });
  assert.equal(readRequest(doc, id)?.example, null);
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
