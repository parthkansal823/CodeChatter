/** Where a table's rows would be when none is open: how to start in an empty database, or what to pick. */
import { FlaskConical, Loader2, MousePointerClick, Plus, SearchX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

import type { Connection } from "./connection";
import { DATA_FILES_ICON, ENGINES } from "./engines";
import { sampleFor } from "./samples";

type Props = {
  connection: Connection;
  /** How many it has; null while that isn't known. */
  tables: number | null;
  /** The one that was open, when it's been deleted since. */
  gone: string | null;
  onSample: (() => void) | null;
  adding: boolean;
  onNew: (() => void) | null;
};

export function NothingOpen({ connection, tables, gone, onSample, adding, onNew }: Props) {
  const { engine, dataFiles } = connection;
  const info = ENGINES[engine];
  if (tables === null) return null;
  if (dataFiles && tables === 0)
    return (
      <EmptyState icon={DATA_FILES_ICON} tone="green" size="panel" title="No data files yet">
        <p>Put a CSV, Parquet or JSON file in the room, and look through it here or query it with SQL.</p>
      </EmptyState>
    );
  if (tables === 0)
    return (
      <EmptyState
        icon={info.icon}
        tone={info.tone}
        title={`Nothing in ${connection.path ? "this file" : info.name} yet`}
        actions={
          <>
            {onSample && (
              <Button disabled={adding} onClick={onSample}>
                {adding ? <Loader2 className="animate-spin" /> : <FlaskConical />} Add sample data
              </Button>
            )}
            {onNew && (
              <Button variant="outline" onClick={onNew}>
                <Plus /> New {info.things.one}
              </Button>
            )}
          </>
        }
      >
        <p>What your code saves here shows up as it&apos;s made.{onSample && ` To try it out now, add a small shop: ${sampleFor(engine).tables}.`}</p>
      </EmptyState>
    );
  if (gone)
    return (
      <EmptyState icon={SearchX} size="panel" title={`${gone} isn't there any more`}>
        <p>It was deleted or renamed. Pick another from the list.</p>
      </EmptyState>
    );
  return (
    <EmptyState icon={MousePointerClick} size="panel" title={`Pick a ${dataFiles ? "file" : info.things.one} from the list`}>
      <p>{engine === "redis" ? "Its value, type and expiry show here." : "Its rows show here, to sort, filter and follow."}</p>
    </EmptyState>
  );
}
