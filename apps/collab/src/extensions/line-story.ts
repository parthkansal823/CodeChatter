import { AiEditNote, can, LineStoryRequest, type LineStory, type LineStoryReply } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { parseDocName } from "@codechatter/workspace-model";
import type { Extension, onStatelessPayload } from "@hocuspocus/server";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import type { CollabContext } from "./access.js";
import { Authorship, CHAT_AROUND, chatAround, chatOnce, momentsOf, type Moment } from "./authorship.js";

const PAGE = 500;
/** Edits are read again from this long before the last one seen: another instance's may be saved out of turn. */
const OVERLAP_MS = 10_000;
/** A message is cut to this. */
const MESSAGE = 280;
/** Chat is looked through this much at a time, and no further back than this. */
const CHAT_PAGE = 500;
const CHAT_READ = 5_000;
const DAY = 86_400_000;

/**
 * "Why is this code here?" (contracts/line-story.ts): a browser asks about some characters of a
 * file over the files document's connection, and that connection gets their story: who wrote
 * them and when, from the saved edits (doc_updates), with the chat around then, the checkpoint
 * from before, and the commit after. Anyone who can see the room may ask; in an interview's
 * room, only its interviewers: their own edits and talk are in there, and once it's over its
 * candidate looks on like any viewer.
 * Which of it an AI wrote, the browser that accepts its change says at the time (ai_edits).
 * Who made what is kept in memory while the document is open, and only new edits are read.
 */
