"use client";

import { Cable, Loader2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { Kbd } from "@/components/ui/kbd";

import { formatBytes, formatMs } from "./format";
import { LiveLogView } from "./live-log-view";
import type { RequestData } from "./model";
import { HeadersTable, Notice, StatusItem } from "./response-pane";
import { endText, type SocketSession } from "./socket-session";
import { StudioTabs, TabCount } from "./studio-tabs";
import { useStudio } from "./studio-context";

type Tab = "messages" | "headers";

export const useSocketState = (session: SocketSession) => useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);

/** Your conversation over a WebSocket request: its messages both ways, and how it stands or ended. */
export function SocketPane({ request }: { request: RequestData }) {
  const { socketFor } = useStudio();
  const session = socketFor(request.id);
  const { phase, warnings, open, end, since } = useSocketState(session);
  const { totals } = useSyncExternalStore(session.log.subscribe, session.log.snapshot, session.log.snapshot);
  const [tab, setTab] = useState<Tab>("messages");
  const ended = phase === "closed" && end ? endText(end, open !== null) : null;

  if (phase === "idle") {
    return (
      <section aria-label="Conversation" className="grid h-full place-items-center overflow-y-auto">
        <EmptyState size="panel" as="p" icon={Cable} tone="blue" title="Not connected">
          <p>
            Press Connect, or <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd>, to open the WebSocket and see its messages here.
          </p>
        </EmptyState>
      </section>
    );
  }
  if (phase === "connecting") {
    return (
      <section aria-label="Conversation" aria-busy className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Connecting...
      </section>
    );
  }
  if (!open && ended) {
    return (
      <section aria-label="Conversation" className="grid content-start gap-3 p-4">
        <Notice tone={ended.bad ? "error" : "warning"} title={ended.title}>
          {ended.text}
        </Notice>
      </section>
    );
  }

  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 border-b bg-chrome px-3 py-1 text-xs">
        <span role="status" className="flex items-center gap-1.5 font-medium">
          <span aria-hidden className={`size-2 rounded-full ${phase === "open" ? "bg-success" : "border border-muted-foreground"}`} />
          {phase === "open" ? "Connected" : ended?.title}
        </span>
        {open?.protocol && <StatusItem label="Subprotocol">{open.protocol}</StatusItem>}
        <StatusItem label="Sent">
          {totals.out} ({formatBytes(totals.bytesOut)})
        </StatusItem>
        <StatusItem label="Received">
          {totals.in} ({formatBytes(totals.bytesIn)})
        </StatusItem>
        <span className="hidden text-muted-foreground lg:inline">
          {open?.target === "sandbox" ? "This room's sandbox" : "The internet"}, opened in {formatMs(open?.ms ?? 0)}
        </span>
        <time className="ml-auto text-muted-foreground tabular-nums" dateTime={new Date(since).toISOString()}>
          {phase === "open" ? "Since" : "At"} {new Date(since).toLocaleTimeString([], { hour12: false })}
        </time>
      </div>
      {(ended || warnings.length > 0) && (
        <ul className="shrink-0 border-b bg-panel px-3 py-1 text-xs">
          {ended && <li className={ended.bad ? "text-warning" : "text-muted-foreground"}>{ended.text}</li>}
          {warnings.map((warning, index) => (
            <li key={`${index}-${warning}`} className="text-warning">
              {warning}
            </li>
          ))}
        </ul>
      )}
      <StudioTabs
        label="Conversation"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "messages", label: <>Messages <TabCount n={totals.in + totals.out} /></> },
          { id: "headers", label: <>Headers <TabCount n={open?.headers.length ?? 0} /></> },
        ]}
      />
      <div className="min-h-0 flex-1">
        {tab === "messages" ? (
          <LiveLogView
            log={session.log}
            what="messages"
            bothWays
            empty={phase === "open" ? "Connected. Messages show here as they come; send one from the Message tab." : "No messages went either way."}
            onUseAgain={(text) => session.draft.set({ text, from: null })}
          />
        ) : (
          <HeadersTable headers={open?.headers ?? []} />
        )}
      </div>
    </section>
  );
}
