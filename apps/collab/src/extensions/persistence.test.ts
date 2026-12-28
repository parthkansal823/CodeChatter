/** What people wrote waits for a database that's away, in its order, and one document's trouble isn't everyone's. */
import { Vault, type DbHandle } from "@codechatter/db";
import type { onChangePayload, onStoreDocumentPayload } from "@hocuspocus/server";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import * as Y from "yjs";

import { persistenceExtension } from "./persistence.js";

type Row = { docName: string; update: Uint8Array };

/** A database that keeps what it's given, and refuses what `refuses` says. */
function database(refuses: (rows: Row[]) => boolean) {
  const kept: Row[] = [];
  const db = {
    insert: () => ({ values: async (given: Row | Row[]) => { const rows = [given].flat(); if (refuses(rows)) throw new Error("the database is away"); kept.push(...rows); } }),
    // The room is there, and nothing is due to be compacted.
    query: { rooms: { findFirst: async () => ({ id: "ROOM01" }) }, docSnapshots: { findFirst: async () => undefined } },
    transaction: async () => undefined,
    select: () => ({ from: () => ({ where: async () => [{ n: 0, max: 0 }] }) }),
  };
  return { kept, handle: { db, vault: new Vault("") } as unknown as DbHandle };
}
/** What the document would be, from what's kept. */
const read = (rows: Row[], docName: string) => {
  const doc = new Y.Doc();
  for (const row of rows) if (row.docName === docName) Y.applyUpdate(doc, new Uint8Array(row.update));
  return doc.getText("t").toString();
};
function open(extension: ReturnType<typeof persistenceExtension>, documentName: string) {
  const doc = new Y.Doc();
  doc.on("update", (update: Uint8Array) => void extension.onChange!({ documentName, update, transactionOrigin: null, context: { userId: "u" } } as unknown as onChangePayload));
  return { doc, write: (text: string) => doc.getText("t").insert(doc.getText("t").length, text) };
}

test("what's typed while the database is away is written down once it's back, without another change", async () => {
  let away = true;
  const { kept, handle } = database(() => away);
  const extension = persistenceExtension(handle, "one");
  const quiet = console.error;
  console.error = () => {};
  try {
    const { write } = open(extension, "room:ROOM01:files");
    write("a");
    await sleep(250);
    write("b");
    await sleep(250);
    assert.equal(kept.length, 0);
    away = false;
    write("c");
    await sleep(2_300);
    assert.equal(read(kept, "room:ROOM01:files"), "abc");
    assert.equal(kept.length, 3, "each once");
  } finally {
    console.error = quiet;
    await extension.onDestroy!({} as never);
  }
});

test("a document the database won't take doesn't hold up the others", async () => {
  const { kept, handle } = database((rows) => rows.some(({ docName }) => docName === "room:BAD001:files"));
  const extension = persistenceExtension(handle, "one");
  const quiet = console.error;
  console.error = () => {};
  try {
    open(extension, "room:BAD001:files").write("x");
    open(extension, "room:ROOM01:files").write("y");
    await sleep(300);
    assert.equal(read(kept, "room:ROOM01:files"), "y");
    assert.equal(kept.length, 1);
  } finally {
    console.error = quiet;
    await extension.onDestroy!({} as never).catch(() => {});
  }
});

test("what's typed while a document is being saved isn't taken for saved", async () => {
  let slow: (() => void) | null = null;
  const { kept, handle } = database(() => false);
  const inner = handle.db.insert.bind(handle.db);
  Object.assign(handle.db, { insert: () => ({ values: async (rows: Row[]) => { if (slow) await new Promise<void>((resolve) => { const go = slow!; slow = null; go(); setTimeout(resolve, 50); }); return (inner as unknown as () => { values(rows: Row[]): Promise<void> })().values(rows); } }) });
  const extension = persistenceExtension(handle, "one");
  try {
    const documentName = "room:ROOM01:files";
    // Straight into the document, as from another replica that then went away: only saving it can keep it.
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "one");
    const saving = new Promise<void>((resolve) => (slow = resolve));
    const first = extension.onStoreDocument!({ documentName, document: doc } as unknown as onStoreDocumentPayload);
    await saving;
    doc.getText("t").insert(3, " two");
    await first;
    await extension.onStoreDocument!({ documentName, document: doc } as unknown as onStoreDocumentPayload);
    assert.equal(read(kept, documentName), "one two");
  } finally {
    await extension.onDestroy!({} as never);
  }
});
