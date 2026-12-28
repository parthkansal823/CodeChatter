/** An organisation's security events for its owners and admins: what nobody has looked at yet, with what to do about each, and how it's set up. */
"use client";

import { browserName, securityWords, type SecurityCheck, type SecurityEventItem, type SecurityEventsPage, type SecurityLevel, type SecurityOverview } from "@codechatter/contracts";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, CircleCheck, Lock, ShieldCheck, TriangleAlert } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat, StatRow } from "@/components/ui/stat";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { detail, many, Section } from "./section";

const LEVEL: Record<SecurityLevel, { label: string; variant: "destructive" | "warning" | "secondary" }> = {
  high: { label: "Look now", variant: "destructive" },
  medium: { label: "Worth a look", variant: "warning" },
  low: { label: "Kept", variant: "secondary" },
};
const VIEWS = { open: "To look at", all: "Everything" } as const;
/** The most the API marks in one go. */
const AT_ONCE = 100;

/** What a setting is like now, and where it's changed. */
function checkWords({ id, ok, count }: SecurityCheck): { text: string; href: Route; action: string } {
  switch (id) {
    case "two-factor":
      return { text: ok ? "Everyone who opens a room has two-factor sign-in." : `${many(count, "member doesn't", "members don't")} have two-factor sign-in, and nothing asks them to.`, href: "/settings/policies", action: "Require it" };
    case "owners":
      return { text: ok ? `There are ${count} owners.` : "There's only one owner. If they can't sign in, nobody can run the organisation.", href: "/settings/members", action: "Add another" };
    case "public-rooms":
      return { text: ok ? "No room is open to everyone." : `${many(count, "room is", "rooms are")} public: anyone signed in can look at ${count === 1 ? "it" : "them"}.`, href: "/settings/policies", action: "Rule them out" };
    case "guests":
      return { text: ok ? "Nobody from outside is in its rooms." : `${many(count, "person", "people")} in its rooms ${count === 1 ? "isn't" : "aren't"} in the organisation.`, href: "/settings/policies", action: "See the rule" };
    case "sso":
      return { text: ok ? "People can sign in with your company's own accounts." : "Single sign-on isn't set up, so leaving the company doesn't end someone's account here.", href: "/settings/sso", action: "Set it up" };
    case "kept":
      return { text: ok ? (count ? `The audit log is kept for ${count} days.` : "The audit log is kept for good.") : `The audit log is kept for ${count} days. Someone who got in is often found later than that.`, href: "/settings/policies", action: "Keep it longer" };
    case "sent-on":
      return {
        text: ok ? "Security events are sent on to a tool of your own."
          : count ? "The last event couldn't be delivered to one of your webhooks."
          : "Security events stay here. If someone watches a tool for these (Splunk, Datadog, Elastic), send them there too.",
        href: "/settings/webhooks", action: count ? "See what went wrong" : "Send them on",
      };
  }
}

