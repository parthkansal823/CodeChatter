"use client";

import { Download, Import, List, Server, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { PresenceAvatar } from "@/components/presence/presence";
import { ToolMark } from "@/components/room/tools/tool-mark";
import { useRoom } from "@/components/room/room-context";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { usePhone } from "@/lib/use-phone";
import { cn } from "@/lib/utils";

import { useApiConnection, useMockToken, useRequest } from "./connection";
import { DeleteDialog } from "./delete-dialog";
import { EmptyState } from "./empty-state";
import { EnvironmentsDialog } from "./environments-dialog";
import { ExportDialog } from "./export-dialog";
import { ImportDialog } from "./import-dialog";
import { MockDialog } from "./mock-dialog";
import type { RequestData } from "./model";
import { RequestPane } from "./request-pane";
import { ResponsePane } from "./response-pane";
import { SocketPane } from "./socket-pane";
import { RunDialog } from "./run-dialog";
import { Sidebar } from "./sidebar";
import { SnippetsDialog } from "./snippets-dialog";
import { StudioProvider, useStudio } from "./studio-context";

/**
 * API Studio: a shared collection of requests (Yjs document `api`), sent
 * through the API server so private networks stay out of reach, with the
 * room's own sandbox as a target. Environments are shared, but secret values
 * stay on each person's device.
 */
export default function ApiStudio({ openFile, close }: RoomToolProps) {
  const { room, me } = useRoom();
  const conn = useApiConnection(room.id, me.user);

  if (!conn?.synced) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <Header close={close} />
        <div role="status" className="grid gap-2 p-4" aria-label="Opening API Studio" aria-busy>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }
  return (
    <StudioProvider conn={conn} openFile={openFile} close={close}>
      <Studio />
    </StudioProvider>
  );
}

function Studio() {
  const { doc, selectedId, canSend, send, socketFor, listOpen, close } = useStudio();
  const request = useRequest(doc, selectedId);
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);

  // Ctrl+Enter sends the open request (or connects its WebSocket, then sends the message), for keys typed in this tool. The root is
  // marked data-own-run-key, so the room's Run shortcut leaves those keys alone.
  const sendOpen = useRef(() => {});
  useEffect(() => {
    sendOpen.current = () => {
      if (!selectedId || !canSend) return;
      if (request?.protocol !== "ws") return void send(selectedId);
      const session = socketFor(selectedId);
      if (session.snapshot().phase === "open") session.send(session.draft.snapshot().text);
      else void session.connect();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key !== "Enter") return;
      if (!root.current?.contains(event.target as Node)) return;
      event.preventDefault();
      sendOpen.current();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const work = request ? <Workbench request={request} /> : <EmptyState />;
  return (
    <div ref={root} data-own-run-key className="flex h-full min-h-0 flex-col bg-background">
      <Header close={close} full />
      {phone ? (
        <div className="min-h-0 flex-1">{listOpen ? <Sidebar /> : work}</div>
      ) : (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="api-sidebar" defaultSize={236} minSize={180} maxSize={420}>
            <Sidebar />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel id="api-work" minSize={320}>
            {work}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
      <EnvironmentsDialog />
      <ImportDialog />
      <ExportDialog />
      <MockDialog />
      <SnippetsDialog />
      <RunDialog />
      <DeleteDialog />
    </div>
  );
}

/** The open request on top, its response underneath. */
function Workbench({ request }: { request: RequestData }) {
  const { startAt } = useStudio();
  return (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel id="api-request" defaultSize="55%" minSize={200}>
        <RequestPane key={`${request.id}-${startAt.times}`} request={request} />
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id="api-response" minSize={120}>
        {request.protocol === "ws" ? <SocketPane key={request.id} request={request} /> : <ResponsePane request={request} />}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function Header({ close, full }: { close: () => void; full?: boolean }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-chrome px-2">
      {full && <ListButton />}
      <ToolMark id="api" className={cn(full && "max-sm:hidden")} />
      <h2 className="text-sm font-medium">API Studio</h2>
      {full && <HeaderActions />}
      <Button size="icon-xs" variant="ghost" className={full ? undefined : "ml-auto"} aria-label="Close API Studio" onClick={close}>
        <X />
      </Button>
    </div>
  );
}

/** On a phone: the collection, environments and cookies, instead of the open request. */
function ListButton() {
  const { listOpen, setListOpen } = useStudio();
  return (
    <Button size="icon-xs" variant={listOpen ? "secondary" : "ghost"} className="sm:hidden" aria-expanded={listOpen} aria-label="Requests and environments" onClick={() => setListOpen(!listOpen)}>
      <List />
    </Button>
  );
}

function HeaderActions() {
  const { doc, peers, openDialog, canEdit, tree, environments } = useStudio();
  const mockOn = Boolean(useMockToken(doc));
  return (
    <>
      {peers.length > 0 && (
        <div className="ml-2 flex items-center gap-1.5" aria-label={`Also here: ${peers.map((p) => p.user.name).join(", ")}`}>
          {peers.slice(0, 5).map((peer) => (
            <PresenceAvatar key={peer.user.id} name={peer.user.name} slot={peer.user.slot} image={peer.user.image} size={20} />
          ))}
          {peers.length > 5 && <span className="text-xs text-muted-foreground">+{peers.length - 5}</span>}
        </div>
      )}
      <div className="ml-auto flex items-center gap-1">
        {(tree.length > 0 || mockOn) && (
          <Button size="xs" variant="ghost" onClick={() => openDialog({ kind: "mock" })}>
            <Server /> <span className="max-sm:sr-only">Mock server</span>
            {mockOn && <span className="size-1.5 rounded-full bg-success" aria-label="On" />}
          </Button>
        )}
        {canEdit && (
          <Button size="xs" variant="ghost" onClick={() => openDialog({ kind: "import" })}>
            <Import /> Import
          </Button>
        )}
        {(tree.length > 0 || environments.length > 0) && (
          <Button size="xs" variant="ghost" onClick={() => openDialog({ kind: "export", folderId: null })}>
            <Download /> Export
          </Button>
        )}
      </div>
    </>
  );
}
