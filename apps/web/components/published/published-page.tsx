/** A page published to the web, as anyone with its link reads it. */
"use client";

import type { PublishedPage } from "@codechatter/contracts";
import { useQuery } from "@tanstack/react-query";
import { FileX2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import { Logo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";

import { PublishedBlocks } from "./published-blocks";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** `path` is null for an address that can't be a page's link. */
export function PublishedPageView({ path }: { path: `/api/published/${string}` | `/api/published-at/${string}` | null }) {
  const query = useQuery({ queryKey: ["published", path], queryFn: () => api<PublishedPage>(path!), enabled: path !== null, retry: (count, error) => !(error instanceof ApiError) && count < 2, staleTime: 30_000 });
  const page = query.data;
  const title = page?.title;
  useEffect(() => {
    if (title) document.title = `${title} · CodeChatter`;
  }, [title]);
  const gone = path === null || (query.error instanceof ApiError && query.error.status === 404);
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex items-center justify-between gap-3 border-b px-5 py-2.5 print:hidden">
        <Link href="/" aria-label="CodeChatter" className="rounded-sm"><Logo /></Link>
        <ThemeToggle />
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 sm:px-8">
        {query.isPending && !gone ? (
          <div role="status" aria-label="Loading the page" className="grid gap-3"><Skeleton className="h-9 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-3/4" /></div>
        ) : page ? (
          <article>
            <h1 className="font-wide text-3xl font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{page.icon && <span aria-hidden className="mr-2">{page.icon}</span>}{page.title}</h1>
            <p className="mt-2 mb-8 text-xs text-muted-foreground">Last changed <time dateTime={new Date(page.updatedAt).toISOString()}>{day.format(page.updatedAt)}</time></p>
            {page.blocks.length ? <PublishedBlocks blocks={page.blocks} pictures={`${path}/pictures`} /> : <p className="text-muted-foreground">There&apos;s nothing on this page yet.</p>}
          </article>
        ) : gone ? (
          <EmptyState icon={FileX2} title="This page isn't published" as="h1">Its link was turned off, or isn&apos;t whole. Ask whoever sent it to you.</EmptyState>
        ) : (
          <EmptyState icon={RefreshCw} title="Couldn't open the page" as="h1" actions={<Button size="sm" variant="outline" onClick={() => void query.refetch()}>Try again</Button>}>
            {query.error instanceof ApiError ? query.error.detail : "Check your connection, then try again."}
          </EmptyState>
        )}
      </main>
      <footer className="border-t px-5 py-4 text-center text-xs text-muted-foreground print:hidden">
        Written in a room on <Link href="/" className="underline underline-offset-4 hover:text-foreground">CodeChatter</Link>
      </footer>
    </div>
  );
}
