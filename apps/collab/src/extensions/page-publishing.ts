/**
 * Pages put on the web or taken back, for the organisation's log. A page is published by writing in the room's live document, which only collab sees, so
 * it's noticed here, whatever wrote it, and queued for the API (api: security/room-watch.service.ts). Only a person's own connection to this instance counts,
 * as in automation-events.ts.
 */
import { ROOM_AUDIT_QUEUE, type RoomAudit } from "@codechatter/contracts";
import { parseDocName } from "@codechatter/workspace-model";
import { getPage, pagesMap, titleOf } from "@codechatter/workspace-model/docs/pages-model";
import type { Extension } from "@hocuspocus/server";
import type { Redis } from "ioredis";
import type * as Y from "yjs";

import { personOf } from "./automation-events.js";

const MOST_QUEUED = 1000;

/** Calls back when a person publishes a page or takes it back; returns how to stop. */
export function watchPublishing(doc: Y.Doc, onChange: (page: { id: string; title: string; on: boolean }, by: string) => void): () => void {
  const read = () => new Set([...pagesMap(doc).keys()].filter((id) => Boolean(getPage(doc, id)?.publishToken)));
  let before = read();
  const after = (transaction: Y.Transaction) => {
    if (transaction.changed.size === 0) return;
    const who = personOf(transaction.origin);
    const now = read();
    if (who) {
      for (const id of new Set([...now, ...before])) {
        const page = now.has(id) === before.has(id) ? null : getPage(doc, id);
        if (page) onChange({ id, title: titleOf(page), on: now.has(id) }, who.id);
      }
    }
    before = now;
  };
  doc.on("afterTransaction", after);
  return () => doc.off("afterTransaction", after);
}

/** The queue is everybody's and has an end, so nobody who turns something on and off all day pushes other rooms' events out of it. */
const MOST_A_MINUTE = 30;
let minute = 0;
const queued = new Map<string, number>();
export function mayQueue(room: string, now = Date.now()): boolean {
  if (Math.floor(now / 60_000) !== minute) queued.clear();
  minute = Math.floor(now / 60_000);
  const count = (queued.get(room) ?? 0) + 1;
  queued.set(room, count);
  return count <= MOST_A_MINUTE;
}

/** For the organisation's log, which the API writes. */
export function queueRoomAudit(redis: Pick<Redis, "rpush" | "ltrim">, event: RoomAudit): void {
  if (!mayQueue(event.room)) return;
  void redis.rpush(ROOM_AUDIT_QUEUE, JSON.stringify(event)).then(() => redis.ltrim(ROOM_AUDIT_QUEUE, -MOST_QUEUED, -1)).catch((error: unknown) => console.warn(`[collab] ${event.action} wasn't queued: ${String(error)}`));
}

export function pagePublishingExtension(redis: Pick<Redis, "rpush" | "ltrim">): Extension {
  return {
    extensionName: "page-publishing",
    async afterLoadDocument({ documentName, document }) {
      const parsed = parseDocName(documentName);
      if (parsed?.kind !== "pages") return;
      const stop = watchPublishing(document, ({ id, title, on }, by) => {
        queueRoomAudit(redis, { room: parsed.roomId, action: on ? "page.publish" : "page.unpublish", by, data: { page: id, title: title.slice(0, 200) } });
      });
      document.on("destroy", stop);
    },
  };
}
