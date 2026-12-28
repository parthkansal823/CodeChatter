/** "Search by meaning" over a PostgreSQL table's rows: what to look for, or, the first time, which text to read, with how far that is. */
"use client";

import type { AiPromptModels, TableColumn } from "@codechatter/contracts";
import { useQuery } from "@tanstack/react-query";
import { TextSearch, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { useRoom } from "@/components/room/room-context";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, api } from "@/lib/api";

import { likelyText, textBehind, unreadColumns, vectorColumns, type Reading } from "./meaning";

export type Near = { column: string; text: string };
const inFull = new Intl.NumberFormat("en");

type Props = {
  columns: TableColumn[];
  near: Near | null;
  reading: Reading | null;
  problem: string | null;
  /** May add the column the numbers go in. */
  canPrepare: boolean;
  onNear: (near: Near | null) => void;
  onRead: (column: string) => void;
  onStop: () => void;
};

export function MeaningSearch({ columns, near, reading, problem, canPrepare, onNear, onRead, onStop }: Props) {
  const { room } = useRoom();
  const status = useAiStatus();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const models = useQuery({ queryKey: ["ai-prompt-models", room.id], queryFn: () => api<AiPromptModels>(`/api/rooms/${room.id}/ai/models`), staleTime: 30_000, enabled: open && status.data?.configured === true });

  const ready = vectorColumns(columns);
  const unread = unreadColumns(columns);
  const off = status.data && !status.data.configured ? (status.data.problem ?? "AI isn't set up on this server.") : models.isError ? (models.error instanceof ApiError ? models.error.detail : "Couldn't reach the server.") : null;
  const body = () => {
    if (off) return <p className="text-xs">{off}</p>;
    if (!models.data) return <p role="status" className="text-xs text-muted-foreground">Checking which model reads text here…</p>;
    if (!models.data.embedding)
      return (
        <p className="text-xs">
          This needs a model for embeddings, and this server has none. Whoever runs it can set <code className="font-mono">AI_EMBEDDING_MODEL</code>, or with Ollama, run <code className="font-mono">ollama pull nomic-embed-text</code>.
        </p>
      );
    if (reading) return <Progress reading={reading} onStop={onStop} />;
    if (ready.length > 0 && !adding)
      return (
        <SearchForm
          columns={columns}
          near={near}
          onAdd={canPrepare && unread.length > 0 ? () => setAdding(true) : null}
          onSearch={(next) => {
            onNear(next);
            setOpen(false);
          }}
        />
      );
    if (!canPrepare) return <p className="text-xs">No text in this table has been read yet. An editor of this room can make it searchable.</p>;
    if (unread.length === 0) return <p className="text-xs">This table has no text to read.</p>;
    return (
      <PrepareForm
        columns={unread}
        model={models.data.embedding}
        onRead={(column) => {
          setAdding(false);
          onRead(column);
        }}
        onBack={ready.length > 0 ? () => setAdding(false) : null}
      />
    );
  };

  return (
    <>
      {near && (
        <span className="inline-flex h-6 max-w-72 items-center gap-1 rounded-md bg-selected pl-2 text-xs">
          <span className="truncate">Closest to &ldquo;{near.text}&rdquo;</span>
          <Button size="icon-xs" variant="ghost" aria-label="Stop searching by meaning" onClick={() => onNear(null)}>
            <X />
          </Button>
        </span>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="xs" variant="ghost">
            <TextSearch /> {reading ? <span className="tabular-nums">{reading.total === null ? "Reading…" : `Reading ${inFull.format(reading.done)} of ${inFull.format(reading.total)}`}</span> : "Search by meaning"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" collisionPadding={8} className="grid w-80 max-w-[calc(100vw-1.5rem)] gap-2 p-3">
          {body()}
          {problem && !reading && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

function SearchForm({ columns, near, onSearch, onAdd }: { columns: TableColumn[]; near: Near | null; onSearch: (near: Near) => void; onAdd: (() => void) | null }) {
  const [text, setText] = useState(near?.text ?? "");
  const [picked, setPicked] = useState(near?.column ?? "");
  const ready = vectorColumns(columns);
  const column = ready.some(({ name }) => name === picked) ? picked : ready[0]!.name;
  const label = (name: string) => textBehind(columns, name)?.name ?? name;
  const search = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) onSearch({ column, text: text.trim() });
  };
  return (
    <form onSubmit={search} className="grid gap-2" aria-label="Search by meaning">
      <Input autoFocus aria-label="What to look for" placeholder="Someone unhappy about a late parcel" value={text} maxLength={2_000} className="h-8 text-xs" onChange={(event) => setText(event.target.value)} />
      {ready.length > 1 && (
        <Select value={column} onValueChange={setPicked}>
          <SelectTrigger size="sm" aria-label="Which text" className="w-full font-mono text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ready.map(({ name }) => (
              <SelectItem key={name} value={name} className="font-mono text-xs">
                {label(name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <p className="text-xs text-muted-foreground">
        Finds rows whose <span className="font-mono">{label(column)}</span> means something like this, in any words. The closest come first.
      </p>
      <div className="flex items-center justify-between gap-2">
        {onAdd ? (
          <Button type="button" size="xs" variant="ghost" onClick={onAdd}>
            Read another column
          </Button>
        ) : (
          <span />
        )}
        <Button size="sm" type="submit" disabled={!text.trim()}>
          Search
        </Button>
      </div>
    </form>
  );
}

function PrepareForm({ columns, model, onRead, onBack }: { columns: TableColumn[]; model: string; onRead: (column: string) => void; onBack: (() => void) | null }) {
  const [picked, setPicked] = useState("");
  const column = columns.some(({ name }) => name === picked) ? picked : likelyText(columns);
  return (
    <form
      className="grid gap-2"
      aria-label="Make this table searchable by meaning"
      onSubmit={(event) => {
        event.preventDefault();
        onRead(column);
      }}
    >
      <p className="text-xs">Find rows by what they mean, not by their words. First, choose the text to read.</p>
      <Select value={column} onValueChange={setPicked}>
        <SelectTrigger size="sm" aria-label="The text to read" className="w-full font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {columns.map(({ name }) => (
            <SelectItem key={name} value={name} className="font-mono text-xs">
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        The room&apos;s AI (<span className="font-mono">{model}</span>) reads it in every row, and this table gets a column for what it found. Your code can use that column too.
      </p>
      <div className="flex items-center justify-end gap-2">
        {onBack && (
          <Button type="button" size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
        )}
        <Button size="sm" type="submit">
          Make it searchable
        </Button>
      </div>
    </form>
  );
}

function Progress({ reading, onStop }: { reading: Reading; onStop: () => void }) {
  const { done, total, until } = reading;
  return (
    <div className="grid gap-2">
      <p role="status" className="text-xs tabular-nums">
        {until ? <WaitingFor until={until} /> : total === null ? "Reading the first rows…" : `${inFull.format(done)} of ${inFull.format(total)} rows read`}
      </p>
      <div role="progressbar" aria-label="Rows read" aria-valuemin={0} aria-valuemax={total ?? 1} aria-valuenow={total === null ? 0 : done} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-foreground transition-[width] motion-reduce:transition-none" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Keep this table open until it&apos;s done.</p>
        <Button size="xs" variant="outline" onClick={onStop}>
          Stop
        </Button>
      </div>
    </div>
  );
}

/** The room's AI requests are used up for now: it goes on by itself. */
function WaitingFor({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.max(1, Math.ceil((until - Date.now()) / 1_000)));
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(Math.max(1, Math.ceil((until - Date.now()) / 1_000))), 1_000);
    return () => window.clearInterval(timer);
  }, [until]);
  return <>This room has used its AI requests for now. It goes on in {left >= 90 ? `${Math.ceil(left / 60)} minutes` : `${left} seconds`}.</>;
}
