/**
 * An organisation's company directory (contracts/org-scim.ts), under its single sign-on: connecting it, what it does here, and the group whose people are
 * admins. Its token is shown once, when it's made.
 */
"use client";

import type { OrgScimToken, OrgScimView } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { CopyField } from "@/components/settings/copy-field";
import { detail, many, Section } from "@/components/settings/section";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

/** In the list of groups, for choosing none of them. */
const BY_HAND = "by-hand";
type Path = `/api/orgs/${string}/scim`;

/** `proved`: the organisation has a domain that's proved, which is all it needs. */
export function OrgDirectory({ org, proved }: { org: { id: string }; proved: boolean }) {
  const path: Path = `/api/orgs/${encodeURIComponent(org.id)}/scim`;
  const query = useQuery({ queryKey: ["org-scim", org.id], queryFn: () => api<OrgScimView>(path), retry: false });
  return (
    <Section title="Your company directory (optional)" about="Your provider can also add people here when they join your company, and take them out at once when they leave. It sends those changes with a protocol called SCIM.">
      {query.isPending ? (
        <div role="status" aria-label="Loading your company directory"><Skeleton className="h-24 w-full" /></div>
      ) : query.isError ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="text-muted-foreground">{detail(query.error)}</p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : (
        <Directory path={path} orgId={org.id} view={query.data} proved={proved} />
      )}
    </Section>
  );
}

type Asking = "replace" | "disconnect" | { admins: string | null } | null;

