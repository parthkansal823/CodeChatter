/**
 * An organisation's single sign-on (contracts/org-sso.ts), for its owners, in the order it's set up: prove the email domain, connect the identity
 * provider, then say what's asked of people. The client secret is never shown again. The company directory comes last (org-directory.tsx).
 */
"use client";

import { OrgSsoDomainInput, OrgSsoInput, SSO_SESSION_HOURS, type OrgSsoDomainRules, type OrgSsoDomainView, type OrgSsoRules, type OrgSsoView } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleDashed, Loader2, Lock, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { CopyField } from "@/components/settings/copy-field";
import { OrgDirectory } from "@/components/settings/org-directory";
import { detail, many, Section } from "@/components/settings/section";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

const LASTS: Record<OrgSsoRules["sessionHours"], string> = { 12: "12 hours", 24: "A day", 168: "A week", 720: "30 days" };
type Path = `/api/orgs/${string}/sso`;
type Said = (next: OrgSsoView, words?: string) => void;

export function OrgSso() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  if (org && org.id !== me.personalOrgId && org.role.split(",").includes("owner")) return <OrganisationSso key={org.id} org={org} />;
  const personal = org?.id === me.personalOrgId;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Single sign-on" description="Let people sign in with your company's own accounts." />
      <EmptyState icon={Lock} title={personal ? "For organisations" : "For owners"}>
        {personal ? "Your personal workspace is only yours. Create an organisation, or switch to one you own, to set up single sign-on." : "Only the organisation's owners can see and change its single sign-on. Ask one of them."}
      </EmptyState>
    </>
  );
}

function OrganisationSso({ org }: { org: { id: string; name: string } }) {
  const path: Path = `/api/orgs/${encodeURIComponent(org.id)}/sso`;
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["org-sso", org.id], queryFn: () => api<OrgSsoView>(path), retry: false });
  const said: Said = (next, words) => {
    client.setQueryData(["org-sso", org.id], next);
    if (words) toast.success(words);
  };
  const view = query.data;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Single sign-on" description={`Let people sign in to ${org.name} with your company's own accounts: Okta, Entra ID, Google Workspace, or anything else with OpenID Connect.`} />
      <div className="grid max-w-3xl gap-8 px-5 py-6 sm:px-8">
        {query.isPending ? (
          <div role="status" aria-label="Loading single sign-on" className="grid gap-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-60 w-full" /></div>
        ) : query.isError || !view ? (
          <div className="grid justify-items-start gap-2">
            <p role="alert" className="text-muted-foreground">{detail(query.error)}</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : (
          <>
            <Standing view={view} />
            <Domains path={path} view={view} said={said} />
            {/* Remade when it's saved, so the form starts from what's there now. */}
            <Provider key={view.provider?.updatedAt ?? "new"} path={path} view={view} org={org} said={said} />
            {view.provider && <Rules path={path} view={view} said={said} />}
            <OrgDirectory org={org} proved={view.domains.some((one) => one.verifiedAt)} />
          </>
        )}
      </div>
    </>
  );
}

/** Whether people can use it now, and what's missing if they can't. */
function Standing({ view }: { view: OrgSsoView }) {
  const { provider, domains, people } = view;
  const proved = domains.some((one) => one.verifiedAt);
  if (provider?.unreadable) return <Banner kind="warning" title="Nobody can sign in through it">The saved client secret can&apos;t be read any more. Enter it again below.</Banner>;
  if (!provider || !proved) {
    return <Banner kind="info" title="Not in use yet">{proved ? "Your domain is proved. Connect your provider next." : provider ? "Your provider is connected. Prove your domain, and people can use it." : "Prove your domain, then connect your provider. Nothing changes for anyone until both are done."}</Banner>;
  }
  return (
    <Banner kind="success" title="In use">
      {people.connected === 0 ? "Nobody has signed in with it yet. Try it yourself in a private window." : `${people.connected} of ${many(people.members, "member has", "members have")} signed in with it.`}
      {people.elsewhere > 0 && ` ${many(people.elsewhere, "member has an address", "members have addresses")} somewhere else and can't use it.`}
    </Banner>
  );
}

