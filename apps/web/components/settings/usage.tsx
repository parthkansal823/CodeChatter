/** What the organisation's rooms used over the last 7, 30 or 90 days (contracts/org-usage.ts): runs, the AI and how long sandboxes were up, by day, room and person, and the month's AI tokens and sandbox hours against their limits. */
"use client";

import { USAGE_PERIODS, type OrgUsage, type UsageCounts } from "@codechatter/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, Lock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { downloadText } from "@/components/interviews/format";
import { DayColumns, dayName } from "@/components/settings/day-columns";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Stat, StatRow } from "@/components/ui/stat";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

const ONLY_ADMINS = "Only the organisation's owners and admins can see what it uses.";
const inFull = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const figure = (value: number) => (value < 10_000 ? inFull.format(value) : compact.format(value));
const duration = (seconds: number) => (seconds < 60 ? `${seconds} s` : seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 360) / 10} h`);

const hours = (value: number) => `${inFull.format(Math.round(value * 10) / 10)} h`;

/** What the month has used of one of the policy's limits, or that there's no limit. */
function MonthLimit({ name, title, meter, used, limit, show, none, said }: {
  name: string;
  title: string;
  meter: string;
  used: number;
  limit: number | null;
  show: (value: number) => string;
  none: string;
  said: { spent: string; nearly: string; fine: string };
}) {
  if (limit === null) {
    return (
      <p className="text-muted-foreground">
        {none} <Link href="/settings/policies" className="text-foreground underline underline-offset-2">Set one in Policies</Link>
      </p>
    );
  }
  const share = used / limit;
  return (
    <section aria-label={name} className="surface grid content-start gap-1.5 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-medium">{title}</h2>
        <p className="text-xs text-muted-foreground">
          <strong className="font-medium text-foreground">{show(used)}</strong> of {show(limit)}
        </p>
      </div>
      <div role="meter" aria-label={meter} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-foreground")} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{share >= 1 ? said.spent : share >= 0.8 ? said.nearly : said.fine}</p>
    </section>
  );
}

function MonthLimits({ month }: { month: OrgUsage["month"] }) {
  const resets = new Date(month.resetsAt).toLocaleDateString(undefined, { timeZone: "UTC", day: "numeric", month: "long" });
  const up = Math.round(month.sandboxSeconds / 360) / 10;
  const both = month.budget !== null && month.sandboxHours !== null;
  return (
    <div className={cn("grid gap-3 *:min-w-0", both && "gap-5 md:grid-cols-2")}>
      <MonthLimit
        name="The month's AI budget"
        title="AI tokens this month"
        meter="AI tokens used of the month's budget"
        used={month.aiTokens}
        limit={month.budget}
        show={(value) => inFull.format(value)}
        none={`${inFull.format(month.aiTokens)} AI tokens so far this month, with no monthly budget.`}
        said={{ spent: `The budget is used up, so the AI is paused in every room until ${resets}.`, nearly: `Nearly used up. The AI pauses at the budget, and starts again on ${resets}.`, fine: `Starts again on ${resets}.` }}
      />
      <MonthLimit
        name="The month's sandbox hours"
        title="Sandbox hours this month"
        meter="Sandbox hours used of the month's limit"
        used={up}
        limit={month.sandboxHours}
        show={hours}
        none={`${duration(month.sandboxSeconds)} of sandboxes so far this month, with no monthly limit.`}
        said={{ spent: `The hours are used up, so sandboxes that have stopped can't start until ${resets}.`, nearly: `Nearly used up. After the limit, sandboxes that have stopped can't start until ${resets}.`, fine: `Starts again on ${resets}.` }}
      />
    </div>
  );
}

function Most({ title, first, sandboxes = false, rows }: { title: string; first: string; sandboxes?: boolean; rows: Array<UsageCounts & { sandboxSeconds?: number; key: string; name: string; href?: string }> }) {
  return (
    <section className="surface grid min-w-0 content-start gap-2 p-5">
      <h2 className="font-medium">{title}</h2>
      <Table aria-label={title}>
        <TableHeader><TableRow><TableHead>{first}</TableHead><TableHead className="text-right">Runs</TableHead>{sandboxes ? <TableHead className="text-right">Sandbox up</TableHead> : <TableHead className="text-right">AI requests</TableHead>}<TableHead className="text-right">AI tokens</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell className="max-w-48 truncate" title={row.name}>{row.href ? <a href={row.href} className="hover:underline">{row.name}</a> : row.name}</TableCell>
              <TableCell className="text-right tabular-nums">{inFull.format(row.runs)}</TableCell>
              <TableCell className="text-right tabular-nums">{sandboxes ? duration(row.sandboxSeconds ?? 0) : inFull.format(row.aiRequests)}</TableCell>
              <TableCell className="text-right tabular-nums">{inFull.format(row.aiTokens)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function asCsv(usage: OrgUsage): string {
  const rows = usage.days.map((day) => [day.day, day.people, day.runs, day.runSeconds, day.aiRequests, day.aiTokens, day.sandboxSeconds].join(","));
  return ["day_utc,people,runs,run_seconds,ai_requests,ai_tokens,sandbox_seconds", ...rows].join("\r\n");
}

function OrganisationUsage({ org }: { org: { id: string; name: string; slug: string } }) {
  const [days, setDays] = useState<(typeof USAGE_PERIODS)[number]>(30);
  const [table, setTable] = useState(false);
  const query = useQuery({ queryKey: ["org-usage", org.id, days], queryFn: () => api<OrgUsage>(`/api/orgs/${encodeURIComponent(org.id)}/usage?days=${days}`), retry: false, placeholderData: keepPreviousData });
  const usage = query.data;
  const quiet = usage && usage.totals.runs === 0 && usage.totals.aiRequests === 0 && usage.totals.sandboxSeconds === 0;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Usage" description={`What the rooms in ${org.name} have used. Counts only: not what was run or asked.`} />
      <div className="grid gap-6 px-5 py-6 sm:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Over the last" className="flex rounded-lg bg-secondary p-[3px] text-sm">
            {USAGE_PERIODS.map((period) => (
              <button key={period} type="button" role="radio" aria-checked={days === period} onClick={() => setDays(period)} className={cn("h-7 rounded-md px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring", days === period ? "bg-card font-medium shadow-raised" : "text-muted-foreground hover:text-foreground")}>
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
          <div aria-busy={query.isPlaceholderData} className={cn("grid gap-6 transition-opacity", query.isPlaceholderData && "opacity-60")}>
            <StatRow label="Totals">
              <Stat label="People" value={figure(usage.totals.people)} />
              <Stat label="Rooms" value={figure(usage.totals.rooms)} />
              <Stat label="Runs" value={figure(usage.totals.runs)} />
              <Stat label="Time running" value={duration(usage.totals.runSeconds)} />
              <Stat label="Sandboxes up" value={<span title="How long the rooms' sandboxes were on, added together. An idle one stops by itself.">{duration(usage.totals.sandboxSeconds)}</span>} />
              <Stat label="AI tokens" value={<span title={inFull.format(usage.totals.aiTokens)}>{figure(usage.totals.aiTokens)}</span>} />
            </StatRow>
            <MonthLimits month={usage.month} />
            {quiet ? (
              <p className="text-muted-foreground">Nothing was run and the AI wasn&apos;t used in these days. Runs, tests and AI requests show here as they happen.</p>
            ) : (
              <>
                <div className="grid gap-5 *:min-w-0 md:grid-cols-2">
                  <div className="surface p-5"><DayColumns title="Runs a day" unit={["run", "runs"]} points={usage.days.map((day) => ({ day: day.day, value: day.runs }))} /></div>
                  <div className="surface p-5"><DayColumns title="AI tokens a day" unit={["token", "tokens"]} points={usage.days.map((day) => ({ day: day.day, value: day.aiTokens }))} /></div>
                </div>
                <div className="grid justify-items-start gap-3">
                  <Button size="sm" variant="ghost" className="-ml-3" aria-expanded={table} onClick={() => setTable(!table)}>{table ? "Hide the days as a table" : "Show the days as a table"}</Button>
                  {table && (
                    <Table aria-label="Usage by day">
                      <TableHeader><TableRow><TableHead>Day (UTC)</TableHead><TableHead className="text-right">People</TableHead><TableHead className="text-right">Runs</TableHead><TableHead className="text-right">Time running</TableHead><TableHead className="text-right">Sandboxes up</TableHead><TableHead className="text-right">AI requests</TableHead><TableHead className="text-right">AI tokens</TableHead></TableRow></TableHeader>
                      <TableBody>
                        {usage.days.filter((day) => day.runs > 0 || day.aiRequests > 0 || day.sandboxSeconds > 0).reverse().map((day) => (
                          <TableRow key={day.day}>
                            <TableCell>{dayName(day.day, true)}</TableCell>
                            {[inFull.format(day.people), inFull.format(day.runs), duration(day.runSeconds), duration(day.sandboxSeconds), inFull.format(day.aiRequests), inFull.format(day.aiTokens)].map((cell, index) => <TableCell key={index} className="text-right tabular-nums">{cell}</TableCell>)}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </div>
                <div className="grid gap-5 *:min-w-0 md:grid-cols-2">
                  <Most title="Rooms using the most" first="Room" sandboxes rows={usage.rooms.map((room) => ({ ...room, key: room.id, name: room.name ?? `${room.id} (deleted)`, href: room.name ? `/rooms/${room.id}` : undefined }))} />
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
  return <><PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Usage" description="What your organisation's rooms have used." /><EmptyState icon={Lock} title="For owners and admins">{ONLY_ADMINS}</EmptyState></>;
}
