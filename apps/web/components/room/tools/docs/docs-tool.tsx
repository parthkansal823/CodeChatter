"use client";

import { flatten } from "@codechatter/workspace-model";
import { CalendarDays, NotebookText, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { ancestorsOf, createPage, dailyId, isLive, localDate, restorePage } from "@codechatter/workspace-model/docs/pages-model";

import { useFileTree } from "@/components/room/hooks";
import { useRoom } from "@/components/room/room-context";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { ToolMark } from "@/components/room/tools/tool-mark";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { usePhone } from "@/lib/use-phone";

import { useAwarenessPeers, useDocsConnection, usePages, type Connection } from "./connection";
import { DocsProvider, useDocs, type DocsContextValue, type NewPageInput } from "./docs-context";
import { DocsHeader } from "./docs-header";
import { useDocsStore, useRoomDocsState } from "./docs-store";
import { GraphView } from "./graph-view";
import { importPages, MARKDOWN_TYPES } from "./import-pages";
import { NewPageMenu } from "./page-menus";
import { PageSidebar } from "./page-sidebar";
import { PageView } from "./page-view";
import { QuickSwitcher } from "./quick-switcher";
import { pendingContent, templateById } from "./templates";

/** Docs and notes for the room: a live page tree, pages edited together, links, backlinks and a graph. */
export default function DocsTool({ openFile, close }: RoomToolProps) {
  const { room, me } = useRoom();
  const connection = useDocsConnection(room.id, me.user);

  if (!connection?.synced) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-9 shrink-0 items-center border-b bg-chrome px-3">
          <ToolMark id="docs" className="mr-2" />
          <span className="text-sm font-medium">Docs</span>
          <Button variant="ghost" size="icon-xs" aria-label="Close docs" className="ml-auto" onClick={close}>
            <X />
          </Button>
        </div>
        <div role="status" className="grid gap-2 p-6" aria-label="Loading docs">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }
  return <DocsWorkspace connection={connection} openFile={openFile} close={close} />;
}

