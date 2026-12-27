/** Takes out what an organisation has as one zip, for its owners (contracts/org-export.ts). The browser saves the file itself as it comes, so its size doesn't matter; this page only follows how far it's got. */
"use client";

import type { OrgExportProgress, OrgExportTicket, OrgExportView } from "@codechatter/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Download, Loader2, Lock, Minus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";

const inFull = new Intl.NumberFormat("en");
const many = (n: number, one: string, more: string) => `${inFull.format(n)} ${n === 1 ? one : more}`;
const detail = (error: unknown) => (error instanceof ApiError ? error.detail : "Couldn't reach the server. Try again.");
const size = (bytes: number) => (bytes < 1e6 ? `${inFull.format(Math.ceil(bytes / 1000))} KB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(2)} GB`);

/** The browser takes it from here: it's saved as a file, and this page stays. */
function save(address: string) {
  const link = document.createElement("a");
  link.href = address;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

function List({ title, icon: Icon, children }: { title: string; icon: typeof Check; children: ReactNode[] }) {
  return (
    <section className="surface grid content-start gap-3 p-5">
      <h2 className="font-medium">{title}</h2>
      <ul className="grid gap-2.5 text-sm text-muted-foreground">
        {children.map((item, index) => (
          <li key={index} className="flex items-start gap-2.5">
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const Name = ({ children }: { children: ReactNode }) => <strong className="font-medium text-foreground">{children}</strong>;

function Rooms({ view }: { view: OrgExportView }) {
  if (view.refusal) return <Banner kind="warning" title="No room would come in full">{view.refusal} Turn it on in Account security first.</Banner>;
  const closed = view.rooms - view.open;
  if (view.rooms === 0) return <p>There are no rooms yet.</p>;
  return (
    <p>
      {closed === 0 ? (
        <>You can open {view.rooms === 1 ? "its one room" : `all ${inFull.format(view.rooms)} rooms`}, so {view.rooms === 1 ? "it comes" : "they come"} in full.</>
      ) : (
        <>
          You can open <Name>{inFull.format(view.open)}</Name> of its {many(view.rooms, "room", "rooms")}. {closed === 1 ? "The other one comes" : `The other ${inFull.format(closed)} come`} by name only, as you aren&apos;t in {closed === 1 ? "it" : "them"}.
        </>
      )}
    </p>
  );
}

function Following({ path, id }: { path: `/api/orgs/${string}/export`; id: string }) {
  const query = useQuery({
    queryKey: ["org-export", id],
    queryFn: () => api<OrgExportProgress>(`${path}/${id}`),
    retry: 3,
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data && ["done", "stopped", "failed"].includes(state.data.state) ? false : 1000),
  });
  const now = query.data;
  if (query.isError) return <Banner kind="warning" role="alert" title="Can't see how far it's got">{detail(query.error)} The download itself may be fine: look at your browser&apos;s downloads.</Banner>;
  if (now?.state === "done")
    return (
      <Banner kind={now.incomplete > 0 ? "warning" : "success"} role="status" title={now.incomplete > 0 ? "Exported, with something missing" : "Exported"}>
        {now.incomplete > 0 ? many(now.done, "room", "rooms") : `${many(now.done - now.closed, "room", "rooms")} in full`}{now.closed > 0 && <>, {inFull.format(now.closed)} by name only</>}, {size(now.bytes)}.
        {now.incomplete > 0 && <> {now.incomplete === 1 ? "One room has" : `${inFull.format(now.incomplete)} rooms have`} something in them that couldn&apos;t be read. README.txt in the zip says which.</>} It&apos;s with your browser&apos;s downloads.
      </Banner>
    );
  if (now?.state === "stopped") return <Banner kind="warning" role="alert" title="The download stopped before the end">What was saved can&apos;t be opened, so delete it and export again.</Banner>;
  if (now?.state === "failed") return <Banner kind="destructive" role="alert" title="The export failed part of the way">What was saved can&apos;t be opened, so delete it. Export again, and tell whoever runs this server if it keeps failing.</Banner>;
  const total = Math.max(now?.rooms ?? 0, now?.done ?? 0);
  const waiting = !now || now.state === "ready";
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p role="status" className="font-medium">{waiting ? "Waiting for your browser to start the download…" : now.done >= total ? "Finishing…" : `Room ${inFull.format(now.done + 1)} of ${inFull.format(total)}`}</p>
        {!waiting && <p className="text-xs text-muted-foreground tabular-nums">{size(now.bytes)} so far</p>}
      </div>
      <div role="progressbar" aria-label="Rooms exported" aria-valuemin={0} aria-valuemax={total} aria-valuenow={now?.done ?? 0} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-foreground transition-[width] motion-reduce:transition-none" style={{ width: `${total > 0 ? ((now?.done ?? 0) / total) * 100 : 0}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {waiting ? "If it asks whether to allow the download, say yes." : "You can leave this page. The download carries on until you close the browser, or stop it in its downloads."}
      </p>
      {waiting && <p className="text-sm"><button type="button" className="underline underline-offset-2" onClick={() => save(`${path}/${id}/zip`)}>Start the download by hand</button></p>}
    </div>
  );
}

function OrganisationExport({ org, personal }: { org: { id: string; name: string }; personal: boolean }) {
  const path = `/api/orgs/${encodeURIComponent(org.id)}/export` as const;
  const [id, setId] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["org-export-view", org.id], queryFn: () => api<OrgExportView>(path), retry: false, staleTime: 0 });
  const start = useMutation({
    mutationFn: () => api<OrgExportTicket>(path, { method: "POST" }),
    onSuccess: (ticket) => {
      setId(ticket.id);
      save(`${path}/${ticket.id}/zip`);
    },
  });
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Export" description={`Take out what ${personal ? "your personal workspace" : org.name} has, as one zip.`} />
      <div className="grid max-w-3xl gap-6 px-5 py-6 sm:px-8">
        <section aria-label="Export everything" className="surface grid gap-4 p-5">
          {query.isPending ? (
            <div role="status" aria-label="Loading the rooms"><Skeleton className="h-5 w-72 max-w-full" /></div>
          ) : query.isError ? (
            <div className="grid justify-items-start gap-2">
              <p role="alert" className="text-muted-foreground">{detail(query.error)}</p>
              <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
            </div>
          ) : (
            <Rooms view={query.data} />
          )}
          <p className="text-sm text-muted-foreground">Rooms are read one after another, so it can take a while: seconds for a few, many minutes for hundreds. No sandbox is started. The export goes in the audit log.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={start.isPending || !query.isSuccess} onClick={() => start.mutate()}>
              {start.isPending ? <Loader2 className="animate-spin" /> : <Download />} {id ? "Export again" : "Export as a zip"}
            </Button>
          </div>
          {start.isError && <p role="alert" className="text-destructive">{detail(start.error)}</p>}
          {id && !start.isPending && <Following key={id} path={path} id={id} />}
        </section>
        <div className="grid gap-5 *:min-w-0 md:grid-cols-2">
          <List title="What's in it" icon={Check}>
            {[
              <><Name>The organisation:</Name> members and roles, policies, webhooks, which AI account it uses, and what it used each month.</>,
              <><Name>The audit log,</Name> all of it, as CSV.</>,
              <><Name>Rooms you can open:</Name> their files, chat, settings and members.</>,
              <><Name>What was made in them:</Name> pages and shared notes as Markdown, whiteboards and designs as SVG, diagrams, tasks as CSV, and comments, code tours, saved requests and prompts as JSON.</>,
              <><Name>Interviews you&apos;re in:</Name> questions, answers, runs, and the scorecards you may see.</>,
              <><Name>README.txt:</Name> what each file is, and everything that was left out.</>,
            ]}
          </List>
          <List title="What isn't" icon={Minus}>
            {[
              <><Name>Rooms you can&apos;t open.</Name> Only their name, code, kind and dates. Owning the organisation doesn&apos;t open private rooms; ask a room&apos;s owner to let you in.</>,
              <><Name>Keys and secrets:</Name> the AI key, webhooks&apos; secrets, secret variables, and what automations sign in with.</>,
              <><Name>Interviews&apos; recordings,</Name> hidden tests, right answers and the question bank.</>,
              <><Name>Private notes,</Name> which are only their writer&apos;s, a room&apos;s history, its AI traces, and what&apos;s in a bin.</>,
              <><Name>What&apos;s only in a sandbox:</Name> databases, installed packages and git history.</>,
            ]}
          </List>
        </div>
        <p className="text-sm text-muted-foreground">Files come as people wrote them, and the audit log has people&apos;s network addresses. Keep the zip somewhere private.</p>
      </div>
    </>
  );
}

export function OrgExport() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  if (org && org.role.split(",").includes("owner")) return <OrganisationExport key={org.id} org={org} personal={org.id === me.personalOrgId} />;
  return <><PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Export" description="Take out what your organisation has, as one zip." /><EmptyState icon={Lock} title="For owners">Only the organisation&apos;s owners can export it. Ask one of them.</EmptyState></>;
}
