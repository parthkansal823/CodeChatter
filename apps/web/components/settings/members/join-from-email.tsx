/** Joining an organisation from the link sent to someone's address at its domain (join-your-organisation.tsx asked for it). */
"use client";

import { JoinOrgToken, type JoinableOrg } from "@codechatter/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";

import { navigateFresh } from "./org-actions";

export function JoinFromEmail({ token, email }: { token: string; email: string }) {
  const queryClient = useQueryClient();
  const read = JoinOrgToken.safeParse({ token });
  const join = useMutation({
    mutationFn: async (json: JoinOrgToken) => {
      const { org } = await api<{ org: JoinableOrg }>("/api/joinable-organisation/confirm", { method: "POST", json });
      // They're in either way: the switcher has it if this fails.
      await authClient.organization.setActive({ organizationId: org.id }).catch(() => undefined);
    },
    onSuccess: () => navigateFresh(queryClient, "/dashboard"),
  });
  const mistake = read.success ? join.error?.message : read.error.issues[0]?.message;
  return (
    <section className="grid gap-5" aria-labelledby="join-title">
      <h1 id="join-title" className="font-wide text-2xl font-semibold">Join your organisation</h1>
      <p className="text-muted-foreground">
        You&apos;re signed in as <strong className="break-all text-foreground">{email}</strong>. As a member you can open the rooms it shares with its people, and they can see your name and address.
      </p>
      {read.success && <Button size="sm" disabled={join.isPending || join.isSuccess} onClick={() => join.mutate(read.data)}>{join.isPending || join.isSuccess ? "Joining…" : "Join"}</Button>}
      {mistake && <p role="alert" className="text-destructive">{mistake}</p>}
      <Link href="/dashboard" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">Go to your rooms</Link>
    </section>
  );
}
