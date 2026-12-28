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

export function pagePublishingExtension(redis: Pick<Redis, "rpush" | "ltrim">): Extension {
  return {
    extensionName: "page-publishing",
    async afterLoadDocument({ documentName, document }) {
      const parsed = parseDocName(documentName);
      if (parsed?.kind !== "pages") return;
      const stop = watchPublishing(document, ({ id, title, on }, by) => {
        const event: RoomAudit = { room: parsed.roomId, action: on ? "page.publish" : "page.unpublish", by, data: { page: id, title: title.slice(0, 200) } };
        void redis.rpush(ROOM_AUDIT_QUEUE, JSON.stringify(event)).then(() => redis.ltrim(ROOM_AUDIT_QUEUE, -MOST_QUEUED, -1)).catch((error: unknown) => console.warn(`[collab] publishing wasn't queued: ${String(error)}`));
      });
      document.on("destroy", stop);
    },
  };
}
