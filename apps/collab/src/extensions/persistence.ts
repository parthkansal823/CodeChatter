import { gunzipSync } from "node:zlib";

import { markedBlob } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { initDoc, isInitialised, parseDocName, templateFiles, type BlobRef } from "@codechatter/workspace-model";
import type { Extension, onChangePayload, onLoadDocumentPayload, onStoreDocumentPayload } from "@hocuspocus/server";
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import * as Y from "yjs";

import type { CollabContext } from "./access.js";
import { collabStoreFailures } from "./metrics.js";

/** Puts what's saved of a document into `doc`. False if nothing ever was. */
export async function loadInto({ db, vault }: DbHandle, doc: Y.Doc, docName: string): Promise<boolean> {
  const snap = await db.query.docSnapshots.findFirst({ where: eq(schema.docSnapshots.docName, docName) });
  if (snap) Y.applyUpdate(doc, vault.openBytes("doc", docName, snap.state));
  const rows = await db
    .select({ update: schema.docUpdates.update })
    .from(schema.docUpdates)
    .where(and(eq(schema.docUpdates.docName, docName), gt(schema.docUpdates.seq, snap?.seq ?? 0)))
    .orderBy(asc(schema.docUpdates.seq));
  for (const row of rows) Y.applyUpdate(doc, vault.openBytes("doc", docName, row.update));
  return Boolean(snap) || rows.length > 0;
}

/** The room's copy of its GitHub repository, whose binary files are there as markers (their bytes are in the object store already). */
function repositoryFiles(gzipped: Uint8Array): Array<{ path: string; content: string; blob?: BlobRef }> {
  const files = JSON.parse(gunzipSync(gzipped).toString("utf8")) as Array<{ path: string; content: string }>;
  return files.map(({ path, content }) => {
    const blob = markedBlob(content);
    return blob ? { path, content: "", blob } : { path, content };
  });
}

/** How long a database that didn't take something is left alone. */
const RETRY_MS = 2_000;

/**
 * Postgres persistence, as proven in spike S3b (ADR 0005):
 *  - onChange appends each locally originated update to doc_updates, buffered
 *    and flushed every 100 ms, or kept until the database takes them. Updates relayed from another instance carry
 *    origin {source:"redis"} and are logged by the instance they came from.
 *  - onStoreDocument appends whatever this replica holds beyond what it has
 *    persisted, so a crash of the originating instance loses nothing. What was
 *    typed here is in the log already, and isn't written again.
 *  - Snapshots are compacted from the log (never from a live replica) under an
 *    advisory lock, so a snapshot can't claim a seq whose update it lacks.
 *  - Everything written is sealed with the room's key, and opened as it's read
 *    (packages/db vault.ts). What can't be opened stops the document from
 *    loading, so nothing is ever seeded or saved over it.
 *  - A new room is seeded from its template, or the GitHub repository it was
 *    made from, exactly once, even when two instances load it at the same moment.
 */