function Domains({ path, view, said }: { path: Path; view: OrgSsoView; said: Said }) {
  const id = useId();
  const [domain, setDomain] = useState("");
  const [mistake, setMistake] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (json: OrgSsoDomainInput) => api<OrgSsoView>(`${path}/domains`, { method: "POST", json }),
    onSuccess: (next) => { said(next); setDomain(""); },
    onError: (error) => setMistake(detail(error)),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const read = OrgSsoDomainInput.safeParse({ domain });
    if (!read.success) return setMistake(read.error.issues[0]?.message ?? "Write a domain, such as example.com.");
    setMistake(null);
    add.mutate(read.data);
  }
  return (
    <Section title="1. Your email domains" about="People with an address at one of these can sign in through your provider, and join without an invitation if you let them. A record in the domain's DNS proves it's yours.">
      {view.domains.length > 0 && (
        <ul aria-label="Domains" className="surface divide-y px-5">
          {view.domains.map((one) => <Domain key={one.domain} path={path} one={one} required={view.required} said={said} />)}
        </ul>
      )}
      <form method="post" noValidate onSubmit={submit} className="grid gap-1.5">
        <label htmlFor={`${id}-domain`} className="text-xs font-medium">{view.domains.length ? "Another domain" : "Domain"}</label>
        <div className="flex max-w-md gap-2">
          <Input id={`${id}-domain`} value={domain} placeholder="example.com" autoComplete="off" autoCapitalize="none" spellCheck={false} className="min-w-0" aria-invalid={mistake ? true : undefined} aria-describedby={mistake ? `${id}-mistake` : undefined} onChange={(event) => { setDomain(event.target.value); setMistake(null); }} />
          <Button type="submit" variant="outline" disabled={add.isPending}>{add.isPending ? "Adding…" : "Add domain"}</Button>
        </div>
        {mistake && <p id={`${id}-mistake`} role="alert" className="text-destructive">{mistake}</p>}
      </form>
    </Section>
  );
}