export function lineStoryExtension(handle: DbHandle): Extension {
  const { db, vault } = handle;
  const { aiEdits, auditEvents, checkpoints, docUpdates, messages, user } = schema;
  const open = new Set<string>();
  const known = new Map<string, Authorship>();
  const reading = new Map<string, Promise<unknown>>();
  const asking = new WeakSet<object>();

  /** Everything saved by now. Asks take turns, so each reads after its own browser's edits were sent. */
  function authorship(docName: string): Promise<Authorship> {
    const read = (reading.get(docName) ?? Promise.resolve()).then(() => readNew(docName));
    const settled = read.catch(() => {}).finally(() => {
      if (reading.get(docName) === settled) reading.delete(docName);
    });
    reading.set(docName, settled);
    return read;
  }

  async function readNew(docName: string): Promise<Authorship> {
    const index = known.get(docName) ?? new Authorship();
    let after = 0;
    if (index.lastSeq) {
      const [row] = await db
        .select({ seq: sql<string | null>`min(${docUpdates.seq})` })
        .from(docUpdates)
        .where(and(eq(docUpdates.docName, docName), gte(docUpdates.ts, new Date(index.lastAt - OVERLAP_MS))));
      after = row?.seq ? Number(row.seq) - 1 : index.lastSeq;
    }
    for (;;) {
      const rows = await db
        .select({ seq: docUpdates.seq, ts: docUpdates.ts, userId: docUpdates.userId, origin: docUpdates.origin, update: docUpdates.update })
        .from(docUpdates)
        .where(and(eq(docUpdates.docName, docName), gt(docUpdates.seq, after)))
        .orderBy(asc(docUpdates.seq))
        .limit(PAGE);
      for (const row of rows) index.add({ seq: row.seq, at: row.ts.getTime(), userId: row.userId, origin: row.origin, update: vault.openBytes("doc", docName, row.update) });
      if (rows.length < PAGE) break;
      after = rows.at(-1)!.seq;
    }
    if (open.has(docName)) known.set(docName, index);
    return index;
  }

  async function tell(docName: string, roomId: string, asked: LineStoryRequest & { words: string[] }): Promise<LineStory> {
    let found = (await authorship(docName)).find(asked.ranges);
    // Edits are saved a tenth of a second after they're made.
    for (let i = 0; found.missing && i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      found = (await authorship(docName)).find(asked.ranges);
    }
    const ai = await db
      .select({ userId: aiEdits.userId, client: aiEdits.client, clock: aiEdits.clock, length: aiEdits.length })
      .from(aiEdits)
      .where(and(eq(aiEdits.roomId, roomId), inArray(aiEdits.client, [...new Set(asked.ranges.map(([client]) => client))])));
    const { moments, omitted } = momentsOf(found.pieces, ai);
    const ids = [...new Set(moments.flatMap((moment) => moment.userId ?? []))];
    const people = new Map((ids.length ? await db.select({ id: user.id, name: user.name, image: user.image }).from(user).where(inArray(user.id, ids)) : []).map((one) => [one.id, one]));
    const told: LineStory["moments"] = [];
    for (const moment of moments) {
      told.push({
        kind: moment.kind,
        by: people.get(moment.userId ?? "") ?? null,
        from: moment.from,
        to: moment.to,
        withAi: moment.withAi,
        wrote: moment.wrote,
        // What was there from the start has nothing before it, and nobody was talking yet.
        before: moment.kind === "start" ? null : await checkpointBefore(docName, roomId, moment),
        chat: moment.kind === "start" ? [] : await chatOf(roomId, moment, asked.words),
      });
    }
    const chat = chatOnce(told);
    told.forEach((moment, index) => (moment.chat = chat[index]!));
    return { moments: told, omitted, commit: moments.length ? await commitAfter(roomId, Math.max(...moments.map((moment) => moment.to))) : null };
  }

  /** An AI's change someone accepted: only from a connection that can edit the files, as the change itself. */
  async function noteAiEdit(roomId: string, userId: string, message: unknown): Promise<void> {
    const note = AiEditNote.safeParse(message);
    if (!note.success) return;
    const { client, clock, length } = note.data;
    await db.insert(aiEdits).values({ roomId, userId, client, clock, length });
  }

  async function mayAsk(roomId: string, context: CollabContext): Promise<boolean> {
    if (!context.userId) return false;
    if (can(context.role, "interview.rubric")) return true;
    const room = await db.query.rooms.findFirst({ where: eq(schema.rooms.id, roomId), columns: { kind: true } });
    return room?.kind === "workspace";
  }

  async function checkpointBefore(docName: string, roomId: string, moment: Moment) {
    const [row] = await db
      .select({ id: checkpoints.id, kind: checkpoints.kind, label: checkpoints.label, at: checkpoints.createdAt })
      .from(checkpoints)
      .where(and(eq(checkpoints.roomId, roomId), eq(checkpoints.docName, docName), lt(checkpoints.seq, moment.seq), lt(checkpoints.createdAt, new Date(moment.from))))
      .orderBy(desc(checkpoints.createdAt))
      .limit(1);
    return row ? { ...row, at: row.at.getTime() } : null;
  }

  async function chatOf(roomId: string, moment: Moment, words: string[]) {
    const between = async (from: string, to: string, limit: number) => {
      const rows = await db
        .select({ id: messages.id, by: user.name, at: messages.createdAt, text: messages.body })
        .from(messages)
        .leftJoin(user, eq(messages.userId, user.id))
        .where(
          and(
            eq(messages.roomId, roomId),
            gte(messages.id, from),
            lt(messages.id, to),
            inArray(messages.kind, ["text", "code"]),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.id))
        .limit(limit);
      return rows.map((row) => ({ ...row, text: vault.readText("chat", roomId, row.text, "") }));
    };
    /** Messages naming one of the words, newest first. They're sealed, so they're read here rather than searched by the database. */
    const naming = async (from: string, to: string) => {
      const found: Awaited<ReturnType<typeof between>> = [];
      const wanted = words.map((word) => word.toLowerCase());
      let before = to;
      for (let read = 0; read < CHAT_READ && found.length < 50; read += CHAT_PAGE) {
        const page = await between(from, before, CHAT_PAGE);
        found.push(...page.filter((one) => wanted.some((word) => one.text.toLowerCase().includes(word))));
        if (page.length < CHAT_PAGE) break;
        before = page.at(-1)!.id;
      }
      return found.slice(0, 50);
    };
    const start = idAt(moment.from - CHAT_AROUND.before);
    const [near, earlier] = await Promise.all([
      between(start, idAt(moment.to + CHAT_AROUND.after), 300),
      words.length ? naming(idAt(moment.from - CHAT_AROUND.days * DAY), start) : [],
    ]);
    const said = [...near, ...earlier].map((one) => ({ id: one.id, by: one.by ?? "Someone", at: one.at.getTime(), text: one.text }));
    return chatAround(said, moment, words).map((one) => ({ ...one, text: one.text.length > MESSAGE ? `${one.text.slice(0, MESSAGE)}…` : one.text }));
  }

  async function commitAfter(roomId: string, at: number): Promise<LineStory["commit"]> {
    const [row] = await db
      .select({ by: user.name, at: auditEvents.createdAt, data: auditEvents.data })
      .from(auditEvents)
      .leftJoin(user, eq(auditEvents.actorId, user.id))
      .where(and(eq(auditEvents.targetId, roomId), eq(auditEvents.targetType, "room"), eq(auditEvents.action, "repo.commit"), gt(auditEvents.createdAt, new Date(at))))
      .orderBy(asc(auditEvents.createdAt))
      .limit(1);
    const { branch, commit } = row?.data ?? {};
    return row && typeof branch === "string" && typeof commit === "string" ? { by: row.by, at: row.at.getTime(), branch, commit } : null;
  }

  return {
    extensionName: "line-story",

    async afterLoadDocument({ documentName }) {
      open.add(documentName);
    },

    async afterUnloadDocument({ documentName }) {
      open.delete(documentName);
      known.delete(documentName);
    },

    async onStateless({ connection, documentName, payload }: onStatelessPayload) {
      let message: unknown;
      try {
        message = JSON.parse(payload);
      } catch {
        return;
      }
      const type = (message as { type?: unknown })?.type;
      if (type !== "line-story" && type !== "ai-edit") return;
      const room = parseDocName(documentName);
      const context = connection.context as CollabContext;
      if (type === "ai-edit") {
        if (room?.kind === "files" && context.userId && !connection.readOnly)
          await noteAiEdit(room.roomId, context.userId, message).catch((error) => console.error(`[collab] noting an AI's change in ${documentName} failed`, error));
        return;
      }
      const parsed = LineStoryRequest.safeParse(message);
      const request = parsed.success ? parsed.data.request : String((message as { request?: unknown }).request ?? "").slice(0, 64);
      const reply = (answer: { ok: true; story: LineStory } | { ok: false; error: string; busy?: true }) =>
        connection.sendStateless(JSON.stringify({ type: "line-story", request, ...answer } satisfies LineStoryReply));
      if (!parsed.success) return reply({ ok: false, error: "That isn't a question about some lines." });
      if (!room || room.kind !== "files") return reply({ ok: false, error: "Only the room's files have this." });
      if (asking.has(connection)) return reply({ ok: false, busy: true, error: "Still looking into the last one. Try again in a moment." });
      asking.add(connection);
      try {
        if (!(await mayAsk(room.roomId, context))) return reply({ ok: false, error: "In an interview's room, only its interviewers can ask this." });
        reply({ ok: true, story: await tell(documentName, room.roomId, parsed.data) });
      } catch (error) {
        console.error(`[collab] line story in ${documentName} failed`, error);
        reply({ ok: false, error: "The history couldn't be read. Try again." });
      } finally {
        asking.delete(connection);
      }
    },
  };
}

/** The first id the database could give a row at this time (ids are UUIDv7, which start with the time), so the index on ids finds messages by when they were sent. */
function idAt(ms: number): string {
  const hex = Math.max(0, Math.floor(ms)).toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000000000`;
}
