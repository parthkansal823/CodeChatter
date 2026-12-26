/** "Ask the AI" over the query editor: say what you want to know, and its query goes into the editor for you to read and run. */
"use client";

import type { DatabaseSchema } from "@codechatter/contracts";
import { Sparkles, Square, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { useRoom } from "@/components/room/room-context";
import { askOnce } from "@/components/room/tools/ai/ask-once";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { changesData, queryFrom, queryRequest } from "./ask-query";
import type { Connection } from "./connection";
import { ENGINES } from "./engines";

type Props = {
  connection: Connection;
  schema: DatabaseSchema | undefined;
  /** The query in the editor. */
  current: () => string;
  /** A query that failed, to mend: asked about at once. */
  fix: { query: string; error: string } | null;
  /** `instead`: the query this one takes the place of. */
  onQuery: (query: string, instead?: string) => void;
  onClose: () => void;
};

export function AskQuery({ connection, schema, current, fix, onQuery, onClose }: Props) {
  const { room } = useRoom();
  const [wish, setWish] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ why: string; risk: string | null } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = async (question: string, failed: Props["fix"]) => {
    abort.current?.abort();
    const mine = new AbortController();
    abort.current = mine;
    setAsking(true);
    setProblem(null);
    setSaid(null);
    try {
      const engine = { id: connection.engine, name: connection.dataFiles ? "DuckDB, over the project's data files" : ENGINES[connection.engine].name };
      const now = failed ?? { query: current(), error: null };
      const answer = await askOnce(room.id, queryRequest(question, engine, schema ?? { tables: [] }, connection.dataFiles, now), AbortSignal.any([mine.signal, AbortSignal.timeout(120_000)]), {
        refused: "The model declined to answer.",
        tooLong: "The model's answer was cut off. Try again.",
      });
      if (mine.signal.aborted) return;
      const found = queryFrom(answer);
      if (found?.query) {
        onQuery(found.query, failed?.query);
        setSaid({ why: found.why || "The query is in the editor.", risk: changesData(found.query) });
      } else setProblem(found?.why ?? "The AI didn't give a query that can be used. Try saying it another way.");
    } catch (e) {
      if (!mine.signal.aborted) setProblem(e instanceof DOMException && e.name === "TimeoutError" ? "The AI took too long. Try again." : e instanceof Error ? e.message : "Couldn't ask the AI. Try again.");
    } finally {
      if (abort.current === mine) setAsking(false);
    }
  };

  // "Fix with AI" opens this box with its question already asked: once for each failure, whatever changes around it.
  const askLatest = useRef(ask);
  useEffect(() => {
    askLatest.current = ask;
  });
  useEffect(() => {
    if (!fix) return;
    const soon = window.setTimeout(() => void askLatest.current("Mend this query.", fix), 0);
    return () => window.clearTimeout(soon);
  }, [fix]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wish.trim() && !asking) void ask(wish.trim(), null);
  };
  return (
    <section
      aria-label="Ask for a query"
      className="grid shrink-0 gap-1.5 border-b bg-panel p-2"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <form onSubmit={submit} className="flex items-center gap-2">
        <Sparkles aria-hidden className="size-4 shrink-0 text-brand" />
        <Input autoFocus={!fix} aria-label="What do you want to know?" placeholder="What do you want to know? For example: who ordered the most this month" value={wish} maxLength={1000} className="h-8" onChange={(e) => setWish(e.target.value)} />
        {asking ? (
          <Button
            key="stop"
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              abort.current?.abort();
              setAsking(false);
            }}
          >
            <Square /> Stop
          </Button>
        ) : (
          <Button key="ask" type="submit" size="sm" disabled={!wish.trim()}>
            Ask
          </Button>
        )}
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close asking" onClick={onClose}>
          <X />
        </Button>
      </form>
      <p role="status" className="pl-6 text-xs text-muted-foreground">
        {asking ? "Working out a query…" : said ? said.why : problem ? "" : "It's sent the names of your tables and columns and the query below, not the rows. You run what it writes."}
      </p>
      {problem && (
        <p role="alert" className="pl-6 text-xs text-muted-foreground">
          {problem}
        </p>
      )}
      {said?.risk && (
        <p role="alert" className="flex items-start gap-1.5 pl-6 text-xs">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning" /> {said.risk}
        </p>
      )}
    </section>
  );
}