function DocsWorkspace({ connection, openFile, close }: { connection: Connection } & Pick<RoomToolProps, "openFile" | "close">) {
  const { room, me, can, doc: filesDoc } = useRoom();
  const indexDoc = connection.doc;
  const pages = usePages(indexDoc);
  const tree = useFileTree();
  const files = useMemo(() => flatten(tree).filter((node) => node.kind === "file"), [tree]);
  const byId = useMemo(() => new Map(pages.map((page) => [page.id, page])), [pages]);
  const live = useMemo(() => pages.filter((page) => isLive(page, byId)), [pages, byId]);
  const peers = useAwarenessPeers(connection.provider);
  const { current } = useRoomDocsState(room.id);
  const setCurrent = useDocsStore((state) => state.setCurrent);
  const setExpanded = useDocsStore((state) => state.setExpanded);
  const [view, setView] = useState<"page" | "graph">("page");
  const [focusTitle, setFocusTitle] = useState<string | null>(null);
  // On a phone the list would leave the page a sliver: it opens when asked for, and goes once a page is picked.
  const phone = usePhone();
  const [asked, setSidebar] = useState<boolean | null>(null);
  const sidebar = asked ?? !phone;
  const [switcher, setSwitcher] = useState(false);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const editable = can("files.edit");

  // The page you picked while it exists (even in the trash), else the most recently edited one.
  const currentPage = (current ? byId.get(current) : undefined) ?? [...live].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;

  // Others see a presence thread on the page you're reading.
  const onPage = view === "page" ? (currentPage?.id ?? null) : null;
  useEffect(() => {
    connection.provider.setAwarenessField("pageId", onPage);
  }, [connection.provider, onPage]);

  const openPage = (id: string) => {
    setCurrent(room.id, id, currentPage?.id ?? null);
    setView("page");
    if (phone) setSidebar(null);
    for (const parent of ancestorsOf(id, byId)) setExpanded(room.id, parent.id, true);
  };

  const newPage = ({ parentId = null, template = "empty", title, open = true }: NewPageInput = {}) => {
    if (!editable) return null;
    const chosen = templateById(template);
    const date = localDate();
    const id = createPage(indexDoc, { title: title ?? chosen.title(date), parentId, createdBy: me.user.id });
    const content = chosen.content(date);
    if (content) pendingContent.set(id, content);
    if (parentId) setExpanded(room.id, parentId, true);
    if (open) {
      openPage(id);
      setFocusTitle(id);
    }
    return id;
  };

  const importInput = useRef<HTMLInputElement>(null);
  const importInto = useRef<string | null>(null);
  const importMarkdown = (parentId: string | null) => {
    importInto.current = parentId;
    importInput.current?.click();
  };
  const onImport = async (chosen: File[]) => {
    const parentId = importInto.current;
    const notice = toast.loading(chosen.length === 1 ? "Importing the page…" : `Importing ${chosen.length} pages…`);
    const { pages: made, problems } = await importPages(chosen, { roomId: room.id, indexDoc, files, live, userId: me.user.id, parentId });
    toast.dismiss(notice);
    for (const problem of problems) toast.error(problem);
    if (!made.length) return;
    if (parentId) setExpanded(room.id, parentId, true);
    toast.success(made.length === 1 ? "Page imported" : `${made.length} pages imported`);
    openPage(made[0]!);
  };

  const openDay = (date: string) => {
    const id = dailyId(date);
    const existing = byId.get(id);
    if (!existing) {
      if (!editable) return;
      createPage(indexDoc, { id, title: date, kind: "daily", createdBy: me.user.id });
    } else if (!isLive(existing, byId) && editable) restorePage(indexDoc, id);
    openPage(id);
  };

  // A tag clicked in a page filters the page list; clicking the same tag again clears it.
  const openTag = (tag: string) => {
    setActiveTag((current) => (current === tag ? null : tag));
    setSidebar(true);
  };

  const value: DocsContextValue = {
    roomId: room.id,
    me: me.user,
    editable,
    indexDoc,
    filesDoc,
    pages,
    byId,
    live,
    isLive: (id) => {
      const page = byId.get(id);
      return page ? isLive(page, byId) : false;
    },
    files,
    currentId: currentPage?.id ?? null,
    view,
    slotsOn: (pageId) => peers.filter((peer) => peer.pageId === pageId).map((peer) => peer.user.slot),
    openPage,
    openDay,
    openTag,
    activeTag,
    openFile,
    newPage,
    importMarkdown,
    openDaily: () => openDay(localDate()),
    setView,
    openSwitcher: () => setSwitcher(true),
    close,
    focusTitle,
    clearFocusTitle: () => setFocusTitle(null),
    sidebar,
    toggleSidebar: () => setSidebar(!sidebar),
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      event.stopPropagation();
      setSwitcher(true);
    }
  };

  return (
    <DocsProvider value={value}>
      <div className="flex h-full min-h-0 bg-background" onKeyDownCapture={onKeyDown}>
        {sidebar && <PageSidebar />}
        <main aria-label="Docs" className="flex min-w-0 flex-1 flex-col">
          {view === "graph" ? <GraphView /> : currentPage ? <PageView key={currentPage.id} page={currentPage} /> : <NoPages />}
        </main>
      </div>
      <QuickSwitcher open={switcher} onOpenChange={setSwitcher} />
      {editable && (
        <input
          ref={importInput}
          type="file"
          multiple
          hidden
          accept={MARKDOWN_TYPES}
          aria-label="Markdown files to import"
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = "";
            if (chosen.length) void onImport(chosen);
          }}
        />
      )}
    </DocsProvider>
  );
}

function NoPages() {
  const { editable, openDaily } = useDocs();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <DocsHeader />
      <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto">
        <EmptyState
          icon={NotebookText}
          tone="violet"
          title="No pages yet"
          actions={
            editable && (
              <>
                <NewPageMenu>
                  <Button>
                    <Plus /> New page
                  </Button>
                </NewPageMenu>
                <Button variant="outline" onClick={openDaily}>
                  <CalendarDays /> Today&apos;s note
                </Button>
              </>
            )
          }
        >
          {editable
            ? "Keep specs, meeting notes and runbooks next to the code. Everyone in the room edits pages together, live."
            : "Pages that people with edit access create will show up here."}
        </EmptyState>
      </div>
    </div>
  );
}
