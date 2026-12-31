/** The Automations tool: flows as a chart of boxes and arrows, with what ran and failed lit up on it and the data at every step, as n8n shows them. Each flow is a file in the room in Activepieces' own format, run in the room's sandbox by Activepieces' real engine and pieces. */
"use client";

import { isFlowFile, type AutomationInput, type AutomationLive, type AutomationManifest } from "@codechatter/contracts";
import { createFileAtPath, findByPath, flatten, textOf } from "@codechatter/workspace-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Braces, FileClock, FileCode, FileUp, Globe, History, KeyRound, Plus, Star, Table2, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type * as Y from "yjs";

import { ToolMark } from "@/components/room/tools/tool-mark";
import { LoadError } from "@/components/room/load-error";
import { useFileTree } from "@/components/room/hooks";
import { useKeyCommands } from "@/components/room/editor/shortcuts";
import { useRoom } from "@/components/room/room-context";
import { useYVersion } from "@/components/room/tools/api-studio/connection";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";

import { ConnectionsDialog, openConnections } from "./connections";
import { ExamplesView } from "./examples-view";
import { useFavouriteFlows } from "./favourites";
import { InternetDialog, openInternet } from "./internet-settings";
import { openVariables, VariablesDialog } from "./variables-settings";
import { AllRuns } from "./all-runs";
import { DataTablesView } from "./data-tables";
import { InsightsView } from "./insights";
import { FlowFileView } from "./flow-view";
import { ImportN8nDialog } from "./import-n8n-dialog";
import { VersionsView } from "./versions";
import { newTrigger, parseFlow, SCHEMA_VERSION, tagsOfFlows, type Flow, type FlowTagged } from "./model";

const failure = (error: unknown) => (error instanceof ApiError ? error.message : "Couldn't reach the server. Try again.");
const WEBHOOK = "@activepieces/piece-webhook";

