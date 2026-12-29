/**
 * A room's pages, drawings, tasks and the rest as files, for the API (an organisation's export). Read from what's saved, a document at a time and none of them
 * opened for editing, so a room nobody is in stays as it was. Only the API's own token gets it, and only for the room it names.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { takeOutSubject, type TakenOutLine } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { roomDocName } from "@codechatter/workspace-model";
import { takeOut } from "@codechatter/workspace-model/take-out";
import type { Extension } from "@hocuspocus/server";
import { eq, inArray } from "drizzle-orm";
import { once } from "node:events";
import type { ServerResponse } from "node:http";
import * as Y from "yjs";

import { hasForwardingHeaders } from "./metrics.js";
import { loadInto } from "./persistence.js";

const PATH = /^\/internal\/rooms\/([A-Z0-9]{6})\/take-out$/;

async function send(handle: DbHandle, roomId: string, response: ServerResponse): Promise<void> {
  const gone = new AbortController();
  response.once("close", () => gone.abort());
  response.on("error", () => gone.abort());
  const write = async (line: TakenOutLine) => {
    if (!response.write(`${JSON.stringify(line)}\n`)) await once(response, "drain", { signal: gone.signal });
  };
  response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
  const [room] = await handle.db.select({ name: schema.rooms.name }).from(schema.rooms).where(eq(schema.rooms.id, roomId));
  const pieces = takeOut({
    ...(room && { name: room.name }),
    open: async (kind, id) => {
      const name = id ? roomDocName(roomId, kind as "page", id) : roomDocName(roomId, kind as "files");
      const doc = new Y.Doc();
      return (await loadInto(handle, doc, name)) ? doc : null;
    },
    names: async (ids) => {
      const people = ids.length ? await handle.db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, ids)) : [];
      return new Map(people.map(({ id, name }) => [id, name]));
    },
  });
  for await (const piece of pieces) {
    if (gone.signal.aborted) return;
    await write(piece);
  }
  await write({ done: true });
  response.end();
}

export function takeOutExtension(handle: DbHandle, secret: string): Extension {
  return {
    extensionName: "take-out",
    async onRequest({ request, response }) {
      const roomId = PATH.exec(request.url ?? "")?.[1];
      if (!roomId) return;
      const claims = verifyServiceToken(secret, /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1], "collab");
      if (request.method !== "GET" || hasForwardingHeaders(request) || claims?.sub !== takeOutSubject(roomId)) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found.\n");
      } else {
        await send(handle, roomId, response).catch((error: unknown) => {
          // Cut off without its last line, which is how the API knows.
          if (!response.destroyed) console.error("[collab] take-out failed", error);
          response.destroy();
        });
      }
      // As in metrics.ts: an empty rejection says that it's been answered.
      return Promise.reject();
    },
  };
}
