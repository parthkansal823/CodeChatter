/** On the rooms page, for someone whose address is at a company that's here and open to it: joining without an invitation. */
"use client";

import type { JoinableOrg, JoinedOrg } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, MailCheck, X } from "lucide-react";
import { useSyncExternalStore } from "react";

import { navigateFresh } from "@/components/settings/members/org-actions";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";

/** Those they've said "Not now" to, on this device. */
const KEY = "cc:not-joining";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
const read = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

export function JoinYourOrganisation() {
  const queryClient = useQueryClient();
  const putAway = useSyncExternalStore(subscribe, read, () => null);
  const query = useQuery({ queryKey: ["joinable-organisation"], queryFn: () => api<{ org: JoinableOrg | null }>("/api/joinable-organisation"), retry: false, staleTime: 60_000 });
  const org = query.data?.org;
  const join = useMutation({
    mutationFn: async (id: string) => {
      const answer = await api<JoinedOrg>(`/api/joinable-organisation/${encodeURIComponent(id)}`, { method: "POST" });
      // They're in either way: the switcher has it if this fails.
      if (answer.joined) await authClient.organization.setActive({ organizationId: id }).catch(() => undefined);
      return answer;
    },
    onSuccess: ({ joined }) => joined && navigateFresh(queryClient, "/dashboard"),
  });
  if (!org || putAway === null || putAway.split(" ").includes(org.id)) return null;
  const sent = join.data?.sentTo;

  function notNow() {
    try {
      localStorage.setItem(KEY, [...read().split(" ").filter(Boolean).slice(-19), org!.id].join(" "));
    } catch {
      // It's back on the next visit.
    }
    for (const listener of listeners) listener();
  }

  return (
    <section aria-labelledby="join-organisation-title" className="surface flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
      <IconTile icon={sent ? MailCheck : Building2} tone="violet" />
      <div className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
        <h2 id="join-organisation-title" className="font-medium">{sent ? "Check your email" : `Join ${org.name}`}</h2>
        <p role={sent ? "status" : undefined} className="text-sm text-muted-foreground">
          {sent ? `Open the link we sent to ${sent} to join ${org.name}. It works for an hour.` : `It's here on CodeChatter, and open to people with an address at ${org.domain}, like yours.`}
        </p>
        {join.isError && <p role="alert" className="mt-1 text-sm text-destructive">{join.error.message}</p>}
      </div>
      <div className="flex gap-2">
        {!sent && <Button size="sm" variant="brand" disabled={join.isPending} onClick={() => join.mutate(org.id)}>{join.isPending ? "Joining…" : "Join"}</Button>}
        <Button size="sm" variant="ghost" onClick={notNow}><X aria-hidden />{sent ? "Close" : "Not now"}</Button>
      </div>
    </section>
  );
}