/** A file name from a name someone chose. */
const fileNameOf = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "automation"}.flow.json`;

export function newFlowFile(doc: Y.Doc, by: string, flow: Flow, taken: (path: string) => boolean): string {
  const base = fileNameOf(flow.displayName);
  let path = `automations/${base}`;
  for (let copy = 2; taken(path); copy++) path = `automations/${base.replace(/\.flow\.json$/, `-${copy}.flow.json`)}`;
  createFileAtPath(doc, path, `${JSON.stringify({ id: `flow_${crypto.randomUUID()}`, ...flow }, null, 2)}\n`, by);
  return path;
}

export default function AutomationsTool({ openFile }: RoomToolProps) {
  const { room, doc, me, can } = useRoom();
  const tree = useFileTree();
  const queryClient = useQueryClient();
  const canEdit = can("files.edit");
  const ask = <T,>(input: AutomationInput) => api<T>(`/api/rooms/${room.id}/automations`, { method: "POST", json: input });

  const manifest = useQuery({ queryKey: ["automations", "manifest", room.id], queryFn: () => ask<AutomationManifest>({ op: "manifest" }), staleTime: Number.POSITIVE_INFINITY, retry: false });
  const status = useQuery({
    queryKey: ["automations", room.id, "status"],
    queryFn: () => ask<AutomationLive>({ op: "status" }),
    staleTime: 0,
    retry: false,
    // While something's running, each step shows as it happens; anyone with this open sees it.
    refetchInterval: (query) => (query.state.data?.state === "running" ? 1000 : 8000),
  });
  const live = status.data;
  const version = `${live?.id ?? "none"}-${live?.state ?? "idle"}`;
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    if (live?.state !== "running") void queryClient.invalidateQueries({ queryKey: ["automations", room.id, "run"] });
  }, [version, live?.state, queryClient, room.id]);

  const flows = flatten(tree).filter((node) => node.kind === "file" && !node.blob && isFlowFile(node.name));
  const [chosen, setChosen] = useState<string | null>(null);
  const [view, setView] = useState<"flow" | "examples" | "runs" | "insights" | "versions" | "tables">("flow");
  // A run chosen in Every run: its flow opens with it shown.
  const [opening, setOpening] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState("");
  const [wanted, setWanted] = useState<string | null>(null);
  // The chooser shows only the flows with this tag (flow-tags.tsx), and the one shown.
  const [tag, setTag] = useState("");
  const current = flows.find((node) => node.path === (wanted ?? chosen)) ?? flows.find((node) => node.path === chosen) ?? flows[0] ?? null;
  // A file just made isn't in the list until the tree has caught up.
  if (wanted && flows.some((node) => node.path === wanted)) {
    setChosen(wanted);
    setWanted(null);
  }

  const pieces = manifest.data?.pieces;
  // Its text, so tags added to the flow shown reach the header at once; other flows' are read as the tool draws.
  useYVersion(current ? textOf(doc, current.id) : null);
  const flowTags: FlowTagged[] = flows.map((node) => {
    const parsed = parseFlow(textOf(doc, node.id)?.toString() ?? "");
    const flow = "flow" in parsed ? parsed.flow : null;
    return { key: flow?.id ?? node.path, path: node.path, tags: flow?.tags ?? [] };
  });
  const tagsByPath = new Map(flowTags.map((each) => [each.path, each.tags]));
  const allTags = tagsOfFlows(flowTags.map((each) => ({ tags: [...each.tags] })));
  const tagged = (node: (typeof flows)[number]) => (tagsByPath.get(node.path) ?? []).some((each) => each.toLowerCase() === tag.toLowerCase());
  const chooserFlows = tag && allTags.some((each) => each.toLowerCase() === tag.toLowerCase()) ? flows.filter((node) => node === current || tagged(node)) : flows;
  // Yours first in the chooser; everyone chooses their own.
  const favourites = useFavouriteFlows();
  const starred = chooserFlows.filter((node) => favourites.has(node.id));
  const others = chooserFlows.filter((node) => !favourites.has(node.id));
  const option = (node: (typeof flows)[number]) => (
    <option key={node.id} value={node.path}>
      {node.name.replace(/\.flow\.json$/i, "")}
    </option>
  );
  // In the command palette (Ctrl+Shift+P) while the tool is open, as n8n's command bar: what's in its header, and each automation by name.
  const group = "Automations";
  useKeyCommands("tool:automations", [
    ...(canEdit && pieces ? [{
        id: "automations.new",
        label: "New automation",
        group,
        run: () => {
          setView("flow");
          setNaming(true);
        },
      }] : []),
    ...(canEdit && pieces ? [{ id: "automations.import-n8n", label: "Import a workflow from n8n…", group, run: () => setImporting(true) }] : []),
    ...(flows.length ? [{ id: "automations.every-run", label: "Show every run", group, run: () => setView("runs") }] : []),
    ...(flows.length ? [{ id: "automations.insights", label: "Show Insights", group, run: () => setView("insights") }] : []),
    ...(pieces && can("code.run") ? [{ id: "automations.tables", label: "Show the data tables", group, run: () => setView("tables") }] : []),
    { id: "automations.examples", label: "Show the examples", group, run: () => setView("examples") },
    ...(pieces && can("code.run")
      ? [
          { id: "automations.connections", label: "Connections…", group, run: () => openConnections() },
          { id: "automations.internet", label: "The internet for automations…", group, run: () => openInternet() },
          { id: "automations.variables", label: "Variables…", group, run: () => openVariables() },
        ]
      : []),
    ...flows.map((node) => ({ id: `automations.open:${node.path}`, label: `Open automation: ${node.name.replace(/\.flow\.json$/, "")}`, group, run: () => {
        setChosen(node.path);
        setView("flow");
      },
    })),
  ]);
  const taken = (path: string) => Boolean(findByPath(doc, path));
  const addFlow = (flow: Flow) => {
    setWanted(newFlowFile(doc, me.user.id, flow, taken));
    setView("flow");
  };
  const create = () => {
    const webhook = pieces?.[WEBHOOK];
    if (!webhook || !name.trim()) return;
    addFlow({ displayName: name.trim(), schemaVersion: SCHEMA_VERSION, trigger: newTrigger(WEBHOOK, webhook, "catch_webhook") });
    setName("");
    setNaming(false);
  };

  return (
    <section aria-label="Automations" className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1">
        <ToolMark id="automations" />
        <h2 className="font-medium">Automations</h2>
        {allTags.length > 0 && (view === "flow" || view === "versions") && (
          <select aria-label="Show the automations tagged" className="h-7 max-w-40 rounded-md border bg-background px-2 text-xs" value={tag} onChange={(event) => setTag(event.target.value)}>
            <option value="">Any tag</option>
            {allTags.map((each) => (
              <option key={each} value={each}>
                {each}
              </option>
            ))}
          </select>
        )}
        {flows.length > 0 && (view === "flow" || view === "versions") && (
          <select aria-label="Automation to show" className="h-7 max-w-56 rounded-md border bg-background px-2 text-xs" value={current?.path ?? ""} onChange={(event) => setChosen(event.target.value)}>
            {starred.length > 0 && others.length > 0 ? (
              <>
                <optgroup label="Your favourites">{starred.map(option)}</optgroup>
                <optgroup label="Others">{others.map(option)}</optgroup>
              </>
            ) : (
              chooserFlows.map(option)
            )}
          </select>
        )}
        {current && favourites.ready && (view === "flow" || view === "versions") && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Favourite"
            aria-pressed={favourites.has(current.id)}
            title={favourites.has(current.id) ? "One of your favourites: press to take it out" : "Put it among your favourites, first in this list. Only you see them."}
            onClick={() => favourites.toggle(current.id)}
          >
            <Star className={favourites.has(current.id) ? "fill-current text-brand" : undefined} />
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {canEdit && current && view === "flow" && (
            // The flow's own two are icons, so the header keeps to one line.
            <Button size="icon-xs" variant="ghost" aria-label="Its file" title="Its file" onClick={() => openFile(current.id)}>
              <FileCode />
            </Button>
          )}
          {current && (view === "flow" || view === "versions") && (
            <Button size="icon-xs" variant={view === "versions" ? "secondary" : "ghost"} aria-label="Versions" title="Versions: earlier ones, compared and restored" aria-pressed={view === "versions"} onClick={() => setView(view === "versions" ? "flow" : "versions")}>
              <FileClock />
            </Button>
          )}
          {flows.length > 0 && (
            <Button size="xs" variant={view === "runs" ? "secondary" : "ghost"} aria-pressed={view === "runs"} onClick={() => setView(view === "runs" ? "flow" : "runs")}>
              <History /> Every run
            </Button>
          )}
          {flows.length > 0 && (
            <Button size="xs" variant={view === "insights" ? "secondary" : "ghost"} aria-pressed={view === "insights"} onClick={() => setView(view === "insights" ? "flow" : "insights")}>
              <BarChart3 /> Insights
            </Button>
          )}
          {pieces && can("code.run") && (
            <Button size="xs" variant={view === "tables" ? "secondary" : "ghost"} aria-pressed={view === "tables"} onClick={() => setView(view === "tables" ? "flow" : "tables")}>
              <Table2 /> Data tables
            </Button>
          )}
          <Button size="xs" variant={view === "examples" ? "secondary" : "ghost"} aria-pressed={view === "examples"} onClick={() => setView(view === "examples" ? "flow" : "examples")}>
            Examples
          </Button>
          {pieces && can("code.run") && (
            <Button size="xs" variant="ghost" onClick={() => openConnections()}>
              <KeyRound /> Connections
            </Button>
          )}
          {pieces && can("code.run") && (
            <Button size="xs" variant="ghost" onClick={() => openInternet()}>
              <Globe /> Internet
            </Button>
          )}
          {pieces && can("code.run") && (
            <Button size="xs" variant="ghost" onClick={() => openVariables()}>
              <Braces /> Variables
            </Button>
          )}
          {canEdit && pieces &&
            (naming ? (
              <form
                className="flex items-center gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  create();
                }}
              >
                <Input autoFocus aria-label="Name of the new automation" className="h-7 w-48 text-xs" value={name} onChange={(event) => setName(event.target.value)} />
                <Button size="xs" type="submit">
                  Make it
                </Button>
                <Button size="xs" type="button" variant="ghost" onClick={() => setNaming(false)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <Button size="icon-xs" variant="ghost" aria-label="Import from n8n" title="Import a workflow from n8n" onClick={() => setImporting(true)}>
                  <FileUp />
                </Button>
                <Button size="xs" onClick={() => setNaming(true)}>
                  <Plus /> New automation
                </Button>
              </>
            ))}
        </div>
      </header>

      {manifest.isPending ? (
        <div role="status" aria-label="Reading what's available" aria-busy className="grid gap-2 p-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : manifest.isError ? (
        <LoadError title="Couldn’t load automations" message={failure(manifest.error)} retrying={manifest.isFetching} onRetry={() => void manifest.refetch()} />
      ) : view === "examples" ? (
        <ExamplesView pieces={pieces ?? {}} canEdit={canEdit} onUse={addFlow} />
      ) : view === "tables" ? (
        <DataTablesView ask={ask} />
      ) : view === "insights" ? (
        <InsightsView ask={ask} flowTags={flowTags} />
      ) : view === "versions" && current ? (
        <VersionsView key={current.id} node={current} pieces={pieces} onRestored={() => setView("flow")} />
      ) : view === "runs" ? (
        <AllRuns
          ask={ask}
          flowTags={flowTags}
          onOpen={(run) => {
            const found = flows.find((each) => each.path === run.path);
            if (!found) {
              toast(`${run.name} isn't at ${run.path} any more.`);
              return;
            }
            setChosen(found.path);
            setOpening(run.id);
            setView("flow");
          }}
        />
      ) : !current ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EmptyState icon={Zap} tone="blue" as="h3" title="Make things happen by themselves" actions={<Button onClick={() => setView("examples")}>See the examples</Button>}>
            <p>An automation is a chart of steps: something starts it, and each step passes on what it found. Steps can be code, or real services like GitHub and Slack, and they run in this room&apos;s sandbox.</p>
            <p>Each is a file in this room, and you can see what every step took in and gave out on every run.</p>
          </EmptyState>
        </div>
      ) : pieces ? (
        <FlowFileView key={`${current.id}:${opening ?? ""}`} node={current} pieces={pieces} live={live} ask={ask} version={version} initialRun={opening} />
      ) : null}
      {pieces && can("code.run") && <ConnectionsDialog pieces={pieces} />}
      {pieces && can("code.run") && <InternetDialog pieces={pieces} />}
      {pieces && can("code.run") && <VariablesDialog />}
      {canEdit && pieces && <ImportN8nDialog open={importing} onOpenChange={setImporting} pieces={pieces} onAdd={(flow) => {
        addFlow(flow);
        toast("Imported from n8n. What needs doing is noted on its steps.");
      }} />}
    </section>
  );
}
