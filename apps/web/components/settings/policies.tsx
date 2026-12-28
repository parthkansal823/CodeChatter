/** The organisation's rules for its rooms (contracts/org-policy.ts): who may open them, what they may use, and how long things are kept. Changes apply when saved, to what's already open too. */
"use client";

import { OrgPolicy, RETENTION_CHOICES, UNUSED_ROOM_CHOICES, UNUSED_ROOM_NOTICE_DAYS, type OrgPolicyEffect, type OrgPolicyView } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ApiError, api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

const ONLY_ADMINS = "Only the organisation's owners and admins can see and change its policies.";
const detail = (error: unknown) => (error instanceof ApiError ? error.detail : "Couldn't reach the server. Try again.");
const people = (count: number, what: string, many = `${what}s`) => `${count} ${count === 1 ? what : many}`;

type Kept = "chatDays" | "auditDays" | "unusedRoomDays";
type Limit = "aiMonthlyTokens" | "sandboxMonthlyHours";
/** The rules that are on or off; the month's limits and how long things are kept are below them. */
type Switchable = Exclude<keyof OrgPolicy, Limit | Kept>;

const LIMITS: Array<{ key: Limit; title: string; description: string; example: string }> = [
  { key: "aiMonthlyTokens", title: "AI tokens a month", description: "The AI pauses in every room when they're used up, until the next month (UTC).", example: "2,000,000" },
  {
    key: "sandboxMonthlyHours",
    title: "Sandbox hours a month",
    description: "Every room's hours, added together. When they're used up, sandboxes that are on carry on until they're idle, and stopped ones can't start until the next month (UTC). Interviews always can.",
    example: "200",
  },
];

const KEPT: Array<{
  key: Kept;
  title: string;
  description: string;
  choices: readonly number[];
  /** Said when less is about to be kept. */
  effect: (days: number, effect: OrgPolicyEffect) => string;
}> = [
  { key: "chatDays", title: "Chat", description: "Messages in every room, interviews too. An interview's replay shows only what's still kept.", choices: RETENTION_CHOICES, effect: () => "Older messages are deleted for good, starting a day after you save." },
  { key: "auditDays", title: "Audit log", description: "Who did what, and when. To keep a copy elsewhere, download it or send it on with a webhook.", choices: RETENTION_CHOICES, effect: () => "Older entries are deleted for good, starting a day after you save." },
  {
    key: "unusedRoomDays",
    title: "Unused rooms",
    description: "Rooms nobody has opened, with their files and chat. Interviews, and rooms with automations or pipelines that start by themselves, are always kept.",
    choices: UNUSED_ROOM_CHOICES,
    effect: (days, now) => {
      const count = now.unusedRooms[days];
      const told = `Owners are told ${UNUSED_ROOM_NOTICE_DAYS} days before a room is deleted for good, and opening it keeps it.`;
      return count ? `${count === 1 ? "1 room has" : `${count} rooms have`} been unused that long. ${told}` : told;
    },
  },
];
const FOREVER = "forever";
const daysAs = (days: number) => (days % 365 === 0 ? people(days / 365, "year") : `${days} days`);

type Rule = {
  key: Switchable;
  title: string;
  description: string;
  /** Said when the switch is about to be tightened: what that does to things as they stand. */
  effect: (effect: OrgPolicyEffect) => string | null;
};

const GROUPS: Array<{ title: string; rules: Rule[] }> = [
  {
    title: "Who may open rooms",
    rules: [
      {
        key: "requireTwoFactor",
        title: "Require two-factor sign-in",
        description: "Everyone who opens a room has two-factor sign-in on for their account. Interview candidates from outside don't need it.",
        effect: (now) => (now.membersWithoutTwoFactor > 0 ? `${people(now.membersWithoutTwoFactor, "member")} without it can't open rooms until they turn it on.` : null),
      },
      {
        key: "guests",
        title: "People from outside",
        description: "Invite links work for people who aren't in the organisation. Interview candidates can always join their own interview. When this is off, pages published to the web close too.",
        effect: (now) => (now.guests > 0 ? `${people(now.guests, "person", "people")} from outside will lose access to rooms they're in.` : null),
      },
      {
        key: "publicRooms",
        title: "Public rooms",
        description: "Rooms can be listed in Explore, where anyone signed in can look and make a copy. Pages in Docs can be published, for anyone with their link to read.",
        effect: (now) => (now.publicRooms > 0 ? `${people(now.publicRooms, "public room")} will be private while this is off.` : null),
      },
    ],
  },
  {
    title: "What rooms may use",
    rules: [
      {
        key: "ai",
        title: "AI",
        description: "The AI panel, suggestions while typing, and calls to the model from code and automations. When it's off, no code is sent to a model.",
        effect: () => "The AI stops in every room, for automations with AI steps too.",
      },
      {
        key: "aiEdits",
        title: "The AI changing files without asking",
        description: "People can let the AI's agent change files by itself while it works on a task. When this is off, each change waits for them to look at it and approve it.",
        effect: () => "Agents working by themselves stop at their next change, and ask.",
      },
      {
        key: "internet",
        title: "Package installs and online services",
        description: "Room owners can let a room reach package registries for an hour, and turn on the services its automations call.",
        effect: () => "Installs under way stop, and automations can't reach online services.",
      },
    ],
  },
];

