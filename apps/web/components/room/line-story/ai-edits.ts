"use client";

import type { AiEditNote } from "@codechatter/contracts";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type * as Y from "yjs";

import { AI_ORIGIN } from "../tools/ai/ai-edit";

/**
 * Tells collab which characters an AI wrote, when you accept its change: every such change is one
 * transaction with the AI's origin, so they're the ones this browser made in it. "Why is this
 * code here?" says so later, to everyone. Returns what stops it.
 */
export function noteAiEdits(doc: Y.Doc, provider: Pick<HocuspocusProvider, "sendStateless">): () => void {
  const onTransaction = (transaction: Y.Transaction) => {
    if (transaction.origin !== AI_ORIGIN || !transaction.local) return;
    const clock = transaction.beforeState.get(doc.clientID) ?? 0;
    const length = (transaction.afterState.get(doc.clientID) ?? 0) - clock;
    if (length > 0) provider.sendStateless(JSON.stringify({ type: "ai-edit", client: doc.clientID, clock, length } satisfies AiEditNote));
  };
  doc.on("afterTransaction", onTransaction);
  return () => doc.off("afterTransaction", onTransaction);
}
