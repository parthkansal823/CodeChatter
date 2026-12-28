/** Whose AI account the organisation's rooms use: the server's, or its own provider, model and key (contracts/org-ai.ts). A saved key is never shown again. */
"use client";

import { AI_OFF_BY_POLICY, ORG_AI_PROVIDER_NAMES, ORG_AI_PROVIDERS, OrgAiInput, sameDestination, type OrgAiProvider, type OrgAiTest, type OrgAiView, type OrgPolicyView } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ApiError, api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

const ONLY_ADMINS = "Only the organisation's owners and admins can see and change its AI account.";
const SERVER_NAMES: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI's API", ollama: "Ollama" };
const EXAMPLE: Record<OrgAiProvider, { model: string; key: string }> = {
  anthropic: { model: "claude-sonnet-5-6", key: "sk-ant-…" },
  openai: { model: "gpt-5.1", key: "sk-…" },
  compatible: { model: "The provider's name for it", key: "The provider's key" },
};
const detail = (error: unknown) => (error instanceof ApiError ? error.detail : "Couldn't reach the server. Try again.");

type Draft = { provider: OrgAiProvider; baseUrl: string; model: string; completeModel: string; vision: boolean; key: string };
type Mistakes = Partial<Record<keyof Draft, string>>;

const draftOf = (own: OrgAiView["own"]): Draft => ({
  provider: own?.provider ?? "anthropic",
  baseUrl: own?.baseUrl ?? "",
  model: own?.model ?? "",
  completeModel: own?.completeModel ?? "",
  vision: own?.vision ?? true,
  key: "",
});

const inputOf = (draft: Draft) => ({
  provider: draft.provider,
  baseUrl: draft.provider === "compatible" ? draft.baseUrl : null,
  model: draft.model,
  completeModel: draft.completeModel.trim() || null,
  vision: draft.vision,
  ...(draft.key.trim() && { key: draft.key }),
});

function Row({ id, title, about, mistake, children }: { id: string; title: string; about: ReactNode; mistake?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
      <div className="grid min-w-0 flex-1 basis-64 gap-1">
        <label htmlFor={id} className="font-medium">{title}</label>
        <p id={`${id}-about`} className="text-sm text-muted-foreground">{about}</p>
        {mistake && <p id={`${id}-mistake`} role="alert" className="text-destructive">{mistake}</p>}
      </div>
      {children}
    </div>
  );
}

function OrganisationAi({ org }: { org: { id: string; name: string } }) {
  const path = `/api/orgs/${encodeURIComponent(org.id)}/ai` as const;
  const query = useQuery({ queryKey: ["org-ai", org.id], queryFn: () => api<OrgAiView>(path), retry: false });
  const policy = useQuery({ queryKey: ["org-policy", org.id], queryFn: () => api<OrgPolicyView>(`/api/orgs/${encodeURIComponent(org.id)}/policy`), retry: false });
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="AI account" description={`Which AI the rooms in ${org.name} use, and whose bill it's on.`} />
      <div className="grid max-w-3xl gap-6 px-5 py-6 sm:px-8">
        {policy.data?.policy.ai === false && (
          <Banner kind="info">
            {AI_OFF_BY_POLICY.replace("This room's", "Your")} <Link href="/settings/policies" className="underline underline-offset-2">Turn it on in Policies</Link>
          </Banner>
        )}
        {query.isPending ? (
          <div role="status" aria-label="Loading the AI account" className="grid gap-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div>
        ) : query.isError ? (
          <div className="grid justify-items-start gap-2">
            <p role="alert" className="text-muted-foreground">{detail(query.error)}</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : (
          // Remade when it's saved, so the form starts from what's there now.
          <AccountForm key={query.data.own?.updatedAt ?? "server"} org={org} path={path} view={query.data} />
        )}
      </div>
    </>
  );
}

