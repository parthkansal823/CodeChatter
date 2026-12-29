/** An AI agent step's tools, chosen one by one, and what it did with them on a run. */
"use client";

import { CALLED_FLOW_EVENT, type AutomationDataTable } from "@codechatter/contracts";
import { useQuery } from "@tanstack/react-query";
import { Calculator, FileText, Plus, Table2, TriangleAlert, Workflow, X, type LucideIcon } from "lucide-react";
import { useId } from "react";

import { openRoomFile } from "@/components/room/editor/editor-opener";
import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";

import { missingIn, NEW_TOOL, TOOL_LABELS, toolsIn, type AgentPlace, type AgentStep, type AgentTool, type AgentToolKind } from "./agent-tools";
import { useOtherFlows } from "./error-flow-field";

const ICONS: Record<AgentToolKind, LucideIcon> = { flow: Workflow, table: Table2, files: FileText, calculate: Calculator };
const select = "h-7 min-w-0 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AgentTools({ value, canEdit, onChange }: { value: unknown; canEdit: boolean; onChange: (tools: AgentTool[]) => void }) {
  const tools = toolsIn(value);
  const help = useId();
  if (!tools) return <p className="rounded-md border p-2 text-muted-foreground">Its tools are written in the flow&apos;s file in a way that isn&apos;t shown here.</p>;
  const change = (at: number, next: AgentTool) => onChange(tools.map((tool, index) => (index === at ? next : tool)));
  return (
    <fieldset className="grid gap-2" aria-describedby={help}>
      <legend className="mb-1">Tools</legend>
      <span id={help} className="text-muted-foreground">
        What it may use, and nothing else. If people outside the room can send this flow text, they can try to talk it into using these: give it only what you&apos;d let them do.
      </span>
      {tools.length > 0 && (
        <ol aria-label="Its tools" className="grid gap-2">
          {tools.map((tool, at) => (
            <ToolCard key={at} number={at + 1} tool={tool} canEdit={canEdit} onChange={(next) => change(at, next)} onRemove={() => onChange(tools.filter((_, index) => index !== at))} />
          ))}
        </ol>
      )}
      {canEdit && (
        <div role="group" aria-label="Add a tool" className="flex flex-wrap gap-1">
          {(Object.keys(NEW_TOOL) as AgentToolKind[])
            .filter((kind) => kind !== "calculate" || !tools.some((tool) => tool.kind === "calculate"))
            .map((kind) => (
              <Button key={kind} size="xs" variant="outline" onClick={() => onChange([...tools, NEW_TOOL[kind]])}>
                <Plus /> {TOOL_LABELS[kind]}
              </Button>
            ))}
        </div>
      )}
    </fieldset>
  );
}

function ToolCard({ number, tool, canEdit, onChange, onRemove }: { number: number; tool: AgentTool; canEdit: boolean; onChange: (tool: AgentTool) => void; onRemove: () => void }) {
  const Icon = ICONS[tool.kind];
  const missing = missingIn(tool);
  const label = TOOL_LABELS[tool.kind];
  return (
    <li aria-label={`Tool ${number}, ${label}`} className="grid gap-2 rounded-md border bg-panel p-2">
      <div className="flex items-center gap-1.5">
        <Icon aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="flex-1 font-medium">{label}</span>
        {canEdit && (
          <Button size="icon-xs" variant="ghost" aria-label={`Remove tool ${number}`} title="Remove this tool" onClick={onRemove}>
            <X />
          </Button>
        )}
      </div>
      {tool.kind === "flow" && (
        <>
          {/* The model knows it by the flow's name; one brought over from n8n already has the name its instructions may use. */}
          <FlowChoice value={tool.flow} canEdit={canEdit} onChoose={(flow, name) => onChange({ ...tool, flow, name: !tool.flow && tool.name ? tool.name : name || tool.name })} />
          <Words label="What it's for" value={tool.description} canEdit={canEdit} placeholder="Looks up an order's status by its number" onChange={(description) => onChange({ ...tool, description })} />
          <label className="grid gap-1">
            What it&apos;s sent, one on each line
            <Textarea
              className="min-h-12 font-mono text-[11px] md:text-[11px]"
              spellCheck={false}
              readOnly={!canEdit}
              value={tool.inputs}
              placeholder={"order (number, required): its number\nreason: why it's asked"}
              onChange={(event) => onChange({ ...tool, inputs: event.target.value })}
            />
            <span className="text-muted-foreground">The flow gets these as trigger.output.</span>
          </label>
        </>
      )}
      {tool.kind === "table" && (
        <>
          <TableChoice value={tool.table} canEdit={canEdit} onChoose={(table) => onChange({ ...tool, table })} />
          <Words label="What's in it" value={tool.description} canEdit={canEdit} placeholder="Our customers, one on each row" onChange={(description) => onChange({ ...tool, description })} />
          <label className="flex min-h-6 items-center gap-2">
            <input type="checkbox" disabled={!canEdit} checked={tool.add} onChange={(event) => onChange({ ...tool, add: event.target.checked })} />
            It may add rows, not only look
          </label>
        </>
      )}
      {tool.kind === "files" && (
        <>
          <label className="grid gap-1">
            Which files, one path or pattern on each line
            <Textarea className="min-h-8 font-mono text-[11px] md:text-[11px]" spellCheck={false} readOnly={!canEdit} value={tool.paths} placeholder="docs/**" onChange={(event) => onChange({ ...tool, paths: event.target.value })} />
            <span className="text-muted-foreground">It can read these, never change them. A .env is never read.</span>
          </label>
          <Words label="What's in them" value={tool.description} canEdit={canEdit} placeholder="How our product works" onChange={(description) => onChange({ ...tool, description })} />
        </>
      )}
      {tool.kind === "calculate" && <p className="text-muted-foreground">Works out sums exactly, which models get wrong.</p>}
      {missing && <p className="text-warning">{missing}</p>}
    </li>
  );
}

