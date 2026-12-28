"use client";

import { chatUnreadLabel, type RoomSummary } from "@codechatter/contracts";
import { GitBranch, Globe2, Lock, MoreHorizontal, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { PresenceAvatar, slotFor } from "@/components/presence/presence";
import { useMe } from "@/components/app/app-shell";
import { useChatUnread } from "@/components/room/chat-unread";
import { TemplateIcon } from "@/components/rooms/template-icon";
import { templateOf } from "@/components/rooms/templates";
import { useDeleteRoom } from "@/components/rooms/use-rooms";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconTile } from "@/components/ui/icon-tile";
import { formatRelativeTime } from "@/lib/format";

const ROLE_LABEL: Record<RoomSummary["role"], string> = {
  owner: "Owner",
  editor: "Editor",
  runner: "Can run",
  viewer: "Viewer",
  interviewer: "Interviewer",
  candidate: "Candidate",
};

export function RoomsTable({ rooms }: { rooms: RoomSummary[] }) {
  const me = useMe();
  const unread = useChatUnread(me.user.id).rooms;
  const remove = useDeleteRoom();
  const [confirming, setConfirming] = useState<RoomSummary | null>(null);

  return (
    <>
      <div className="surface overflow-hidden">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b bg-panel text-xs text-muted-foreground">
              <th className="py-2.5 pr-4 pl-4 font-medium sm:pl-5">Room</th>
              {/* A phone shows these under the name instead: the columns don't fit. */}
              <th className="hidden py-2.5 pr-4 font-medium sm:table-cell">People</th>
              <th className="hidden py-2.5 pr-4 font-medium sm:table-cell">Access</th>
              <th className="hidden py-2.5 pr-4 font-medium sm:table-cell">Active</th>
              <th className="w-12 py-2.5 pr-4" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => {
              const template = templateOf(room.templateId);
              const count = unread.find((item) => item.roomId === room.id)?.count ?? 0;
              return (
              <tr key={room.id} className="group relative border-b transition-colors last:border-b-0 hover:bg-accent">
                <td className="py-3 pr-4 pl-4 [overflow-wrap:anywhere] sm:pl-5">
                  <div className="flex items-start gap-3">
                    {room.repo ? <IconTile icon={GitBranch} tone="slate" /> : <TemplateIcon template={template} />}
                    <div className="min-w-0">
                      {/* The whole row opens the room; the link sits on the name for a11y. */}
                      <Link href={`/rooms/${room.id}` as never} className="font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring">
                        {room.name}
                      </Link>
                      {count > 0 && <span aria-label={`${chatUnreadLabel(count)} unread messages`} className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[10px] font-semibold text-brand-foreground tabular-nums">{chatUnreadLabel(count)}</span>}
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-mono">{room.id}</span>
                        <span aria-hidden className="h-3 w-px bg-border" />
                        <span className={room.repo ? "truncate font-mono" : undefined}>{room.repo ?? template.name}</span>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground sm:hidden">
                        {room.visibility === "private" ? "Private" : "Public"}, {ROLE_LABEL[room.role].toLowerCase()}, active {formatRelativeTime(room.lastActiveAt)}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="hidden py-3 pr-4 sm:table-cell">
                  <div className="flex items-center gap-1">
                    {room.members.slice(0, 4).map((m) => (
                      <PresenceAvatar key={m.id} name={m.name} image={m.image} personId={m.id} size={22} slot={slotFor(m.id)} />
                    ))}
                    {room.memberCount > 4 && <span className="ml-1 text-xs text-muted-foreground">+{room.memberCount - 4}</span>}
                  </div>
                </td>
                <td className="hidden py-3 pr-4 sm:table-cell">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    {room.visibility === "private" ? <Lock className="size-3.5" /> : <Globe2 className="size-3.5" />}
                    {room.visibility === "private" ? "Private" : "Public"}
                  </span>
                  <div className="mt-0.5 text-xs text-muted-foreground">{ROLE_LABEL[room.role]}</div>
                </td>
                <td className="hidden py-3 pr-4 text-muted-foreground sm:table-cell">{formatRelativeTime(room.lastActiveAt)}</td>
                <td className="relative z-10 py-3 pr-4 text-right">
                  {room.role === "owner" && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${room.name}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirming(room)}>
                          <Trash2 className="size-4" /> Delete room
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {confirming?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its files, history and chat are deleted for everyone in the room. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep room</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/88"
              onClick={() => {
                const room = confirming!;
                remove.mutate(room.id, {
                  onSuccess: () => toast.success(`Deleted ${room.name}`),
                  onError: () => toast.error(`Couldn't delete ${room.name}. Try again.`),
                });
              }}
            >
              Delete room
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