function Setup({ checks, owner }: { checks: SecurityCheck[]; owner: boolean }) {
  // What to change first.
  const sorted = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok));
  return (
    <ul className="surface divide-y">
      {sorted.map((check) => {
        const { text, href, action } = checkWords(check);
        const Icon = check.ok ? CircleCheck : TriangleAlert;
        return (
          <li key={check.id} className="flex items-start gap-2.5 px-4 py-3 text-sm">
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", check.ok ? "text-success" : "text-warning")} />
            <div className="min-w-0 flex-1">
              <span className="sr-only">{check.ok ? "Fine: " : "To change: "}</span>
              {text}
              {/* Only its owners open Single sign-on. */}
              {!check.ok && (check.id !== "sso" || owner) && <Link href={href} className="mt-1 flex min-h-6 w-fit items-center font-medium underline underline-offset-4">{action}</Link>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const asWords = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const asText = (value: unknown): string => (Array.isArray(value) ? value.map(asText).join(", ") : value !== null && typeof value === "object" ? JSON.stringify(value) : String(value));

function EventCard({ event, busy, onHandle }: { event: SecurityEventItem; busy: boolean; onHandle: (ids: string[], note?: string) => void }) {
  const [more, setMore] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const id = useId();
  const { title, next } = securityWords(event.action, event.data);
  const level = LEVEL[event.level];
  const who = event.about ? (event.actor ? `${event.actor.name} did this to ${event.about.name}` : event.about.name) : event.actor?.name;
  // Not whether they run the organisation, which the level says already, nor what means nothing to a person.
  const facts = Object.entries(event.data ?? {}).filter(([key, value]) => key !== "manages" && key !== "page" && value !== null && value !== "");
  return (
    <li aria-labelledby={`${id}-title`} className="surface grid gap-2 p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant={level.variant}>{level.label}</Badge>
        <h3 id={`${id}-title`} className="min-w-0 font-medium">{title}</h3>
      </div>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {[who, event.room && `in ${event.room.name}`].filter(Boolean).join(", ")}
        {(who || event.room) && " · "}
        <time dateTime={event.at} title={new Date(event.at).toLocaleString()}>{formatRelativeTime(event.at)}</time>
      </p>
      {next && !event.handled && <p className="text-sm">{next}</p>}
      {event.handled && (
        <p className="flex items-start gap-1.5 text-sm">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{event.handled.by?.name ?? "Someone"} looked at it {formatRelativeTime(event.handled.at)}{event.handled.note && `: “${event.handled.note}”`}</span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!event.handled && event.level !== "low" && note === null && (
          <>
            <Button size="sm" variant="outline" disabled={busy} aria-describedby={`${id}-title`} onClick={() => onHandle([event.id])}>Looked at it</Button>
            <Button size="sm" variant="ghost" disabled={busy} aria-describedby={`${id}-title`} onClick={() => setNote("")}>Add a note…</Button>
          </>
        )}
        <Button size="sm" variant="ghost" aria-expanded={more} aria-controls={`${id}-more`} aria-describedby={`${id}-title`} onClick={() => setMore(!more)}>
          <ChevronDown aria-hidden className={cn("transition-transform", more && "rotate-180")} /> Details
        </Button>
      </div>
      {note !== null && !event.handled && (
        <form method="post" className="grid gap-2" onSubmit={(e) => { e.preventDefault(); onHandle([event.id], note); }}>
          <label htmlFor={`${id}-note`} className="text-sm font-medium">What came of it?</label>
          <Textarea id={`${id}-note`} autoFocus rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={busy}>Save, and looked at it</Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setNote(null)}>Cancel</Button>
          </div>
        </form>
      )}
      {more && (
        <dl id={`${id}-more`} className="grid gap-x-4 gap-y-1 rounded-lg bg-muted/40 p-3 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-medium">When</dt><dd className="text-muted-foreground">{new Date(event.at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "medium" })}</dd>
          {event.actor && <><dt className="font-medium">Who</dt><dd className="break-all text-muted-foreground">{event.actor.name}, {event.actor.email}</dd></>}
          {event.ip && <><dt className="font-medium">From</dt><dd className="break-all text-muted-foreground">{event.ip}, {browserName(event.userAgent)}</dd></>}
          {facts.map(([key, value]) => (
            <div key={key} className="contents"><dt className="font-medium first-letter:uppercase">{asWords(key)}</dt><dd className="break-all text-muted-foreground">{asText(value)}</dd></div>
          ))}
        </dl>
      )}
    </li>
  );
}

function OrganisationSecurity({ org }: { org: { id: string; name: string; role: string } }) {
  const [show, setShow] = useState<keyof typeof VIEWS>("open");
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const base = `/api/orgs/${encodeURIComponent(org.id)}/security` as const;
  const key = ["org-security", org.id] as const;
  const overview = useQuery({ queryKey: [...key, "overview"], queryFn: ({ signal }) => api<SecurityOverview>(base, { signal }), refetchInterval: 60_000 });
  const events = useInfiniteQuery({
    queryKey: [...key, "events", show],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<SecurityEventsPage> => {
      const read = (query: string) => api<SecurityEventsPage>(`${base}/events?show=${show}${query}`, { signal });
      const after = pageParam ? `&before=${pageParam}` : "";
      if (show === "all") return read(after);
      // The ones to look at now come first, however old they are.
      const [now, rest] = await Promise.all([pageParam ? null : read(`&level=high&limit=${AT_ONCE}`), read(`&level=medium${after}`)]);
      return { items: [...(now?.items ?? []), ...rest.items], next: rest.next };
    },
    getNextPageParam: (page) => page.next ?? undefined,
    refetchInterval: 60_000,
  });
  const items = events.data?.pages.flatMap((page) => page.items) ?? [];
  const ids = items.filter(({ handled, level }) => !handled && level !== "low").map(({ id }) => id).slice(0, AT_ONCE);

  async function mark(which: string[], more: { note?: string; open?: boolean } = {}) {
    setBusy(true);
    try {
      const { changed } = await api<{ changed: string[] }>(`${base}/handled`, { method: "POST", json: { ids: which, ...more } });
      await client.invalidateQueries({ queryKey: key });
      if (more.open) return;
      if (changed.length === 0) toast("Someone else has looked at it already.");
      else toast.success(changed.length === 1 ? "Off the list. It stays under Everything." : `${changed.length} are off the list. They stay under Everything.`, { action: { label: "Undo", onClick: () => void mark(changed, { open: true }) } });
    } catch (error) {
      toast.error(detail(error));
    } finally {
      setBusy(false);
    }
  }

  const failed = overview.error ?? events.error;
  const counts = overview.data;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Security" description={`What's worth a look in ${org.name}, and how it's set up. Its owners and admins are told about these, and get a mail for the ones to look at now.`} />
      <div className="grid gap-6 px-5 py-6 sm:px-8">
        {failed ? (
          <div className="grid justify-items-start gap-2">
            <p role="alert" className="text-muted-foreground">{failed instanceof ApiError ? failed.detail : "Couldn't reach the server. Try again."}</p>
            <Button size="sm" variant="outline" onClick={() => void client.invalidateQueries({ queryKey: key })}>Try again</Button>
          </div>
        ) : (
          <>
            {counts ? (
              <StatRow label="Security events">
                <Stat label="Look now" value={counts.open.high} note={counts.open.high ? "nobody has yet" : "nothing waiting"} />
                <Stat label="Worth a look" value={counts.open.medium} note={counts.open.medium ? "nobody has yet" : "nothing waiting"} />
                <Stat label="All, last 30 days" value={counts.lately.high + counts.lately.medium + counts.lately.low} note={`${counts.lately.low} only kept`} />
              </StatRow>
            ) : <Skeleton className="h-20 w-full" />}
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <Section title="Events" about="Sign-ins, members, settings, keys and the AI. The audit log has everything else.">
                <div className="flex flex-wrap items-center gap-3">
                  <div role="radiogroup" aria-label="Show" className="flex rounded-lg bg-secondary p-[3px] text-sm">
                    {(Object.keys(VIEWS) as Array<keyof typeof VIEWS>).map((view) => (
                      <button key={view} type="button" role="radio" aria-checked={show === view} onClick={() => setShow(view)} className={cn("h-7 rounded-md px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring", show === view ? "bg-card font-medium shadow-raised" : "text-muted-foreground hover:text-foreground")}>
                        {VIEWS[view]}
                      </button>
                    ))}
                  </div>
                  {show === "open" && ids.length > 1 && <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => void mark(ids)}>Looked at all {ids.length}</Button>}
                </div>
                {events.isPending ? (
                  <div role="status" aria-label="Loading the events" className="grid gap-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /></div>
                ) : items.length === 0 ? (
                  <div className="surface">
                    <EmptyState as="h3" size="panel" icon={ShieldCheck} tone="green" title={show === "open" ? "Nothing to look at" : "Nothing yet"}>
                      <p>{show === "open" ? "When something is worth a look, it's here, with what to do about it." : "Security events are kept here from now on, for as long as the audit log."}</p>
                    </EmptyState>
                  </div>
                ) : (
                  <ul aria-label={VIEWS[show]} className="grid gap-3">
                    {items.map((event) => <EventCard key={event.id} event={event} busy={busy} onHandle={(which, note) => void mark(which, note ? { note } : {})} />)}
                  </ul>
                )}
                {events.hasNextPage && <div><Button size="sm" variant="outline" disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>{events.isFetchingNextPage ? "Loading…" : "Load more"}</Button></div>}
              </Section>
              <Section title="How it's set up" about="What a careful company would change first.">
                {counts ? <Setup checks={counts.checks} owner={org.role.split(",").includes("owner")} /> : <Skeleton className="h-60 w-full" />}
              </Section>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function SecurityPage({ orgId }: { orgId: string | null }) {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === orgId) ?? me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  const team = org && org.id !== me.personalOrgId;
  if (team && (org.role === "owner" || org.role === "admin")) return <OrganisationSecurity key={org.id} org={org} />;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Security" description="What's worth a look in your organisation, and how it's set up." />
      <EmptyState icon={Lock} title={team ? "For owners and admins" : "For organisations"}>
        <p>{team ? `Only the owners and admins of ${org.name} can see its security events.` : "A personal workspace has nobody else in it to watch over. Your own account is under Account security."}</p>
      </EmptyState>
    </>
  );
}
