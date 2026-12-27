/** What the AI wasn't shown (apps/api/src/ai/secret-shield.ts): the line under an answer that says so, and putting a file's own secrets back in what the AI wrote for it. */
"use client";

import { HIDDEN_PREFIX, REMOVED_SECRET, type AiRestored, type AiRestoreInput } from "@codechatter/contracts";
import { ShieldCheck } from "lucide-react";

import { problemDetail } from "./use-ai-chat";

export type Hidden = { count: number; names: string[] };

export const hiddenLine = ({ count }: Pick<Hidden, "count">) => `${count} ${count === 1 ? "secret" : "secrets"} kept from the AI`;

export function HiddenSecrets({ hidden }: { hidden: Hidden }) {
  return (
    <details className="mt-1 text-2xs text-muted-foreground">
      <summary className="flex min-h-6 w-fit cursor-pointer items-center gap-1 rounded-sm">
        <ShieldCheck aria-hidden className="size-3 text-success" /> {hiddenLine(hidden)}
      </summary>
      <p className="leading-relaxed">
        It saw a mark such as <span className="font-mono">{HIDDEN_PREFIX}…</span> in place of: <span className="font-mono break-words">{hidden.names.join(", ")}</span>
      </p>
    </details>
  );
}

const NOT_ITS_PLACE = "The AI put a hidden secret where that file didn't have one, so nothing was changed. Ask it to read the value from an environment variable by its name.";

/** The AI's text for a file that says `current` now, ready to go in; or why it can't. */
export async function withSecrets(roomId: string, path: string, current: string, text: string): Promise<{ text: string; problem?: never } | { problem: string }> {
  if (!text.includes(HIDDEN_PREFIX) && !text.includes(REMOVED_SECRET)) return { text };
  try {
    const response = await fetch(`/api/rooms/${roomId}/ai/restore`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, current, text } satisfies AiRestoreInput),
    });
    if (!response.ok) return { problem: await problemDetail(response) };
    const restored = (await response.json()) as AiRestored;
    return restored.left.length > 0 ? { problem: NOT_ITS_PLACE } : { text: restored.text };
  } catch {
    return { problem: "The file's secrets couldn't be put back in the AI's version, so nothing was changed. Check your connection and try again." };
  }
}