/** Whether this value is the stricter one: two-factor when it's on, the rest when they're off. */
const strict = (key: Switchable, value: boolean) => (key === "requireTwoFactor" ? value : !value);

function OrganisationPolicies({ org }: { org: { id: string; name: string } }) {
  const id = useId();
  const client = useQueryClient();
  const path = `/api/orgs/${encodeURIComponent(org.id)}/policy` as const;
  const key = ["org-policy", org.id];
  const query = useQuery({ queryKey: key, queryFn: () => api<OrgPolicyView>(path), retry: false });
  const [draft, setDraft] = useState<Partial<OrgPolicy>>({});
  // What's typed for each limit, while it's being typed: digits, with or without commas; empty is no limit.
  const [typed, setTyped] = useState<Partial<Record<Limit, string>>>({});
  const [mistakes, setMistakes] = useState<Partial<Record<Limit, string>>>({});
  const mistaken = Object.values(mistakes).some(Boolean);
  const discard = () => {
    setDraft({});
    setTyped({});
    setMistakes({});
  };
  const save = useMutation({
    mutationFn: (policy: OrgPolicy) => api<OrgPolicyView>(path, { method: "PUT", json: policy }),
    onSuccess: (view) => {
      client.setQueryData(key, view);
      void client.invalidateQueries({ queryKey: ["org-usage", org.id] });
      discard();
      toast.success("Policies saved");
    },
  });
  const saved = query.data?.policy;
  const policy = saved && { ...saved, ...draft };
  const changed = Boolean(saved && policy && (Object.keys(saved) as Array<keyof OrgPolicy>).some((rule) => saved[rule] !== policy[rule]));
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Policies" description={`Rules for every room in ${org.name}. They apply to rooms that are already open too.`} />
      <div className="max-w-3xl px-5 pb-8 sm:px-8">
        {query.isPending ? (
          <div role="status" aria-label="Loading the policies" className="grid gap-3 py-6">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : query.isError || !saved || !policy ? (
          <div className="grid justify-items-start gap-2 py-6">
            <p role="alert" className="text-muted-foreground">{detail(query.error)}</p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : (
          <form
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              const checked = OrgPolicy.safeParse(policy);
              if (checked.success) return save.mutate(checked.data);
              // The limits are the only rules that are typed, so theirs are the only mistakes there can be.
              setMistakes(Object.fromEntries(checked.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
            }}
          >
            {GROUPS.map((group) => (
              <section key={group.title} aria-labelledby={`${id}-${group.title}`} className="pt-6">
                <h2 id={`${id}-${group.title}`} className="mb-2.5 text-sm font-medium text-muted-foreground">{group.title}</h2>
                <div className="surface divide-y px-5">
                  {group.rules.map((rule) => {
                    const tightening = policy[rule.key] !== saved[rule.key] && strict(rule.key, policy[rule.key]);
                    const effect = tightening ? rule.effect(query.data.effect) : null;
                    return (
                      <div key={rule.key} className="flex items-start justify-between gap-6 py-4">
                        <div className="grid min-w-0 gap-1">
                          <label htmlFor={`${id}-${rule.key}`} className="font-medium">{rule.title}</label>
                          <p id={`${id}-${rule.key}-about`} className="text-sm text-muted-foreground">{rule.description}</p>
                          {effect && <p role="status" className="font-medium">{effect}</p>}
                        </div>
                        <Switch
                          id={`${id}-${rule.key}`}
                          className="mt-0.5"
                          aria-describedby={`${id}-${rule.key}-about`}
                          checked={policy[rule.key]}
                          disabled={save.isPending}
                          onCheckedChange={(on) => {
                            save.reset();
                            setDraft((current) => ({ ...current, [rule.key]: on }));
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
            <section aria-labelledby={`${id}-limits`} className="pt-6">
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                <h2 id={`${id}-limits`} className="font-medium text-muted-foreground">Limits for each month</h2>
                <Link href="/settings/usage" className="underline underline-offset-2">See what&apos;s been used</Link>
              </div>
              <div className="surface divide-y px-5">
                {LIMITS.map(({ key: limit, title, description, example }) => {
                  const set = policy[limit];
                  const mistake = mistakes[limit];
                  return (
                    <div key={limit} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
                      <div className="grid min-w-0 flex-1 basis-72 gap-1">
                        <label htmlFor={`${id}-${limit}`} className="font-medium">{title}</label>
                        <p id={`${id}-${limit}-about`} className="text-sm text-muted-foreground">{description}</p>
                        {mistake && <p id={`${id}-${limit}-mistake`} role="alert" className="text-destructive">{mistake}</p>}
                      </div>
                      <Input
                        id={`${id}-${limit}`}
                        className="w-40 text-right tabular-nums"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder="No limit"
                        disabled={save.isPending || (limit === "aiMonthlyTokens" && !policy.ai)}
                        aria-invalid={mistake ? true : undefined}
                        aria-describedby={`${id}-${limit}-about${mistake ? ` ${id}-${limit}-mistake` : ""}`}
                        value={typed[limit] ?? (set === null ? "" : set.toLocaleString("en"))}
                        onChange={(event) => {
                          const text = event.target.value;
                          const digits = text.replace(/[\s,]/g, "");
                          const number = /^\d*$/.test(digits);
                          save.reset();
                          setTyped((current) => ({ ...current, [limit]: text }));
                          setMistakes((current) => ({ ...current, [limit]: number ? undefined : `Write a whole number, such as ${example}.` }));
                          if (number) setDraft((current) => ({ ...current, [limit]: digits ? Number(digits) : null }));
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
            <section aria-labelledby={`${id}-kept`} className="pt-6">
              <h2 id={`${id}-kept`} className="mb-2.5 text-sm font-medium text-muted-foreground">How long things are kept</h2>
              <div className="surface divide-y px-5">
                {KEPT.map(({ key: kept, title, description, choices: offered, effect }) => {
                  const days = policy[kept];
                  const shorter = days !== null && (saved[kept] === null || days < saved[kept]);
                  const choices = days !== null && !offered.includes(days) ? [...offered, days].sort((a, b) => a - b) : offered;
                  return (
                    <div key={kept} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4">
                      <div className="grid min-w-0 flex-1 basis-72 gap-1">
                        <label htmlFor={`${id}-${kept}`} className="font-medium">{title}</label>
                        <p id={`${id}-${kept}-about`} className="text-sm text-muted-foreground">{description}</p>
                        {shorter && <p role="status" className="font-medium">{effect(days, query.data.effect)}</p>}
                      </div>
                      <Select
                        value={days === null ? FOREVER : String(days)}
                        disabled={save.isPending}
                        onValueChange={(value) => {
                          save.reset();
                          setDraft((current) => ({ ...current, [kept]: value === FOREVER ? null : Number(value) }));
                        }}
                      >
                        <SelectTrigger id={`${id}-${kept}`} className="w-40" aria-describedby={`${id}-${kept}-about`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={FOREVER}>Keep</SelectItem>
                          {choices.map((choice) => <SelectItem key={choice} value={String(choice)}>{daysAs(choice)}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            </section>
            {save.isError && <p role="alert" className="pt-2 text-destructive">{detail(save.error)}</p>}
            <div className="flex flex-wrap items-center gap-2 pt-5">
              <Button type="submit" size="sm" disabled={!changed || save.isPending || mistaken}>
                {save.isPending && <Loader2 className="animate-spin" />}
                Save changes
              </Button>
              {(changed || mistaken) && !save.isPending && (
                <Button key="discard" type="button" size="sm" variant="ghost" onClick={() => { save.reset(); discard(); }}>Discard</Button>
              )}
              {query.data.updatedAt && (
                <p className="ml-auto text-xs text-muted-foreground">
                  Last changed {query.data.updatedBy ? `by ${query.data.updatedBy} ` : ""}
                  <time dateTime={query.data.updatedAt} title={new Date(query.data.updatedAt).toLocaleString()}>{formatRelativeTime(query.data.updatedAt)}</time>
                </p>
              )}
            </div>
          </form>
        )}
      </div>
    </>
  );
}

export function Policies() {
  const me = useMe();
  const org = me.organizations.find((item) => item.id === me.session.activeOrganizationId);
  if (org && (org.role === "owner" || org.role === "admin")) return <OrganisationPolicies key={org.id} org={org} />;
  return <><PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Policies" description="Rules for your organisation's rooms." /><EmptyState icon={Lock} title="For owners and admins">{ONLY_ADMINS}</EmptyState></>;
}
