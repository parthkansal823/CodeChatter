/** Noticing that a page was published. In the app: apps/api/test/security-events.e2e.mjs. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPage, setPublished, updatePage } from "@codechatter/workspace-model/docs/pages-model";
import * as Y from "yjs";

import { mayQueue, watchPublishing } from "./page-publishing.js";

const ana = { source: "connection", connection: { context: { userId: "ana", name: "Ana" } } };

it("takes so many events of one room in a minute, and other rooms' all the same", () => {
  const now = 1_800_000_000_000;
  const taken = Array.from({ length: 40 }, () => mayQueue("BUSY22", now)).filter(Boolean).length;
  assert.equal(taken, 30);
  assert.equal(mayQueue("CALM22", now), true);
  assert.equal(mayQueue("BUSY22", now + 60_000), true);
});

describe("noticing published pages", () => {
  it("says who, and which way, once", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { title: "Plan" } as never);
    const said: string[] = [];
    const stop = watchPublishing(doc, (page, by) => said.push(`${by} ${page.on ? "published" : "took back"} ${page.title}`));
    doc.transact(() => setPublished(doc, id, true), ana);
    doc.transact(() => updatePage(doc, id, { title: "Our plan" }), ana);
    doc.transact(() => setPublished(doc, id, false), ana);
    assert.deepEqual(said, ["ana published Plan", "ana took back Our plan"]);
    stop();
    doc.transact(() => setPublished(doc, id, true), ana);
    assert.equal(said.length, 2);
  });

  it("leaves out what no person's connection here did, and doesn't lay it on the next person", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { title: "Plan" } as never);
    const said: string[] = [];
    watchPublishing(doc, (_page, by) => said.push(by));
    setPublished(doc, id, true);
    doc.transact(() => updatePage(doc, id, { title: "New" }), ana);
    assert.deepEqual(said, []);
  });
});