function AccountForm({ org, path, view }: { org: { id: string; name: string }; path: `/api/orgs/${string}/ai`; view: OrgAiView }) {
  const id = useId();
  const client = useQueryClient();
  const { own, server } = view;
  const [mine, setMine] = useState(own !== null);
  const [draft, setDraft] = useState<Draft>(() => draftOf(own));
  const [mistakes, setMistakes] = useState<Mistakes>({});
  const input = inputOf(draft);
  // The saved key only goes where it was given for: another provider needs its own.
  const keeps = own !== null && !own.unreadable && sameDestination(own, { provider: draft.provider, baseUrl: input.baseUrl?.trim().replace(/\/+$/, "") ?? null });
  const changed = mine ? own === null || JSON.stringify(draft) !== JSON.stringify(draftOf(own)) : own !== null;

  const saved = (next: OrgAiView, said: string) => {
    client.setQueryData(["org-ai", org.id], next);
    void client.invalidateQueries({ queryKey: ["ai-status"] });
    toast.success(said);
  };
  const save = useMutation({ mutationFn: (json: OrgAiInput) => api<OrgAiView>(path, { method: "PUT", json }), onSuccess: (next) => saved(next, "AI account saved") });
  const remove = useMutation({ mutationFn: () => api<OrgAiView>(path, { method: "DELETE" }), onSuccess: (next) => saved(next, "Your key is deleted. Rooms use this server's AI.") });
  const test = useMutation({ mutationFn: (json: OrgAiInput) => api<OrgAiTest>(`${path}/test`, { method: "POST", json }) });
  const busy = save.isPending || remove.isPending;

  const change = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setMistakes((current) => ({ ...current, ...Object.fromEntries(Object.keys(next).map((name) => [name, undefined])) }));
    save.reset();
    test.reset();
  };
  /** What's in the form, if it can be sent; what's wrong is said beside each field. */
  const checked = (): OrgAiInput | null => {
    const parsed = OrgAiInput.safeParse(input);
    const wrong: Mistakes = parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]).reverse());
    if (!input.key && !keeps) wrong.key = own?.unreadable ? "The saved key can't be read any more. Enter it again." : own ? "Enter the key for this provider: the saved one is for another." : "Enter the provider's API key.";
    setMistakes(wrong);
    return parsed.success && !wrong.key ? parsed.data : null;
  };
  const field = (name: keyof Draft) => ({
    id: `${id}-${name}`,
    disabled: busy,
    "aria-invalid": mistakes[name] ? true : undefined,
    "aria-describedby": `${id}-${name}-about${mistakes[name] ? ` ${id}-${name}-mistake` : ""}`,
  });

  return (
    <form
      method="post"
      noValidate
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!mine) return remove.mutate();
        const ready = checked();
        if (ready) save.mutate(ready);
      }}
    >
      {own?.unreadable && (
        <Banner kind="warning">The saved key can&apos;t be read any more, so the AI is paused in your rooms. Enter the key again, or go back to this server&apos;s AI.</Banner>
      )}
      <RadioGroup aria-label="Whose AI account" value={mine ? "own" : "server"} onValueChange={(value) => { setMine(value === "own"); save.reset(); remove.reset(); test.reset(); }} className="surface gap-0 divide-y px-5" disabled={busy}>
        <label className="flex cursor-pointer items-start gap-3 py-4">
          <RadioGroupItem value="server" className="mt-0.5" aria-describedby={`${id}-server`} aria-label="This server's AI" />
          <span className="grid gap-1">
            <span className="font-medium">This server&apos;s AI</span>
            <span id={`${id}-server`} className="text-sm text-muted-foreground">
              {server.configured ? `${SERVER_NAMES[server.provider] ?? server.provider}, ${server.model}. Whoever runs this server chose it, and pays for it.` : "It isn't set up on this server, so rooms have no AI."}
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 py-4">
          <RadioGroupItem value="own" className="mt-0.5" aria-describedby={`${id}-own`} aria-label="Your own account" />
          <span className="grid gap-1">
            <span className="font-medium">Your own account</span>
            <span id={`${id}-own`} className="text-sm text-muted-foreground">Questions, and the code sent with them, go to a provider you choose, on your bill. Everything that uses the AI in your rooms changes with it.</span>
          </span>
        </label>
      </RadioGroup>

      {mine && (
        <section aria-labelledby={`${id}-heading`}>
          <h2 id={`${id}-heading`} className="mb-2.5 text-sm font-medium text-muted-foreground">Your account</h2>
          <div className="surface divide-y px-5">
            <Row id={`${id}-provider`} title="Provider" about="Another provider can be any with OpenAI's API: Groq, OpenRouter, Mistral, or a server of your own.">
              <Select value={draft.provider} disabled={busy} onValueChange={(value) => change({ provider: value as OrgAiProvider, key: "" })}>
                <SelectTrigger id={`${id}-provider`} className="w-full sm:w-72" aria-describedby={`${id}-provider-about`}><SelectValue /></SelectTrigger>
                <SelectContent>{ORG_AI_PROVIDERS.map((provider) => <SelectItem key={provider} value={provider}>{ORG_AI_PROVIDER_NAMES[provider]}</SelectItem>)}</SelectContent>
              </Select>
            </Row>
            {draft.provider === "compatible" && (
              <Row id={`${id}-baseUrl`} title="Address" about="Where its API is, up to and including /v1." mistake={mistakes.baseUrl}>
                <Input {...field("baseUrl")} type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://api.groq.com/openai/v1" className="w-full sm:w-72" value={draft.baseUrl} onChange={(event) => change({ baseUrl: event.target.value })} />
              </Row>
            )}
            <Row
              id={`${id}-key`}
              title="API key"
              about={keeps ? <>A key is saved{own.keyHint && <>, ending in <span className="font-mono">{own.keyHint}</span></>}. Leave this empty to keep it.</> : "It's encrypted on this server, and never shown again, to you included."}
              mistake={mistakes.key}
            >
              <Input {...field("key")} type="password" spellCheck={false} autoComplete="off" data-1p-ignore data-lpignore="true" placeholder={keeps ? "Keep the saved key" : EXAMPLE[draft.provider].key} className="w-full sm:w-72" value={draft.key} onChange={(event) => change({ key: event.target.value })} />
            </Row>
            <Row id={`${id}-model`} title="Model" about="Its name, as the provider writes it." mistake={mistakes.model}>
              <Input {...field("model")} spellCheck={false} autoComplete="off" placeholder={EXAMPLE[draft.provider].model} className="w-full sm:w-72" value={draft.model} onChange={(event) => change({ model: event.target.value })} />
            </Row>
            <Row id={`${id}-completeModel`} title="Model for suggestions" about="A small, quick one suits suggestions while typing. Leave it empty to use the model above." mistake={mistakes.completeModel}>
              <Input {...field("completeModel")} spellCheck={false} autoComplete="off" placeholder="The same model" className="w-full sm:w-72" value={draft.completeModel} onChange={(event) => change({ completeModel: event.target.value })} />
            </Row>
            <div className="flex items-start justify-between gap-6 py-4">
              <div className="grid min-w-0 gap-1">
                <label htmlFor={`${id}-vision`} className="font-medium">The model reads images</label>
                <p id={`${id}-vision-about`} className="text-sm text-muted-foreground">People can paste a screenshot into the AI panel.</p>
              </div>
              <Switch id={`${id}-vision`} className="mt-0.5" aria-describedby={`${id}-vision-about`} checked={draft.vision} disabled={busy} onCheckedChange={(vision) => change({ vision })} />
            </div>
          </div>
        </section>
      )}

      {!mine && own && <p role="status" className="font-medium">Saving deletes your key from this server.</p>}
      {test.data && (
        <p role="status" className={test.data.ok ? "flex items-start gap-2" : "flex items-start gap-2 text-destructive"}>
          {test.data.ok ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
          <span className="min-w-0 break-words">{test.data.message}{test.data.ok && ` It took ${(test.data.ms / 1000).toFixed(1)} s.`}</span>
        </p>
      )}
      {[save, remove, test].map((action, index) => action.isError && <p key={index} role="alert" className="text-destructive">{detail(action.error)}</p>)}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!changed || busy}>
          {busy && <Loader2 className="animate-spin" />}
          {mine ? "Save" : "Use this server's AI"}
        </Button>
        {mine && (
          <Button type="button" size="sm" variant="outline" disabled={busy || test.isPending} onClick={() => { const ready = checked(); if (ready) test.mutate(ready); }}>
            {test.isPending && <Loader2 className="animate-spin" />}
            {test.isPending ? "Asking the model…" : "Test it"}
          </Button>
        )}
        {own && (
          <p className="ml-auto text-xs text-muted-foreground">
            Last changed {own.updatedBy ? `by ${own.updatedBy} ` : ""}
            <time dateTime={own.updatedAt} title={new Date(own.updatedAt).toLocaleString()}>{formatRelativeTime(own.updatedAt)}</time>
          </p>
        )}
      </div>
    </form>
  );
}

export function OrgAi() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  if (org && (org.role === "owner" || org.role === "admin")) return <OrganisationAi key={org.id} org={org} />;
  return <><PageHeader back={{ href: "/settings", label: "Back to settings" }} title="AI account" description="Which AI your organisation's rooms use." /><EmptyState icon={Lock} title="For owners and admins">{ONLY_ADMINS}</EmptyState></>;
}
