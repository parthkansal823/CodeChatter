/**
 * A page that was published to the web, for the API, which gives it to anyone with its link. Read from what's saved, so nothing is opened for editing. The
 * token is checked here, beside the page it's for: whatever is wrong, the answer is the same.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { PageLink, publishedSubject, type PublishedPage } from "@codechatter/contracts";
import type { DbHandle } from "@codechatter/db";
import { roomDocName } from "@codechatter/workspace-model";
import type { Extension } from "@hocuspocus/server";
import * as Y from "yjs";

import { hasForwardingHeaders } from "./metrics.js";
import { loadInto } from "./persistence.js";
import { publishedEntry, publishedPage } from "./published-page.js";

const PATH = /^\/internal\/rooms\/([^/]+)\/published\/([^/]+)\/([^/]+)$/;

async function read(handle: DbHandle, { roomId, pageId, token }: PageLink): Promise<PublishedPage | null> {
  const opened: Y.Doc[] = [];
  const open = async (name: string) => {
    const doc = new Y.Doc();
    opened.push(doc);
    return (await loadInto(handle, doc, name)) ? doc : null;
  };
  try {
    const index = await open(roomDocName(roomId, "pages"));
    const entry = index && publishedEntry(index, pageId, token);
    if (!entry) return null;
    // One with nothing written in it yet is an empty page.
    const page = (await open(roomDocName(roomId, "page", pageId))) ?? new Y.Doc();
    return await publishedPage(entry, page, index, () => open(roomDocName(roomId, "files")));
  } finally {
    for (const doc of opened) doc.destroy();
  }
}

export function publishedExtension(handle: DbHandle, secret: string): Extension {
  return {
    extensionName: "published",
    async onRequest({ request, response }) {
      const [, roomId, pageId, token] = PATH.exec(request.url ?? "") ?? [];
      if (!roomId) return;
      const link = PageLink.safeParse({ roomId, pageId, token });
      const claims = verifyServiceToken(secret, /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1], "collab");
      const allowed = request.method === "GET" && !hasForwardingHeaders(request) && link.success && claims?.sub === publishedSubject(link.data.roomId, link.data.pageId);
      try {
        const page = allowed ? await read(handle, link.data) : null;
        response.writeHead(page ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(page));
      } catch (error) {
        console.error("[collab] a published page couldn't be read", error);
        response.writeHead(500, { "Content-Type": "application/json" }).end("null");
      }
      // As in metrics.ts: an empty rejection says that it's been answered.
      return Promise.reject();
    },
  };
}
