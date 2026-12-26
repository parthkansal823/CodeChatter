/** The conversation with Werk in this room: one run at a time, streamed from the sandbox, kept while the room is open. */
"use client";

import type { WerkEvent, WerkInput, WerkMode } from "@codechatter/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";

import { checkpointBeforeAi } from "@/components/room/history/checkpoints";
import { useRoom } from "@/components/room/room-context";

import { applyEvent, earlierOf, newTurn, stopTurn, type WerkTurn } from "./turns";

/** The conversation so far, by room, so that looking at another panel doesn't lose it. */
const kept = new Map<string, WerkTurn[]>();

async function refusal(response: Response): Promise<string> {
  if (response.status === 401) return "Your session ended. Sign in again.";
  try {
    const problem = (await response.json()) as { detail?: string; errors?: Array<{ message?: string }> };
    return problem.errors?.[0]?.message ?? problem.detail ?? `Werk couldn't start (${response.status}).`;
  } catch {
    return `Werk couldn't start (${response.status}).`;
  }
}

const stateVectorOf = (doc: Y.Doc) => {
  let binary = "";
  for (const byte of Y.encodeStateVector(doc)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** Closing the panel stops Werk: nobody would see what it does next. */
export function useWerk() {
  const { room, doc, provider } = useRoom();
  const queryClient = useQueryClient();
  const [turns, setTurns] = useState<WerkTurn[]>(() => kept.get(room.id) ?? []);
  const controller = useRef<AbortController | null>(null);
  const latest = useRef(turns);

  const update = useCallback(
    (change: (turns: WerkTurn[]) => WerkTurn[]) => {
      latest.current = change(latest.current);
      kept.set(room.id, latest.current);
      setTurns(latest.current);
    },
    [room.id],
  );

  useEffect(() => () => controller.current?.abort(), []);

  const stop = useCallback(() => controller.current?.abort(), []);
  const clear = useCallback(() => {
    if (!controller.current) update(() => []);
  }, [update]);

  const start = useCallback(
    async (task: string, mode: WerkMode) => {
      if (controller.current) return;
      const abort = new AbortController();
      controller.current = abort;
      const earlier = earlierOf(latest.current);
      const id = crypto.randomUUID();
      update((all) => [...all, newTurn(id, task, mode)]);
      const patch = (change: (turn: WerkTurn) => WerkTurn) => update((all) => all.map((turn) => (turn.id === id ? change(turn) : turn)));
      try {
        // So that History can put the files back as they were.
        if (mode === "change") await checkpointBeforeAi(provider, room.id, `Before Werk: ${task}`);
        const response = await fetch(`/api/rooms/${room.id}/werk`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/x-ndjson" },
          body: JSON.stringify({ task, mode, earlier, stateVector: stateVectorOf(doc) } satisfies WerkInput),
          signal: abort.signal,
        });
        if (!response.ok || !response.body) {
          const message = await refusal(response);
          return patch((turn) => applyEvent(turn, { type: "error", message }));
        }
        let ended = false;
        let buffer = "";
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          const events = lines.filter((line) => line.trim()).map((line) => JSON.parse(line) as WerkEvent);
          ended ||= events.some((event) => event.type === "done" || event.type === "error");
          if (events.some((event) => event.type !== "beat")) patch((turn) => events.reduce(applyEvent, turn));
        }
        if (!ended) patch((turn) => applyEvent(turn, { type: "error", message: "The connection dropped before Werk finished. Changes it had made are in the files." }));
      } catch {
        patch((turn) => (abort.signal.aborted ? stopTurn(turn) : applyEvent(turn, { type: "error", message: "Couldn't reach the server. Check your connection and try again." })));
      } finally {
        controller.current = null;
        void queryClient.invalidateQueries({ queryKey: ["ai-usage"] });
      }
    },
    [doc, provider, queryClient, room.id, update],
  );

  return { turns, busy: turns.at(-1)?.state === "working", start, stop, clear };
}