export function persistenceExtension(handle: DbHandle, instance: string): Extension {
  const { db, vault } = handle;
  const pending = new Map<string, Array<{ update: Uint8Array; userId: string | null }>>();
  /** How far the database has each open document, as this replica knows it: what it loaded, and what it wrote since. */
  const persisted = new Map<string, Map<number, number>>();
  /** Those another replica sent something for since they were last saved: what it deleted can't be told from how far they go. */
  const relayed = new Set<string>();

  function wrote(docName: string, update: Uint8Array) {
    const known = persisted.get(docName);
    if (!known) return;
    const { from, to } = Y.parseUpdateMeta(update);
    for (const [client, end] of to) {
      const had = known.get(client) ?? 0;
      if ((from.get(client) ?? 0) <= had && end > had) known.set(client, end);
    }
  }

  /** Writes down what these documents have waiting. What the database doesn't take waits on, in its order, before what came meanwhile. */
  async function write(docNames: string[]) {
    const batch = docNames.flatMap((docName) => {
      const updates = pending.get(docName);
      return updates?.length ? [{ docName, updates }] : [];
    });
    if (!batch.length) return;
    for (const { docName } of batch) pending.delete(docName);
    try {
      await db.insert(schema.docUpdates).values(batch.flatMap(({ docName, updates }) =>
        updates.map(({ update, userId }) => ({ docName, origin: instance, userId, update: vault.sealBytes("doc", docName, update) })),
      ));
    } catch (error) {
      for (const { docName, updates } of batch) pending.set(docName, [...updates, ...(pending.get(docName) ?? [])]);
      throw error;
    }
    for (const { docName, updates } of batch) for (const { update } of updates) wrote(docName, update);
  }

  /** All of them at once; when that fails, each by itself, so that one document's trouble isn't everyone's. */
  async function flush() {
    const all = [...pending.keys()];
    if (all.length < 2) return write(all);
    await write(all).catch(async () => {
      const failed = (await Promise.allSettled(all.map((docName) => write([docName])))).find((one) => one.status === "rejected");
      if (failed) throw failed.reason;
    });
  }

  let retryAt = 0;
  const timer = setInterval(() => {
    if (Date.now() < retryAt) return;
    void flush().catch((e) => {
      retryAt = Date.now() + RETRY_MS;
      collabStoreFailures.inc();
      console.error("[collab] flush failed, and will be tried again", e);
    });
  }, 100);
  timer.unref();

  async function seedIfEmpty(doc: Y.Doc, docName: string) {
    const parsed = parseDocName(docName);
    if (!parsed) return;
    await db.transaction(async (tx) => {
      // One seeder per document across all instances.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${docName}))`);
      const existing = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.docUpdates).where(eq(schema.docUpdates.docName, docName));
      if ((existing[0]?.n ?? 0) > 0) {
        // Another instance seeded while we waited: load its work instead.
        const rows = await tx.select({ update: schema.docUpdates.update }).from(schema.docUpdates).where(eq(schema.docUpdates.docName, docName)).orderBy(asc(schema.docUpdates.seq));
        for (const row of rows) Y.applyUpdate(doc, vault.openBytes("doc", docName, row.update));
        return;
      }
      const room = await tx.query.rooms.findFirst({ where: eq(schema.rooms.id, parsed.roomId), columns: { templateId: true } });
      // A room made from a GitHub repository starts with its files instead of a template's.
      const repo = await tx.query.roomRepos.findFirst({ where: eq(schema.roomRepos.roomId, parsed.roomId), columns: { files: true } });
      // An interview's room starts with its question's files.
      const interview = repo ? null : await tx.query.interviews.findFirst({ where: eq(schema.interviews.roomId, parsed.roomId), columns: { question: true } });
      const files = interview ? vault.openJson("interview", parsed.roomId, interview.question).starterFiles : repo ? repositoryFiles(vault.openBytes("repository", parsed.roomId, repo.files)) : templateFiles(room?.templateId);
      const seeded = new Y.Doc();
      initDoc(seeded, room?.templateId ?? "blank", files);
      const update = Y.encodeStateAsUpdate(seeded);
      await tx.insert(schema.docUpdates).values({ docName, origin: `${instance}:seed`, update: vault.sealBytes("doc", docName, update) });
      Y.applyUpdate(doc, update);
    });
  }

  async function compact(docName: string) {
    await db.transaction(async (tx) => {
      const [{ locked } = { locked: false }] = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext(${`compact:${docName}`})) as locked`,
      );
      if (!locked) return;
      const [{ max } = { max: 0 }] = await tx
        .select({ max: sql<number>`coalesce(max(${schema.docUpdates.seq}), 0)::bigint` })
        .from(schema.docUpdates)
        .where(eq(schema.docUpdates.docName, docName));
      const snap = await tx.query.docSnapshots.findFirst({ where: eq(schema.docSnapshots.docName, docName) });
      if (Number(max) <= (snap?.seq ?? 0)) return;
      const doc = new Y.Doc();
      if (snap) Y.applyUpdate(doc, vault.openBytes("doc", docName, snap.state));
      const rows = await tx
        .select({ update: schema.docUpdates.update })
        .from(schema.docUpdates)
        .where(and(eq(schema.docUpdates.docName, docName), gt(schema.docUpdates.seq, snap?.seq ?? 0), lte(schema.docUpdates.seq, Number(max))))
        .orderBy(asc(schema.docUpdates.seq));
      for (const row of rows) Y.applyUpdate(doc, vault.openBytes("doc", docName, row.update));
      const state = vault.sealBytes("doc", docName, Y.encodeStateAsUpdate(doc));
      await tx
        .insert(schema.docSnapshots)
        .values({ docName, seq: Number(max), state })
        .onConflictDoUpdate({ target: schema.docSnapshots.docName, set: { seq: Number(max), state, updatedAt: new Date() } });
    });
  }

  async function isDeleted(docName: string): Promise<boolean> {
    const roomId = parseDocName(docName)?.roomId;
    if (!roomId) return false;
    return !(await db.query.rooms.findFirst({ where: eq(schema.rooms.id, roomId), columns: { id: true } }));
  }

  async function store({ documentName, document }: onStoreDocumentPayload) {
    await write([documentName]);
    // The room was deleted while this was open. Keep nothing: not this copy, and not what flush just wrote.
    if (await isDeleted(documentName)) {
      await db.delete(schema.docUpdates).where(eq(schema.docUpdates.docName, documentName));
      await db.delete(schema.docSnapshots).where(eq(schema.docSnapshots.docName, documentName));
      return;
    }
    const known = persisted.get(documentName);
    // Taken together: what's typed while this is being written is the next one's.
    const held = Y.decodeStateVector(Y.encodeStateVector(document));
    const theirs = relayed.delete(documentName);
    // Only what the edits above don't have: a difference holds everything ever deleted, so one at each save was half of what the log took.
    if (!known || theirs || [...held].some(([client, end]) => end > (known.get(client) ?? 0))) {
      const missing = known ? Y.encodeStateAsUpdate(document, Y.encodeStateVector(known)) : Y.encodeStateAsUpdate(document);
      try {
        // An empty diff encodes to 2 bytes (no structs, empty delete set).
        if (missing.length > 2) {
          await db.insert(schema.docUpdates).values({ docName: documentName, origin: `${instance}:store`, update: vault.sealBytes("doc", documentName, missing) });
        }
      } catch (error) {
        if (theirs) relayed.add(documentName);
        throw error;
      }
    }
    persisted.set(documentName, held);
    await compact(documentName);
  }

  return {
    extensionName: "pg-persistence",

    async onLoadDocument({ document, documentName }: onLoadDocumentPayload) {
      await loadInto(handle, document, documentName);
      // Only the files document is seeded from the room's template.
      if (parseDocName(documentName)?.kind === "files" && !isInitialised(document)) await seedIfEmpty(document, documentName);
      persisted.set(documentName, Y.decodeStateVector(Y.encodeStateVector(document)));
    },

    async onChange({ documentName, update, transactionOrigin, context }: onChangePayload<CollabContext>) {
      if (transactionOrigin && (transactionOrigin as { source?: string }).source === "redis") {
        relayed.add(documentName);
        return;
      }
      if (!pending.has(documentName)) pending.set(documentName, []);
      pending.get(documentName)!.push({ update, userId: context?.userId ?? null });
    },

    async onStoreDocument(payload: onStoreDocumentPayload) {
      try {
        await store(payload);
      } catch (error) {
        collabStoreFailures.inc();
        throw error;
      }
    },

    async afterUnloadDocument({ documentName }) {
      persisted.delete(documentName);
      relayed.delete(documentName);
    },

    async onDestroy() {
      clearInterval(timer);
      await flush();
    },
  };
}
