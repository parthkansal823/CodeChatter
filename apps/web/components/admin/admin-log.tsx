/** The server's own log for its admins: what they did, what happened to accounts, and the addresses that locked them. What people do in their organisations isn't in it. */
"use client";

import { ADMIN_LOCK_DAYS, browserName, type AdminLocks, type AdminLogActions, type AdminLogItem, type AdminLogKind, type AdminLogPage } from "@codechatter/contracts";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

import { actionLabel } from "../settings/audit-actions";
import { dateBound } from "../settings/audit-dates";
import { whatElse, whoDid, whomAbout } from "./admin-log-words";
import { RequestError, date } from "./admin-parts";

const KINDS: Record<AdminLogKind, string> = { admins: "What admins did", accounts: "What happened to accounts", agents: "People's own agents" };
const DAYS: Record<number, string> = { 1: "Last 24 hours", 7: "Last 7 days", 30: "Last 30 days" };
const NOTHING = { what: "", person: "", address: "", from: "", to: "" };
type Filters = typeof NOTHING;

const When = ({ at }: { at: string }) => <time dateTime={at} title={new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "long" })}>{formatRelativeTime(at)}</time>;

/** Many accounts from one address is somebody guessing passwords, which one line of the log at a time doesn't show. */
function LockedAccounts({ address, onAddress }: { address: string; onAddress: (address: string) => void }) {
  const [days, setDays] = useState<number>(1);
  const id = useId();
  const query = useQuery({ queryKey: ["instance-admin", "locks", days], queryFn: ({ signal }) => api<AdminLocks>(`/api/admin/log/locks?days=${days}`, { signal }), placeholderData: keepPreviousData });
  return (
    <section aria-labelledby={`${id}-title`} className="surface grid min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h3 id={`${id}-title`} className="font-medium">Accounts locked, by address</h3><p className="text-xs text-muted-foreground">An account is locked for a while after too many wrong passwords. One address with many accounts is somebody guessing: block it in your provider&apos;s firewall.</p></div>
        <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
          <SelectTrigger size="sm" aria-label="Locked in" className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>{ADMIN_LOCK_DAYS.map((n) => <SelectItem key={n} value={String(n)}>{DAYS[n]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {query.isPending ? <Skeleton className="h-16" /> : query.isError ? <RequestError error={query.error} retry={() => void query.refetch()} /> : !query.data.items.length ? <p role="status" className="text-muted-foreground">No account was locked in the {DAYS[query.data.days]?.toLowerCase()}.</p> : (
        <>
          <div className="max-h-72 overflow-auto">
            <Table aria-label="Accounts locked by address" className="text-xs">
              <TableHeader><TableRow><TableHead className="h-8">Address</TableHead><TableHead className="h-8 text-right">Accounts</TableHead><TableHead className="h-8 text-right">Times</TableHead><TableHead className="h-8">Latest</TableHead><TableHead className="h-8"><span className="sr-only">In the log</span></TableHead></TableRow></TableHeader>
              <TableBody>{query.data.items.map((row) => (
                <TableRow key={row.ip ?? ""}>
                  <TableCell className="font-mono">{row.ip ?? "Not recorded"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{row.accounts}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.locks}</TableCell>
                  <TableCell><When at={row.latest} /></TableCell>
                  <TableCell className="text-right">{row.ip && <Button size="xs" variant="ghost" aria-label={`Show what came from ${row.ip}`} disabled={address === row.ip} onClick={() => onAddress(row.ip!)}>Show</Button>}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
          {query.data.total > query.data.items.length && <p className="text-xs text-muted-foreground">The first {query.data.items.length} of {query.data.total} addresses.</p>}
        </>
      )}
    </section>
  );
}

function EventRow({ event }: { event: AdminLogItem }) {
  const who = whoDid(event);
  const about = whomAbout(event);
  const more = whatElse(event);
  return (
    <TableRow>
      <TableCell className="align-top"><When at={event.at} /></TableCell>
      <TableCell className="max-w-72 min-w-44 align-top whitespace-normal"><div title={event.action} className="font-medium">{actionLabel(event.action)}</div>{more && <div className="text-muted-foreground [overflow-wrap:anywhere]">{more}</div>}</TableCell>
      <TableCell className="max-w-56 min-w-36 align-top whitespace-normal"><div className="[overflow-wrap:anywhere]">{about.name}</div>{about.more && <div className="text-muted-foreground [overflow-wrap:anywhere]">{about.more}</div>}</TableCell>
      <TableCell className="max-w-56 min-w-36 align-top whitespace-normal">{who ? <><div className="[overflow-wrap:anywhere]">{who.name}</div>{who.more && <div className="text-muted-foreground [overflow-wrap:anywhere]">{who.more}</div>}</> : <span className="text-muted-foreground">Themself</span>}</TableCell>
      <TableCell className="max-w-56 align-top whitespace-normal"><div className="font-mono [overflow-wrap:anywhere]">{event.ip ?? "Not recorded"}</div>{event.userAgent && <div title={event.userAgent} className="text-muted-foreground">{browserName(event.userAgent)}</div>}</TableCell>
    </TableRow>
  );
}

export function AdminLog() {
  const [filters, setFilters] = useState<Filters>(NOTHING);
  // What's typed is asked for once the typing stops.
  const [settled, setSettled] = useState<Filters>(NOTHING);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(filters), 300);
    return () => clearTimeout(timer);
  }, [filters]);
  const id = useId();
  const change = (values: Partial<Filters>) => setFilters((before) => ({ ...before, ...values }));

  const from = settled.from ? dateBound(settled.from, false) : undefined;
  const to = settled.to ? dateBound(settled.to, true) : undefined;
  const wrong = !/^[0-9a-f.:]*$/i.test(settled.address.trim()) ? "An address looks like 203.0.113.7. End it with a dot for all that start so: 203.0.113."
    : from === null || to === null ? "Choose a valid date." : from && to && from > to ? "From must be on or before To." : "";
  const params = new URLSearchParams();
  const [group, which] = settled.what.split(":");
  if (group && which) params.set(group, which);
  if (settled.person.trim()) params.set("person", settled.person.trim());
  if (settled.address.trim()) params.set("address", settled.address.trim());
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const query = params.toString();

  const actions = useQuery({ queryKey: ["instance-admin", "log-actions"], queryFn: ({ signal }) => api<AdminLogActions>("/api/admin/log/actions", { signal }) });
  const events = useInfiniteQuery({
    queryKey: ["instance-admin", "log", query],
    enabled: !wrong,
    // Leaving a filter drops its pages, so coming back to it starts at the newest again.
    gcTime: 0,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const page = new URLSearchParams(query);
      if (pageParam) page.set("before", pageParam);
      return api<AdminLogPage>(`/api/admin/log?${page}`, { signal });
    },
    getNextPageParam: (page) => page.next ?? undefined,
    retry: (count, error) => !(error instanceof ApiError && [400, 401, 403, 404].includes(error.status)) && count < 2,
  });
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = Object.values(filters).some(Boolean);

  return (
    <section aria-label="Log" className="grid min-w-0 gap-4">
      <div><h2 className="text-base font-medium">Log</h2><p className="text-muted-foreground">What instance admins did, and what happened to people&apos;s accounts. What people do in their organisations&apos; rooms is in each organisation&apos;s own audit log, for its owners and admins.</p></div>
      <LockedAccounts address={filters.address} onAddress={(address) => change({ ...NOTHING, address })} />
      <div role="group" aria-label="Log filters" className="surface grid items-start gap-3 p-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="grid min-w-0 gap-1.5"><Label htmlFor={`${id}-what`} className="text-xs">What happened</Label>
          <Select value={filters.what || "all"} onValueChange={(value) => change({ what: value === "all" ? "" : value })}>
            <SelectTrigger id={`${id}-what`} size="sm" className="w-full min-w-0"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everything</SelectItem>
              {(Object.keys(KINDS) as AdminLogKind[]).map((kind) => <SelectItem key={kind} value={`kind:${kind}`}>{KINDS[kind]}</SelectItem>)}
              {Boolean(actions.data?.actions.length) && <SelectGroup><SelectLabel>One thing</SelectLabel>{actions.data!.actions.map((action) => <SelectItem key={action} value={`action:${action}`}>{actionLabel(action)}</SelectItem>)}</SelectGroup>}
            </SelectContent>
          </Select>
        </div>
        <div className="grid min-w-0 gap-1.5"><Label htmlFor={`${id}-person`} className="text-xs">Person</Label><Input id={`${id}-person`} type="search" value={filters.person} maxLength={200} autoComplete="off" placeholder="Name or email" className="h-8 text-xs" onChange={(event) => change({ person: event.target.value })} /></div>
        <div className="grid min-w-0 gap-1.5"><Label htmlFor={`${id}-address`} className="text-xs">Network address</Label><Input id={`${id}-address`} value={filters.address} maxLength={64} autoComplete="off" spellCheck={false} placeholder="203.0.113.7" aria-invalid={wrong.startsWith("An address")} aria-describedby={wrong ? `${id}-wrong` : undefined} className="h-8 font-mono text-xs" onChange={(event) => change({ address: event.target.value })} /></div>
        <div className="grid min-w-0 gap-1.5"><Label htmlFor={`${id}-from`} className="text-xs">From</Label><Input id={`${id}-from`} type="date" value={filters.from} max={filters.to || undefined} className="h-8 text-xs" onChange={(event) => change({ from: event.target.value })} /></div>
        <div className="grid min-w-0 gap-1.5"><Label htmlFor={`${id}-to`} className="text-xs">To</Label><Input id={`${id}-to`} type="date" value={filters.to} min={filters.from || undefined} className="h-8 text-xs" onChange={(event) => change({ to: event.target.value })} /></div>
      </div>
      <div className="flex min-h-6 flex-wrap items-center gap-2 text-xs text-muted-foreground"><Button size="xs" variant="ghost" disabled={!filtered} onClick={() => setFilters(NOTHING)}>Clear filters</Button>{wrong ? <span id={`${id}-wrong`} role="status">{wrong}</span> : <span>Dates are in your own time.</span>}
        {/* A link to the API, so a long log goes to the disk as it comes rather than through the page. */}
        {wrong ? <Button size="xs" variant="outline" className="ml-auto" disabled><Download /> Download CSV</Button>
          : <Button size="xs" variant="outline" className="ml-auto" asChild><a href={`/api/admin/log/export.csv${query ? `?${query}` : ""}`} download title="What these filters find, up to 100,000 events"><Download /> Download CSV</a></Button>}
      </div>
      {wrong ? null : events.isError && !items.length ? <RequestError error={events.error} retry={() => void events.refetch()} /> : (
        <>
          <div className="surface overflow-hidden" aria-busy={events.isPending}>
            <Table aria-label="Server log" tabIndex={0} className="text-xs focus-visible:outline-2 focus-visible:outline-ring">
              <TableHeader><TableRow><TableHead className="h-8">When</TableHead><TableHead className="h-8">What happened</TableHead><TableHead className="h-8">To whom</TableHead><TableHead className="h-8">Who did it</TableHead><TableHead className="h-8">From where</TableHead></TableRow></TableHeader>
              <TableBody>
                {events.isPending ? Array.from({ length: 5 }, (_, row) => <TableRow key={row}>{Array.from({ length: 5 }, (_, column) => <TableCell key={column}><Skeleton className="h-4 w-24" /></TableCell>)}</TableRow>)
                  : items.length ? items.map((event) => <EventRow key={event.id} event={event} />)
                    : <TableRow><TableCell colSpan={5} className="py-10 text-center whitespace-normal text-muted-foreground">{query ? "Nothing matches these filters." : "Nothing has happened yet. Bans, role changes and locked accounts will be here."}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-xs text-muted-foreground">{events.isPending ? "" : items.length ? `${items.length} ${items.length === 1 ? "event" : "events"}${events.hasNextPage ? " so far" : ""}, back to ${date(items.at(-1)!.at)}.` : ""}</p>
            {events.isFetchNextPageError && <p role="alert" className="text-xs">Couldn&apos;t load more. Try again.</p>}
            {events.hasNextPage && <Button size="sm" variant="outline" disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>{events.isFetchingNextPage ? "Loading…" : "Load more"}</Button>}
          </div>
        </>
      )}
    </section>
  );
}
