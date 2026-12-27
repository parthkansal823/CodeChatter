/**
 * `/sign-in?sso=acme.com`: on to an organisation's own sign-in, for its page of apps and for links. It asks first, and says whose it is: a link that went
 * straight through could sign someone in to a stranger's organisation without their noticing.
 */
"use client";

import type { SsoFor } from "@codechatter/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { ssoFor, ssoPage, ssoProblem, startSso } from "@/lib/sso";

export function SsoDoor({ domain, returnTo, problem }: { domain: string; returnTo: string; problem?: string }) {
  const query = useQuery({ queryKey: ["sso-for", domain], queryFn: () => ssoFor(domain), retry: false });
  const go = useMutation({ mutationFn: (sso: NonNullable<SsoFor["sso"]>) => startSso({ providerId: sso.providerId, returnTo, errorPage: ssoPage(domain, returnTo) }) });
  const sso = query.data?.sso;
  const failed = query.error ?? go.error;
  const wrong = failed ? (failed instanceof ApiError && failed.status !== 404 ? failed.detail : "Couldn't open it. Try again.") : ssoProblem(problem);
  const another = `/sign-in${returnTo !== "/dashboard" ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`;
  return (
    <>
      <h1 className="font-wide text-[28px] leading-tight font-semibold tracking-[-0.025em] [overflow-wrap:anywhere]">{sso ? `Sign in to ${sso.name}` : "Single sign-on"}</h1>
      {query.isPending ? (
        <div role="status" aria-label="Looking for your organisation" className="mt-6 grid gap-3"><Skeleton className="h-5 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : (
        <div className="mt-2 grid gap-5">
          <p className="text-muted-foreground [overflow-wrap:anywhere]">
            {sso ? <>You&apos;ll go to {sso.name}&apos;s own sign-in page, for people with an address at <strong className="font-medium text-foreground">{domain}</strong>, and then come back here.</> : query.data ? `No organisation here has single sign-on for ${domain}. Check the address, or sign in another way.` : null}
          </p>
          {wrong && <Banner kind="destructive" role="alert">{wrong}</Banner>}
          {sso && <Button variant="brand" className="h-10 w-full max-sm:h-11" disabled={go.isPending || go.isSuccess} onClick={() => go.mutate(sso)}>{go.isPending || go.isSuccess ? "Opening…" : "Continue"}</Button>}
          {query.isError && <Button variant="outline" className="h-10 w-full max-sm:h-11" onClick={() => void query.refetch()}>Try again</Button>}
        </div>
      )}
      <p className="mt-8 text-center text-muted-foreground">
        <Link href={another as never} className="font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">Sign in another way</Link>
      </p>
    </>
  );
}