function Directory({ path, orgId, view, proved }: { path: Path; orgId: string; view: OrgScimView; proved: boolean }) {
  const id = useId();
  const client = useQueryClient();
  const [made, setMade] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const said = (next: OrgScimView, words?: string) => {
    client.setQueryData(["org-scim", orgId], next);
    if (words) toast.success(words);
  };
  const done = { onSettled: () => setAsking(null) };
  const make = useMutation({ mutationFn: () => api<OrgScimToken>(`${path}/token`, { method: "POST" }), onSuccess: ({ token, view }) => { setMade(token); said(view); }, ...done });
  const admins = useMutation({ mutationFn: (groupId: string | null) => api<OrgScimView>(`${path}/admins`, { method: "PUT", json: { groupId } }), onSuccess: (next) => said(next, "Saved"), ...done });
  const end = useMutation({ mutationFn: () => api<OrgScimView>(path, { method: "DELETE" }), onSuccess: (next) => { setMade(null); said(next, "Your directory is disconnected"); }, ...done });
  const busy = make.isPending || admins.isPending || end.isPending;
  const failed = make.error ?? admins.error ?? end.error;
  const { token, people, groups, refused } = view;
  const mistake = failed && <Banner kind="destructive" role="alert">{detail(failed)}</Banner>;

  if (!token) {
    return (
      <>
        {mistake}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="outline" disabled={!proved || busy} aria-describedby={proved ? undefined : `${id}-first`} onClick={() => make.mutate()}>{make.isPending ? "Making a token…" : "Connect your directory"}</Button>
          {!proved && <span id={`${id}-first`} className="text-sm text-muted-foreground">Prove one of your domains first. Your directory only looks after people with an address there.</span>}
        </div>
      </>
    );
  }
  const chosen = typeof asking === "object" ? groups.find((group) => group.id === asking?.admins) : undefined;
  return (
    <>
      {mistake}
      {made ? (
        <Banner kind="info" title="Copy the token now">Paste it and the address in your provider. The token isn&apos;t shown again, but you can always make another.</Banner>
      ) : refused ? (
        <Banner kind="warning" title={`Something wasn't done, ${formatRelativeTime(refused.at)}`}>{refused.why}</Banner>
      ) : !token.lastUsedAt ? (
        <Banner kind="info" title="Waiting for your directory">Nothing has come from it yet. Most providers have a button to test the connection.</Banner>
      ) : !proved ? (
        <Banner kind="warning" title="Nobody new can be added">None of your domains is proved any more.</Banner>
      ) : null}
      <CopyField label="Address (also called base URL or tenant URL)" value={view.address} what="Address" />
      {made && <CopyField label="Token (also called API token, bearer token or secret token)" value={made} what="Token" secret />}
      <div className="surface divide-y px-5">
        <Row title="People" about={people.active + people.out === 0 ? "Whoever you assign to CodeChatter in your provider is added here." : `It looks after ${many(people.active, "member", "members")}${people.out > 0 ? ` and has taken ${many(people.out, "person", "people")} out` : ""}. You can still invite others by hand.`}>
          {token.lastUsedAt && <span className="text-sm text-muted-foreground">Last heard from {formatRelativeTime(token.lastUsedAt)}</span>}
        </Row>
        <Row
          title={<label htmlFor={`${id}-admins`}>Who the admins are</label>}
          about={
            <span id={`${id}-admins-about`}>
              {groups.length === 0 ? "To have a group's people as admins, send the group from your provider first." : "People in this group are admins, and the others it looks after are members. Owners stay owners."}
              {view.admins && view.admins.name === null && <strong className="block font-medium text-destructive">The group you chose has been deleted, so nobody is an admin through it.</strong>}
            </span>
          }
        >
          <Select value={view.admins ? view.admins.id : BY_HAND} disabled={busy || (groups.length === 0 && !view.admins)} onValueChange={(value) => setAsking({ admins: value === BY_HAND ? null : value })}>
            <SelectTrigger id={`${id}-admins`} className="w-full sm:w-64" aria-describedby={`${id}-admins-about`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={BY_HAND}>Set by hand, in Members</SelectItem>
              {view.admins && !groups.some((group) => group.id === view.admins?.id) && <SelectItem value={view.admins.id}>{view.admins.name ?? "A deleted group"}</SelectItem>}
              {groups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name} ({group.people})</SelectItem>)}
            </SelectContent>
          </Select>
        </Row>
        <Row title="Token" about={`Ends in ${token.end}. Made ${formatRelativeTime(token.madeAt)}${token.madeBy ? ` by ${token.madeBy}` : ""}.`}>
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking("replace")}>Replace token…</Button>
            <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setAsking("disconnect")}>Disconnect directory…</Button>
          </span>
        </Row>
      </div>
      <Ask open={asking === "replace"} busy={busy} title="Replace the token?" confirm={make.isPending ? "Replacing…" : "Replace token"} onClose={() => setAsking(null)} onConfirm={() => make.mutate()}>
        The one in your provider stops working now. Until you paste the new one there, nobody is added or taken out.
      </Ask>
      <Ask open={asking === "disconnect"} busy={busy} destructive title="Disconnect your directory?" confirm={end.isPending ? "Disconnecting…" : "Disconnect"} onClose={() => setAsking(null)} onConfirm={() => end.mutate()}>
        Everyone who&apos;s a member stays one, in the role they have now. From then on you add people, and take out those who leave your company, by hand.
      </Ask>
      <Ask
        open={asking !== null && typeof asking === "object"}
        busy={busy}
        title={chosen ? `Make the people in ${chosen.name} the admins?` : "Set roles by hand?"}
        confirm={admins.isPending ? "Saving…" : chosen ? "Use this group" : "Set by hand"}
        onClose={() => setAsking(null)}
        onConfirm={() => typeof asking === "object" && admins.mutate(asking?.admins ?? null)}
      >
        {chosen
          ? `${many(chosen.people, "person in it becomes an admin", "people in it become admins")} now, and everyone else your directory looks after becomes a member. After that, their role follows the group.`
          : "Everyone keeps the role they have now, and you change it in Members."}
      </Ask>
    </>
  );
}

function Row({ title, about, children }: { title: ReactNode; about: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
      <div className="grid min-w-0 flex-1 basis-56 gap-1">
        <span className="font-medium">{title}</span>
        <span className="text-sm text-muted-foreground">{about}</span>
      </div>
      {children}
    </div>
  );
}

function Ask({ open, busy, title, confirm, destructive, onClose, onConfirm, children }: { open: boolean; busy: boolean; title: string; confirm: string; destructive?: boolean; onClose: () => void; onConfirm: () => void; children: ReactNode }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm" disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction size="sm" variant={destructive ? "destructive" : "default"} disabled={busy} onClick={(event) => { event.preventDefault(); onConfirm(); }}>{confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
