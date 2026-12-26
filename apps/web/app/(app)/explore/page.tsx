"use client";

import type { ExploreRoom } from "@codechatter/contracts";
import { useQuery } from "@tanstack/react-query";
import { Compass, GitFork, Search, SearchX, Users } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";

import { PageHeader } from "@/components/app/app-shell";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";

/**
 * Explore: the public rooms, most recently active first, searchable by name or
 * description. Opening one is read-only for anyone who isn't in it; Fork, in the room,
 * makes a copy of its code that's yours.
 */
export default function ExplorePage() {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const rooms = useQuery({
    queryKey: ["explore", q],
    queryFn: () => api<{ rooms: ExploreRoom[] }>(`/api/rooms/explore${q ? `?q=${encodeURIComponent(q)}` : ""}`).then((r) => r.rooms),
  });

  return (
    <>
      <PageHeader title="Explore" description="Rooms people have made public. Open one to look around, or fork it to get a copy that's yours." />
      <div className="grid gap-4 px-5 py-6 sm:px-8">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search public rooms" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or description" className="pl-8 max-sm:h-11" />
        </div>
        {!rooms.data ? (
          rooms.isError ? (
            <Banner kind="destructive" role="alert" title="Couldn’t load the public rooms." action={<Button size="sm" variant="outline" onClick={() => void rooms.refetch()}>Try again</Button>}>Check your connection, then try again.</Banner>
          ) : (
            <div className="grid gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          )
        ) : rooms.data.length === 0 ? (
          <div className="surface">
            {q ? (
              <EmptyState icon={SearchX} title={`No public room matches “${q}”`} actions={<Button variant="outline" onClick={() => setQuery("")}>Clear the search</Button>}>
                Try fewer words, or part of the room’s name.
              </EmptyState>
            ) : (
              <EmptyState icon={Compass} tone="teal" title="No public rooms yet" actions={<Button variant="outline" asChild><Link href="/dashboard">Go to your rooms</Link></Button>}>
                To share one of yours here, open it and press the lock beside its code. Anyone signed in can then look around and fork it, and only its members can change it.
              </EmptyState>
            )}
          </div>
        ) : (
          <ul aria-label="Public rooms" className="surface divide-y overflow-hidden">
            {rooms.data.map((room) => (
              <li key={room.id}>
                <Link href={`/rooms/${room.id}` as never} className="grid gap-1 px-5 py-3.5 transition-colors hover:bg-accent focus-visible:-outline-offset-2">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{room.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{room.id}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">active {formatRelativeTime(room.lastActiveAt)}</span>
                  </span>
                  {room.description && <span className="line-clamp-2 text-sm text-muted-foreground">{room.description}</span>}
                  <span className="flex items-center gap-3 text-xs text-muted-foreground">
                    {room.owner && <span>by {room.owner}</span>}
                    <span className="flex items-center gap-1">
                      <Users className="size-3.5" /> {room.memberCount}
                    </span>
                    {room.forkedFrom && (
                      <span className="flex items-center gap-1">
                        <GitFork className="size-3.5" /> from {room.forkedFrom.name}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
