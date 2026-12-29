/** The times of the week when someone's status is Do not disturb by itself (contracts: quiet-hours.ts). */
"use client";

import { QUIET_TIMES_MAX, QuietHours, type QuietTimes } from "@codechatter/contracts";
import { Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError } from "@/lib/api";

import { DAY_NAME, endsNextDay, isAllDay, WEEK } from "./quiet-hours-words";
import { useSetQuietHours } from "./use-status";

const NIGHT: QuietTimes = { days: [...WEEK], from: "22:00", to: "08:00" };
type Row = QuietTimes & { key: number };

export function QuietHoursForm({ kept, onDone }: { kept: QuietHours | null; onDone: () => void }) {
  const id = useId();
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [zone, setZone] = useState(kept?.zone ?? here);
  const [rows, setRows] = useState<Row[]>(() => (kept?.times.length ? kept.times : [NIGHT]).map((times, key) => ({ ...times, key })));
  const [wrong, setWrong] = useState("");
  const save = useSetQuietHours();
  const change = (key: number, values: Partial<QuietTimes>) => {
    setWrong("");
    setRows((before) => before.map((row) => (row.key === key ? { ...row, ...values } : row)));
  };
  const send = (hours: QuietHours, done: string) =>
    save.mutate(hours, {
      onSuccess: () => {
        toast.success(done);
        onDone();
      },
      onError: (error) => setWrong(error instanceof ApiError ? (error.errors?.[0]?.message ?? error.detail) : "It wasn't saved. Check your connection and try again."),
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const hours = QuietHours.safeParse({ times: rows.map(({ days, from, to }) => ({ days, from, to })), zone });
    if (hours.success) send(hours.data, "Your schedule is saved.");
    else setWrong(hours.error.issues[0]?.message ?? "Check the times.");
  };

  return (
    <form method="post" onSubmit={submit} className="grid gap-4">
      {rows.map((row, index) => {
        const allDay = isAllDay(row);
        const label = rows.length > 1 ? `Times ${index + 1}` : "Times";
        return (
          <fieldset key={row.key} aria-label={label} className="grid min-w-0 gap-2.5 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <ToggleGroup type="multiple" variant="outline" size="sm" aria-label="Days it begins on" value={row.days.map(String)} onValueChange={(days) => change(row.key, { days: days.map(Number) })} className="w-full">
                {WEEK.map((day) => (
                  <ToggleGroupItem key={day} value={String(day)} aria-label={DAY_NAME[day]} title={DAY_NAME[day]} className="flex-1 px-0 max-sm:h-10">{DAY_NAME[day].slice(0, 2)}</ToggleGroupItem>
                ))}
              </ToggleGroup>
              {rows.length > 1 && <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${label.toLowerCase()}`} title="Remove" onClick={() => setRows((before) => before.filter((one) => one.key !== row.key))}><Trash2 /></Button>}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {!allDay && (
                <>
                  <Label className="gap-2 text-xs font-normal">From <Input type="time" required value={row.from} onChange={(event) => change(row.key, { from: event.target.value })} className="h-8 w-28 text-xs" /></Label>
                  <Label className="gap-2 text-xs font-normal">to <Input type="time" required value={row.to} onChange={(event) => change(row.key, { to: event.target.value })} className="h-8 w-28 text-xs" /></Label>
                </>
              )}
              <Label htmlFor={`${id}-all-${row.key}`} className="min-h-6 cursor-pointer gap-2 text-xs font-normal"><Checkbox id={`${id}-all-${row.key}`} checked={allDay} onCheckedChange={(on) => change(row.key, on ? { from: "00:00", to: "00:00" } : { from: NIGHT.from, to: NIGHT.to })} /> All day</Label>
              {endsNextDay(row) && <span className="text-xs text-muted-foreground">Ends the next day.</span>}
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 [overflow-wrap:anywhere]">By the clock in {zone.replaceAll("_", " ")}.{zone !== here && <> <button type="button" className="min-h-6 text-foreground underline underline-offset-2" onClick={() => setZone(here)}>Use {here.replaceAll("_", " ")}, where you are now</button></>}</span>
        {rows.length < QUIET_TIMES_MAX && <Button type="button" size="xs" variant="ghost" onClick={() => setRows((before) => [...before, { days: [6, 0], from: "00:00", to: "00:00", key: Math.max(...before.map((row) => row.key)) + 1 }])}><Plus /> Add other times</Button>}
      </div>
      {wrong && <p role="alert" className="text-xs text-destructive-text">{wrong}</p>}
      <DialogFooter>
        {kept && <Button type="button" variant="outline" disabled={save.isPending} className="sm:mr-auto" onClick={() => send({ times: [], zone }, "Your schedule is off.")}>Turn off</Button>}
        <Button type="button" variant="ghost" disabled={save.isPending} onClick={onDone}>Back</Button>
        <Button type="submit" variant="brand" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save schedule"}</Button>
      </DialogFooter>
    </form>
  );
}
