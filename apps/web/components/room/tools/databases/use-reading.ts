/** Reading a table's text so its rows can be found by meaning (meaning.ts): how far it is, what went wrong, and stopping it. */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "@/lib/api";

import { readAll, type Reading, type Round } from "./meaning";

/** Reading a table's text for as long as the table is on screen. `onRound`: its columns or rows have changed. */
export function useReading(round: Round | null, onRound: () => void | Promise<unknown>) {
  const [now, setNow] = useState<Reading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const stop = useCallback(() => running.current?.abort(), []);
  /** Resolves to how many rows were read, or null if it was stopped or failed. */
  const start = async (column: string, again = false): Promise<number | null> => {
    if (!round) return null;
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setProblem(null);
    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, ms);
        mine.signal.addEventListener("abort", () => (window.clearTimeout(timer), resolve()), { once: true });
      });
    try {
      const read = await readAll(round, column, again, mine.signal, (next) => running.current === mine && setNow(next), pause);
      return mine.signal.aborted ? null : read;
    } catch (error) {
      if (!mine.signal.aborted) setProblem(error instanceof ApiError ? error.detail : error instanceof Error && !(error instanceof TypeError) ? error.message : "Couldn't reach the database.");
      return null;
    } finally {
      if (running.current === mine) {
        // Until the new column is known, it isn't done: the search would offer to make it again.
        if (mine.signal.aborted) setNow(null);
        await onRound();
        if (running.current === mine) setNow(null);
      }
    }
  };
  return { now, problem, start, stop };
}