function Domain({ path, one, required, said }: { path: Path; one: OrgSsoDomainView; required: boolean; said: Said }) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const here = `${path}/domains/${encodeURIComponent(one.domain)}` as const;
  const check = useMutation({ mutationFn: () => api<OrgSsoView>(`${here}/check`, { method: "POST" }), onSuccess: (next) => said(next, `${one.domain} is proved`) });
  const open = useMutation({
    mutationFn: (joinable: boolean) => api<OrgSsoView>(here, { method: "PUT", json: { joinable } satisfies OrgSsoDomainRules }),
    onSuccess: (next, joinable) => said(next, joinable ? `People at ${one.domain} can join` : `People at ${one.domain} need an invitation`),
    onError: (error) => toast.error(detail(error)),
  });
  const remove = useMutation({ mutationFn: () => api<OrgSsoView>(here, { method: "DELETE" }), onSuccess: (next) => said(next, `${one.domain} removed`), onError: (error) => toast.error(detail(error)), onSettled: () => setAsking(false) });
  return (
    <li aria-label={one.domain} className="grid gap-4 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{one.domain}</span>
        {one.verifiedAt ? <Badge variant="success"><CircleCheck aria-hidden />Proved</Badge> : <Badge variant="outline"><CircleDashed aria-hidden />Waiting for its record</Badge>}
        <span className="ml-auto flex gap-2">
          {!one.verifiedAt && <Button size="sm" variant="brand" disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending && <Loader2 aria-hidden className="animate-spin" />}{check.isPending ? "Checking…" : "Check"}</Button>}
          <Button size="sm" variant="ghost" aria-label={`Remove ${one.domain}`} onClick={() => (one.verifiedAt ? setAsking(true) : remove.mutate())} disabled={remove.isPending}><Trash2 aria-hidden />Remove</Button>
        </span>
      </div>
      {!one.verifiedAt && (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Where you manage the domain&apos;s DNS, add a record of the type <strong className="font-medium text-foreground">TXT</strong> with this name and value. Then check it here. Leave it there afterwards.</p>
          <CopyField label="Name" value={one.record.name} what="Name" />
          <CopyField label="Value" value={one.record.value} what="Value" />
          {check.isError && <Banner kind="warning" role="alert">{detail(check.error)}</Banner>}
        </div>
      )}
      {one.verifiedAt && (
        <div className="flex items-start justify-between gap-6">
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${id}-open`}>Let people here join without an invitation</label>
            <p id={`${id}-open-about`} className="text-sm text-muted-foreground">
              {required ? "They join by signing in through your provider, as you ask everyone to. This is for when you don't." : "They see your organisation on their Rooms page, confirm their address, and join as members. Anyone who left, or was removed, still needs an invitation."}
            </p>
          </div>
          <Switch id={`${id}-open`} aria-describedby={`${id}-open-about`} checked={open.isPending ? open.variables : one.joinable} disabled={open.isPending} onCheckedChange={(joinable) => open.mutate(joinable)} />
        </div>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {one.domain}?</AlertDialogTitle>
            <AlertDialogDescription>People with an address there can&apos;t sign in through your provider{one.joinable ? " or join without an invitation" : ""} any more{required ? ", and aren't asked to" : ""}. Anyone who&apos;s in stays in until their sign-in ends.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel size="sm">Cancel</AlertDialogCancel><AlertDialogAction size="sm" variant="destructive" onClick={() => remove.mutate()}>Remove domain</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

type Draft = { name: string; issuer: string; clientId: string; clientSecret: string };
type Mistakes = Partial<Record<keyof Draft, string>>;
const FIELDS: { name: keyof Draft; title: string; about: string; placeholder: string }[] = [
  { name: "name", title: "Name", about: "What the sign-in page calls it.", placeholder: "Example Ltd" },
  { name: "issuer", title: "Issuer address", about: "Also called the authority. Your provider shows it beside the client ID.", placeholder: "https://example.okta.com" },
  { name: "clientId", title: "Client ID", about: "Of the web application you made for CodeChatter there.", placeholder: "The ID your provider gave it" },
  { name: "clientSecret", title: "Client secret", about: "Kept encrypted, and never shown again.", placeholder: "The secret your provider gave it" },
];

function Provider({ path, view, org, said }: { path: Path; view: OrgSsoView; org: { name: string }; said: Said }) {
  const id = useId();
  const { provider } = view;
  const [draft, setDraft] = useState<Draft>({ name: provider?.name ?? org.name.slice(0, 60), issuer: provider?.issuer ?? "", clientId: provider?.clientId ?? "", clientSecret: "" });
  const [mistakes, setMistakes] = useState<Mistakes>({});
  const [asking, setAsking] = useState(false);
  const save = useMutation({ mutationFn: (json: OrgSsoInput) => api<OrgSsoView>(path, { method: "PUT", json }), onSuccess: (next) => said(next, provider ? "Provider saved" : "Provider connected") });
  const disconnect = useMutation({ mutationFn: () => api<OrgSsoView>(path, { method: "DELETE" }), onSuccess: (next) => said(next, "Single sign-on is disconnected"), onSettled: () => setAsking(false) });
  // The saved secret only goes where it was given for.
  const keeps = provider && !provider.unreadable && provider.issuer.replace(/\/+$/, "") === draft.issuer.trim().replace(/\/+$/, "") && provider.clientId === draft.clientId.trim();
  const changed = !provider || Boolean(draft.clientSecret) || draft.name !== provider.name || draft.issuer !== provider.issuer || draft.clientId !== provider.clientId;

  function submit(event: FormEvent) {
    event.preventDefault();
    const read = OrgSsoInput.safeParse({ name: draft.name, issuer: draft.issuer, clientId: draft.clientId, ...(draft.clientSecret.trim() && { clientSecret: draft.clientSecret }) });
    const wrong: Mistakes = read.success ? {} : Object.fromEntries(read.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse());
    if (!draft.clientSecret.trim() && !keeps) wrong.clientSecret = "Enter the client secret.";
    setMistakes(wrong);
    if (read.success && !wrong.clientSecret) save.mutate(read.data);
  }
  const error = save.error ?? disconnect.error;
  return (
    <Section title="2. Your provider" about="In your provider, make a web application that uses OpenID Connect and the authorization code. Give it the address below, then copy what it gives you here.">
      <CopyField label="Redirect address (also called callback or sign-in redirect URI)" value={view.redirectUri} what="Redirect address" />
      <form method="post" noValidate onSubmit={submit} className="grid gap-3">
        <div className="surface divide-y px-5">
          {FIELDS.map(({ name, title, about, placeholder }) => (
            <div key={name} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
              <div className="grid min-w-0 flex-1 basis-56 gap-1">
                <label htmlFor={`${id}-${name}`} className="font-medium">{title}</label>
                <p id={`${id}-${name}-about`} className="text-sm text-muted-foreground">{about}</p>
                {mistakes[name] && <p id={`${id}-${name}-mistake`} role="alert" className="text-destructive">{mistakes[name]}</p>}
              </div>
              <Input
                id={`${id}-${name}`}
                type={name === "clientSecret" ? "password" : "text"}
                value={draft[name]}
                placeholder={name === "clientSecret" && keeps ? "Saved. Leave empty to keep it" : placeholder}
                autoComplete={name === "clientSecret" ? "new-password" : "off"}
                autoCapitalize="none"
                spellCheck={false}
                disabled={save.isPending}
                className="w-full sm:w-80"
                aria-invalid={mistakes[name] ? true : undefined}
                aria-describedby={`${id}-${name}-about${mistakes[name] ? ` ${id}-${name}-mistake` : ""}`}
                onChange={(event) => { setDraft((now) => ({ ...now, [name]: event.target.value })); setMistakes((now) => ({ ...now, [name]: undefined })); save.reset(); }}
              />
            </div>
          ))}
        </div>
        {error && <Banner kind="destructive" role="alert">{detail(error)}</Banner>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant={provider ? "outline" : "brand"} disabled={!changed || save.isPending}>{save.isPending ? "Asking the provider…" : provider ? "Save changes" : "Connect provider"}</Button>
          {provider && <Button type="button" variant="ghost" className="text-destructive" disabled={disconnect.isPending} onClick={() => setAsking(true)}>Disconnect…</Button>}
          {provider && <span className="text-xs text-muted-foreground">Saved {formatRelativeTime(provider.updatedAt)}{provider.updatedBy && ` by ${provider.updatedBy}`}</span>}
        </div>
      </form>
      {view.signInUrl && (
        <div className="grid gap-1.5">
          <CopyField label="Sign-in link" value={view.signInUrl} what="Sign-in link" />
          <p className="text-xs text-muted-foreground">For your provider&apos;s page of apps, or to send to people. It opens your sign-in after one click.</p>
        </div>
      )}
      <AlertDialog open={asking} onOpenChange={(open) => { if (!disconnect.isPending) setAsking(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {provider?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {view.people.connected === 0 ? "Nobody has signed in through it yet." : `Everyone who's in through it is signed out now. They stay members, with everything they made.${view.people.onlyThisWay > 0 ? ` ${many(view.people.onlyThisWay, "person has", "people have")} no other way to sign in: they can make a password with “Forgot password?”.` : ""}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={disconnect.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction size="sm" variant="destructive" disabled={disconnect.isPending} onClick={(event) => { event.preventDefault(); disconnect.mutate(); }}>{disconnect.isPending ? "Disconnecting…" : "Disconnect"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

function Rules({ path, view, said }: { path: Path; view: OrgSsoView; said: Said }) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: (json: OrgSsoRules) => api<OrgSsoView>(`${path}/rules`, { method: "PUT", json }),
    onSuccess: (next) => said(next, next.required && !view.required ? "Members now sign in with it" : "Saved"),
    onSettled: () => setAsking(false),
  });
  const { required, sessionHours, people } = view;
  const ready = people.connected > 0;
  return (
    <Section title="3. What you ask of people" about="These count from when you change them, for people who are signed in too.">
      <div className="surface divide-y px-5">
        <div className="flex items-start justify-between gap-6 py-4">
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${id}-required`} className="font-medium">Members sign in this way only</label>
            <p id={`${id}-required-about`} className="text-sm text-muted-foreground">
              No passwords, Google or GitHub for members with an address at your domains. Owners can still use theirs, so a broken provider can&apos;t lock everyone out.
              {!ready && !required && " Sign in with it once yourself before you turn this on."}
            </p>
          </div>
          <Switch id={`${id}-required`} checked={required} disabled={save.isPending || (!ready && !required)} aria-describedby={`${id}-required-about`} onCheckedChange={(on) => (on ? setAsking(true) : save.mutate({ required: false, sessionHours }))} />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
          <div className="grid min-w-0 flex-1 basis-56 gap-1">
            <label htmlFor={`${id}-hours`} className="font-medium">Sign in again after</label>
            <p id={`${id}-hours-about`} className="text-sm text-muted-foreground">Someone who&apos;s left your company is out of CodeChatter this long after they last signed in, at most.</p>
          </div>
          <Select value={String(sessionHours)} disabled={save.isPending} onValueChange={(value) => save.mutate({ required, sessionHours: Number(value) as OrgSsoRules["sessionHours"] })}>
            <SelectTrigger id={`${id}-hours`} className="w-full sm:w-44" aria-describedby={`${id}-hours-about`}><SelectValue /></SelectTrigger>
            <SelectContent>{SSO_SESSION_HOURS.map((hours) => <SelectItem key={hours} value={String(hours)}>{LASTS[hours]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      {save.isError && <Banner kind="destructive" role="alert">{detail(save.error)}</Banner>}
      <AlertDialog open={asking} onOpenChange={(open) => { if (!save.isPending) setAsking(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ask members to sign in this way only?</AlertDialogTitle>
            <AlertDialogDescription>Members with an address at your domains who are signed in another way are signed out now, and come back through {view.provider?.name}. {people.elsewhere > 0 ? `${many(people.elsewhere, "member with an address", "members with addresses")} somewhere else can go on as before.` : ""}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm" disabled={save.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction size="sm" disabled={save.isPending} onClick={(event) => { event.preventDefault(); save.mutate({ required: true, sessionHours }); }}>{save.isPending ? "Saving…" : "Ask for it"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
