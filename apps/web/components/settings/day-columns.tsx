/** One measure by day, as columns: the day under the pointer (or chosen with the arrow keys) is read out above them. The same numbers are in the page's table. */
"use client";

import { useId, useState, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

import { niceTop } from "./nice-top";

const inFull = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const axis = (value: number) => (value < 10_000 ? inFull.format(value) : compact.format(value));
/** "2026-12-26" as people write it, in the day's own (UTC) date. */
export const dayName = (day: string, year = false) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "short", ...(year && { year: "numeric" }) });

export function DayColumns({ title, unit, points }: { title: string; unit: [one: string, many: string]; points: Array<{ day: string; value: number }> }) {
  const id = useId();
  const [at, setAt] = useState<number | null>(null);
  const top = niceTop(Math.max(0, ...points.map((point) => point.value)));
  const total = points.reduce((sum, point) => sum + point.value, 0);
  // A shorter period can be picked while a later column is chosen.
  const shown = at === null ? undefined : points[at];
  const said = (value: number) => `${inFull.format(value)} ${value === 1 ? unit[0] : unit[1]}`;
  const onKeyDown = (event: KeyboardEvent) => {
    const last = points.length - 1;
    const to = { ArrowLeft: Math.max(0, (at ?? points.length) - 1), ArrowRight: Math.min(last, (at ?? -1) + 1), Home: 0, End: last }[event.key];
    if (event.key === "Escape") setAt(null);
    if (to === undefined) return;
    event.preventDefault();
    setAt(to);
  };
  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`${id}-title`} className="font-medium">{title}</h2>
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {shown ? (
            <>
              <strong className="font-medium text-foreground">{said(shown.value)}</strong> on {dayName(shown.day)}
            </>
          ) : (
            said(total)
          )}
        </p>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-[11px] text-muted-foreground tabular-nums">
        <div aria-hidden className="flex h-32 flex-col items-end justify-between leading-none">
          <span>{axis(top)}</span>
          <span>{axis(top / 2)}</span>
          <span>0</span>
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label={`${title}: ${said(total)} over ${points.length} days. Use the arrow keys to read each day.`}
          onKeyDown={onKeyDown}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
          className="relative my-[5px] flex h-[118px] items-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        >
          <span aria-hidden className="absolute inset-x-0 top-0 border-t" />
          <span aria-hidden className="absolute inset-x-0 top-1/2 border-t" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 border-t" />
          {points.map((point, index) => (
            // The whole band answers the pointer, not only the column.
            <div key={point.day} aria-hidden data-day={point.day} onPointerEnter={() => setAt(index)} className="relative flex min-w-0 flex-1 items-end justify-center px-px">
              {point.value > 0 && <span className={cn("w-full max-w-6 rounded-t-[4px]", at === index ? "bg-brand" : "bg-foreground")} style={{ height: `max(2px, ${(point.value / top) * 100}%)` }} />}
            </div>
          ))}
        </div>
        <span />
        <div aria-hidden className="flex justify-between pt-1">
          <span>{points[0] && dayName(points[0].day)}</span>
          <span>{points.at(-1) && dayName(points.at(-1)!.day)}</span>
        </div>
      </div>
    </section>
  );
}
