"use client";

import { LogIn, Plus, SquareCode } from "lucide-react";
import { useRouter } from "next/navigation";
import { use } from "react";

import { PageHeader, useMe } from "@/components/app/app-shell";
import { JoinYourOrganisation } from "@/components/app/join-your-organisation";
import { JoinRoomDialog } from "@/components/rooms/join-room-dialog";
import { NewRoomDialog } from "@/components/rooms/new-room-dialog";
import { RoomsTable } from "@/components/rooms/rooms-table";
import { TemplateIcon } from "@/components/rooms/template-icon";
import { TEMPLATES, type TemplateId } from "@/components/rooms/templates";
import { useRooms } from "@/components/rooms/use-rooms";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/banner";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";

/** `?repo=owner/name` (from the /new?repo= link) opens New room on that repository. */
export default function DashboardPage({ searchParams }: { searchParams: Promise<{ repo?: string }> }) {
  const { repo } = use(searchParams);
  const router = useRouter();
  const me = useMe();
  const rooms = useRooms();
  const firstName = me.user.name.split(" ")[0];

  const actions = (
    <>
      <JoinRoomDialog
        trigger={
          <Button variant="outline">
            <LogIn /> Join
          </Button>
        }
      />
      <NewRoomDialog
        trigger={
          <Button variant="brand">
            <Plus /> New room
          </Button>
        }
      />
    </>
  );

  return (
    <>
      <PageHeader
        title="Rooms"
        description={`Welcome back, ${firstName}. Pick up where you left off.`}
        // With no rooms yet, the empty list has them.
        actions={rooms.data?.length === 0 ? undefined : actions}
      />
      {repo && <NewRoomDialog defaultOpen initialRepo={repo} onClosed={() => router.replace("/dashboard")} />}

      <div className="grid gap-8 px-5 py-6 *:min-w-0 sm:px-8">
        <JoinYourOrganisation />
        {rooms.isPending ? (
          <div role="status" aria-label="Loading your rooms" className="surface divide-y">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-5 py-3.5">
                <Skeleton className="size-9 rounded-lg" />
                <div className="grid gap-1.5">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3 w-24" />
                </div>
              </div>
            ))}
          </div>
        ) : rooms.isError ? (
          <Banner
            kind="destructive"
            role="alert"
            title="Couldn’t load your rooms."
            action={
              <Button variant="outline" size="sm" onClick={() => rooms.refetch()}>
                Try again
              </Button>
            }
          >
            Check your connection, then try again.
          </Banner>
        ) : rooms.data.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon={SquareCode}
              tone="blue"
              title="No rooms yet"
              actions={actions}
            >
              A room is a shared workspace: files, a terminal, chat, and a sandbox to run code. Start one and send
              the link, or join a room someone shared with you.
            </EmptyState>
          </div>
        ) : (
          <RoomsTable rooms={rooms.data} />
        )}
        {/* Someone with a page of rooms knows where New room is. */}
        {rooms.isSuccess && rooms.data.length < 6 && <Starters />}
      </div>
    </>
  );
}

/** A few ways to begin, for someone who doesn't have much here yet. Each opens New room on that template. */
const STARTERS: Array<{ id: TemplateId; why: string }> = [
  { id: "tour", why: "See everything a room can do" },
  { id: "python", why: "A script and its tests, ready to run" },
  { id: "react", why: "An app that updates as you type" },
  { id: "dsa", why: "A problem with tests to pass" },
];

function Starters() {
  return (
    <section aria-labelledby="starters-heading">
      <h2 id="starters-heading" className="text-sm font-medium text-muted-foreground">
        Start with something that already works
      </h2>
      <ul className="mt-2.5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {STARTERS.map(({ id, why }) => {
          const template = TEMPLATES.find((t) => t.id === id)!;
          return (
            <li key={id}>
              <NewRoomDialog
                initialTemplate={id}
                trigger={
                  <button type="button" className="surface flex size-full items-center gap-3 p-3 text-left transition-colors hover:border-foreground/30 hover:bg-accent">
                    <TemplateIcon template={template} />
                    <span className="min-w-0">
                      <span className="block font-medium">{template.name}</span>
                      <span className="block text-xs text-pretty text-muted-foreground">{why}</span>
                    </span>
                  </button>
                }
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
