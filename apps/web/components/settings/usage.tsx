/** What the organisation's rooms used over the last 7, 30 or 90 days (contracts/org-usage.ts): runs and the AI, by day, room and person, and the month's AI tokens against the budget. */
"use client";

import { USAGE_PERIODS, type OrgUsage, type UsageCounts } from "@codechatter/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { downloadText } from "@/components/interviews/format";
import { DayColumns, dayName } from "@/components/settings/day-columns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

const ONLY_ADMINS = "Only the organisation's owners and admins can see what it uses.";
const inFull = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const figure = (value: number) => (value < 10_000 ? inFull.format(value) : compact.format(value));
const duration = (seconds: number) => (seconds < 60 ? `${seconds} s` : seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 360) / 10} h`);

function Figure({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold" title={title}>{value}</dd>
    </div>
  );
}

function Budget({ month }: { month: OrgUsage["month"] }) {
  const resets = new Date(month.resetsAt).toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "long" });
  if (month.budget === null) {
    return (
      <p className="text-muted-foreground">
        {inFull.format(month.aiTokens)} AI tokens so far this month, with no monthly budget. <Link href="/settings/policies" className="text-foreground underline underline-offset-2">Set one in Policies</Link>
      </p>
    );
  }
  const share = month.aiTokens / month.budget;
  return (
    <section aria-label="The month's AI budget" className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-medium">AI tokens this month</h2>
        <p className="text-xs text-muted-foreground">
          <strong className="font-medium text-foreground">{inFull.format(month.aiTokens)}</strong> of {inFull.format(month.budget)}
        </p>
      </div>
      <div role="meter" aria-label="AI tokens used of the month's budget" aria-valuemin={0} aria-valuemax={month.budget} aria-valuenow={Math.min(month.aiTokens, month.budget)} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-foreground")} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{share >= 1 ? `The budget is used up, so the AI is paused in every room until ${resets}.` : share >= 0.8 ? `Nearly used up. The AI pauses at the budget, and starts again on ${resets}.` : `Starts again on ${resets}.`}</p>
    </section>
  );
}

function Most({ title, first, rows }: { title: string; first: string; rows: Array<UsageCounts & { key: string; name: string; href?: string }> }) {
  return (
    <section className="grid min-w-0 gap-2">
      <h2 className="font-medium">{title}</h2>
      <Table aria-label={title}>
        <TableHeader><TableRow><TableHead>{first}</TableHead><TableHead className="text-right">Runs</TableHead><TableHead className="text-right">AI requests</TableHead><TableHead className="text-right">AI tokens</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell className="max-w-48 truncate" title={row.name}>{row.href ? <a href={row.href} className="hover:underline">{row.name}</a> : row.name}</TableCell>
              <TableCell className="text-right tabular-nums">{inFull.format(row.runs)}</TableCell>
              <TableCell className="text-right tabular-nums">{inFull.format(row.aiRequests)}</TableCell>
              <TableCell className="text-right tabular-nums">{inFull.format(row.aiTokens)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function asCsv(usage: OrgUsage): string {
  const rows = usage.days.map((day) => [day.day, day.people, day.runs, day.runSeconds, day.aiRequests, day.aiTokens].join(","));
  return ["day_utc,people,runs,run_seconds,ai_requests,ai_tokens", ...rows].join("\r\n");
}

function OrganisationUsage({ org }: { org: { id: string; name: string; slug: string } }) {
  const [days, setDays] = useState<(typeof USAGE_PERIODS)[number]>(30);
  const [table, setTable] = useState(false);
  const query = useQuery({ queryKey: ["org-usage", org.id, days], queryFn: () => api<OrgUsage>(`/api/orgs/${encodeURIComponent(org.id)}/usage?days=${days}`), retry: false, placeholderData: keepPreviousData });
  const usage = query.data;
  const quiet = usage && usage.totals.runs === 0 && usage.totals.aiRequests === 0;
  return (
    <>
      <PageHeader title="Usage" description={`What the rooms in ${org.name} have used. Counts only: not what was run or asked.`} />
      <div className="grid max-w-5xl gap-8 px-6 py-6 sm:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Over the last" className="flex rounded-md border p-0.5 text-xs">
            {USAGE_PERIODS.map((period) => (
              <button key={period} type="button" role="radio" aria-checked={days === period} onClick={() => setDays(period)} className={cn("min-h-6 rounded-sm px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring", days === period ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground")}>
                {period} days
              </button>
            ))}
          </div>
          {usage && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => downloadText(`usage-${org.slug.replace(/[^\w-]+/g, "-")}-${usage.days.at(-1)?.day ?? "today"}.csv`, asCsv(usage), "text/csv")}>
              <Download /> Download as CSV
            </Button>
          )}
        </div>
        {query.isPending ? (
          <div role="status" aria-label="Loading the usage" className="grid gap-4"><Skeleton className="h-12 w-full" /><Skeleton className="h-40 w-full" /></div>
        ) : query.isError || !usage ? (
          <div className="grid justify-items-start gap-2">
            <p role="alert" className="text-muted-foreground">{query.error instanceof ApiError ? query.error.detail : "Couldn't reach the server. Try again."}</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : (
          <div aria-busy={query.isPlaceholderData} className={cn("grid gap-8 transition-opacity", query.isPlaceholderData && "opacity-60")}>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <Figure label="People" value={figure(usage.totals.people)} />
              <Figure label="Rooms" value={figure(usage.totals.rooms)} />
              <Figure label="Runs" value={figure(usage.totals.runs)} />
              <Figure label="Time running" value={duration(usage.totals.runSeconds)} />
              <Figure label="AI tokens" value={figure(usage.totals.aiTokens)} title={inFull.format(usage.totals.aiTokens)} />
            </dl>
            <Budget month={usage.month} />
            {quiet ? (
              <p className="text-muted-foreground">Nothing was run and the AI wasn&apos;t used in these days. Runs, tests and AI requests show here as they happen.</p>
            ) : (
              <>
                <div className="grid gap-8 md:grid-cols-2">
                  <DayColumns title="Runs a day" unit={["run", "runs"]} points={usage.days.map((day) => ({ day: day.day, value: day.runs }))} />
                  <DayColumns title="AI tokens a day" unit={["token", "tokens"]} points={usage.days.map((day) => ({ day: day.day, value: day.aiTokens }))} />
                </div>
                <div className="grid justify-items-start gap-3">
                  <Button size="sm" variant="ghost" className="-ml-3" aria-expanded={table} onClick={() => setTable(!table)}>{table ? "Hide the days as a table" : "Show the days as a table"}</Button>
                  {table && (
                    <Table aria-label="Usage by day">
                      <TableHeader><TableRow><TableHead>Day (UTC)</TableHead><TableHead className="text-right">People</TableHead><TableHead className="text-right">Runs</TableHead><TableHead className="text-right">Time running</TableHead><TableHead className="text-right">AI requests</TableHead><TableHead className="text-right">AI tokens</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {usage.days.filter((day) => day.runs > 0 || day.aiRequests > 0).reverse().map((day) => (
                          <TableRow key={day.day}>
                            <TableCell>{dayName(day.day, true)}</TableCell>
                            {[inFull.format(day.people), inFull.format(day.runs), duration(day.runSeconds), inFull.format(day.aiRequests), inFull.format(day.aiTokens)].map((cell, index) => <TableCell key={index} className="text-right tabular-nums">{cell}</TableCell>)}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
                <div className="grid gap-8 md:grid-cols-2">
                  <Most title="Rooms using the most" first="Room" rows={usage.rooms.map((room) => ({ ...room, key: room.id, name: room.name ?? `${room.id} (deleted)`, href: room.name ? `/rooms/${room.id}` : undefined }))} />
                  <Most title="People using the most" first="Person" rows={usage.people.map((person) => ({ ...person, key: person.id ?? "code", name: person.id === null ? "Code and automations" : person.name ?? "Someone who has left" }))} />
                </div>
              </>
            )}
            {usage.estimated && <p className="text-xs text-muted-foreground">Some of the AI tokens are estimates, as not every model says how many it used.</p>}
          </div>
        )}
      </div>
    </>
  );
}

export function Usage() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  if (org && (org.role === "owner" || org.role === "admin")) return <OrganisationUsage key={org.id} org={org} />;
  return <><PageHeader title="Usage" description="What your organisation's rooms have used." /><p className="px-6 py-6 text-muted-foreground sm:px-8">{ONLY_ADMINS}</p></>;
}