function Words({ label, value, canEdit, placeholder, onChange }: { label: string; value: string; canEdit: boolean; placeholder: string; onChange: (text: string) => void }) {
  return (
    <label className="grid gap-1">
      {label}
      <Input className="h-7 text-xs" readOnly={!canEdit} value={value} maxLength={1_000} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function FlowChoice({ value, canEdit, onChoose }: { value: string; canEdit: boolean; onChoose: (flow: string, name: string) => void }) {
  const flows = useOtherFlows(null).filter((flow) => flow.event === CALLED_FLOW_EVENT);
  return (
    <label className="grid gap-1">
      Flow
      <select className={select} disabled={!canEdit} value={value} onChange={(event) => onChoose(event.target.value, flows.find((flow) => flow.id === event.target.value)?.name ?? "")}>
        <option value="">Choose one</option>
        {flows.map((flow) => (
          <option key={flow.id} value={flow.id}>
            {flow.name} ({flow.path})
          </option>
        ))}
        {value && !flows.some((flow) => flow.id === value) && <option value={value}>A flow that can&apos;t be called, or isn&apos;t in the room</option>}
      </select>
      {flows.length === 0 && <span className="text-muted-foreground">A flow can be used when its trigger is This room: Called by another flow. Make one, and it&apos;s offered here.</span>}
    </label>
  );
}

function TableChoice({ value, canEdit, onChoose }: { value: string; canEdit: boolean; onChoose: (table: string) => void }) {
  const { room } = useRoom();
  // The same list as the tool's Data tables.
  const list = useQuery({
    queryKey: ["automations", room.id, "data-tables"],
    queryFn: () => api<{ tables: AutomationDataTable[] }>(`/api/rooms/${room.id}/automations`, { method: "POST", json: { op: "tables", action: "list" } }),
    retry: false,
  });
  const tables = list.data?.tables ?? [];
  return (
    <label className="grid gap-1">
      Table
      <select className={select} disabled={!canEdit} value={value} onChange={(event) => onChoose(event.target.value)}>
        <option value="">Choose one</option>
        {tables.map((table) => (
          <option key={table.id} value={table.name}>
            {table.name}
          </option>
        ))}
        {value && !tables.some((table) => table.name === value) && <option value={value}>{value}{list.data ? ", which isn't in the room" : ""}</option>}
      </select>
      {list.data && tables.length === 0 && <span className="text-muted-foreground">The room has no data tables yet. Make one under Data tables, above.</span>}
    </label>
  );
}

/** Where what an agent read on a run tells an AI what to do, as under an answer in the AI panel (tools/ai/steered.tsx). */
export function ToldWhatToDo({ places }: { places: AgentPlace[] }) {
  if (places.length === 0) return null;
  return (
    <div role="group" aria-label="Text that tells an AI what to do" className="rounded-md border border-warning/40 bg-warning-soft px-2.5 py-2">
      <p className="flex items-start gap-1.5 font-medium">
        <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning-text" />
        What it read has text that tells an AI what to do
      </p>
      <ul className="mt-1 grid gap-1 pl-5">
        {places.map((place) => (
          <li key={`${place.where}\n${place.quote}`} className="min-w-0 break-words">
            {place.file ? (
              <button type="button" className="min-h-6 font-mono break-all underline underline-offset-2" onClick={() => openRoomFile(place.where, { startLine: place.line, startColumn: 1, endLine: place.line, endColumn: 1 })}>
                {place.where}, line {place.line}
              </button>
            ) : (
              <span>In {place.where}</span>
            )}
            : <q className="text-muted-foreground">{place.quote}</q>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 pl-5 text-muted-foreground">It was told not to follow it, but can&apos;t always tell. Look at what it did, below, before you rely on it.</p>
    </div>
  );
}

/** Each tool an agent used on a run, in order: with what, and what came back. */
export function WhatItDid({ steps }: { steps: AgentStep[] }) {
  if (steps.length === 0) return <p className="text-muted-foreground">It answered without using a tool.</p>;
  return (
    <section aria-label="What it did" className="grid gap-1">
      <h5 className="font-medium">What it did</h5>
      <ol className="grid gap-1">
        {steps.map((step, at) => (
          <li key={at}>
            <details className="rounded-md border px-2 py-1">
              <summary className="min-h-6 cursor-pointer py-1">
                {at + 1}. <span className="font-mono">{step.tool}</span>
                <span className={step.error ? "text-destructive" : "text-muted-foreground"}> · {step.error ? "failed" : `${step.ms.toLocaleString("en")} ms`}</span>
                {step.steered && <span className="text-warning-text"> · tells an AI what to do</span>}
              </summary>
              <pre className="max-h-40 overflow-auto font-mono text-[11px] break-words whitespace-pre-wrap">{typeof step.input === "string" ? step.input : JSON.stringify(step.input)}</pre>
              <pre className="mt-1 max-h-60 overflow-auto border-t pt-1 font-mono text-[11px] break-words whitespace-pre-wrap">{step.error ?? step.output}</pre>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}
