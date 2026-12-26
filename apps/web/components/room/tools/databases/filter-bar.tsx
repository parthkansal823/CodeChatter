/** The filters on a table's rows, as chips to take off again, and the little form that adds one. */
"use client";

import { FILTER_OPS, type FilterOp, type TableColumn, type TableFilter } from "@codechatter/contracts";
import { Filter, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const needsValue = (op: FilterOp) => op !== "is empty" && op !== "is not empty";
export const MOST_FILTERS = 8;

export function FilterBar({ columns, filters, onChange }: { columns: TableColumn[]; filters: TableFilter[]; onChange: (filters: TableFilter[]) => void }) {
  const [open, setOpen] = useState(false);
  const [column, setColumn] = useState("");
  const [op, setOp] = useState<FilterOp>("contains");
  const [value, setValue] = useState("");
  const chosen = columns.some((c) => c.name === column) ? column : (columns[0]?.name ?? "");
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || (needsValue(op) && !value)) return;
    onChange([...filters, { column: chosen, op, value: needsValue(op) ? value : "" }]);
    setValue("");
    setOpen(false);
  };
  return (
    <>
      {filters.map((filter, i) => (
        <span key={i} className="inline-flex h-6 max-w-64 items-center gap-1 rounded-md bg-selected pl-2 text-xs">
          <span className="truncate">
            <span className="font-mono">{filter.column}</span> {filter.op} {needsValue(filter.op) && <span className="font-mono">{filter.value}</span>}
          </span>
          <Button size="icon-xs" variant="ghost" aria-label={`Remove the filter on ${filter.column}`} onClick={() => onChange(filters.filter((_, at) => at !== i))}>
            <X />
          </Button>
        </span>
      ))}
      {filters.length < MOST_FILTERS && columns.length > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="xs" variant="ghost">
              <Filter /> Filter
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-3">
            <form onSubmit={add} className="grid gap-2" aria-label="Add a filter">
              <Select value={chosen} onValueChange={setColumn}>
                <SelectTrigger size="sm" aria-label="Column" className="w-full font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {columns.map((c) => (
                    <SelectItem key={c.name} value={c.name} className="font-mono text-xs">
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={op} onValueChange={(next) => setOp(next as FilterOp)}>
                <SelectTrigger size="sm" aria-label="Condition" className="w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FILTER_OPS.map((name) => (
                    <SelectItem key={name} value={name} className="text-xs">
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {needsValue(op) && <Input aria-label="Value" autoFocus value={value} placeholder="Value" className="h-8 font-mono text-xs" onChange={(e) => setValue(e.target.value)} />}
              <Button size="sm" type="submit" disabled={needsValue(op) && !value}>
                Add filter
              </Button>
            </form>
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
