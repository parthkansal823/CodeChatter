/** The tables drawn with how they refer to each other, from the database itself, to look at or keep in the room as a Mermaid file. */
"use client";

import type { DatabaseSchema } from "@codechatter/contracts";
import { Save, Workflow } from "lucide-react";
import { useMemo } from "react";

import { MermaidPreview } from "@/components/room/editor/mermaid-preview";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

import { erDiagram } from "./er-diagram";
import { plural } from "./results";

export function DiagramTab({ name, schema, onSave }: { name: string; schema: DatabaseSchema | undefined; onSave: ((text: string) => void) | null }) {
  const drawn = useMemo(() => (schema ? erDiagram(schema) : null), [schema]);
  if (!schema || !drawn) return null;
  if (drawn.shown === 0)
    return (
      <EmptyState icon={Workflow} tone="violet" size="panel" title="No tables to draw yet">
        <p>Once there are tables, this shows them and the foreign keys that join them.</p>
      </EmptyState>
    );
  const left = schema.tables.filter((table) => table.detail !== "view").length - drawn.shown;
  return (
    <>
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1 text-xs text-muted-foreground">
        <p className="mr-auto">
          {plural(drawn.shown, "table")}, {plural(drawn.links, "foreign key")}
          {left > 0 && `. ${left} more ${left === 1 ? "isn't" : "aren't"} drawn`}
          {drawn.links === 0 && drawn.shown > 1 && ": nothing says how these tables belong together"}
        </p>
        {onSave && (
          <Button size="xs" variant="outline" onClick={() => onSave(drawn.text)}>
            <Save /> Save in the room
          </Button>
        )}
      </div>
      <MermaidPreview text={drawn.text} name={`${name}.mmd`} onShowLine={() => {}} cacheKey={`database:${name}`} />
    </>
  );
}
