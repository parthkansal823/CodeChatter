"use client";

import { flatten, type TreeNode } from "@codechatter/workspace-model";
import { Eye, SmilePlus, Sparkles } from "lucide-react";
import { useState } from "react";

import { PresenceAvatar, presenceVar } from "@/components/presence/presence";
import { RoomMembers } from "@/components/room/people/room-members";
import { useEditorUi } from "@/components/room/editor/ui-store";
import { usePeers } from "@/components/room/hooks";
import { useRoom } from "@/components/room/room-context";
import { StatusDialog } from "@/components/status/status-dialog";
import { StatusLine } from "@/components/status/status-mark";
import { Button } from "@/components/ui/button";

/** Who is here and which file each person is in (click to jump to their file, or follow them as they move), then who belongs to the room. */
export function PeoplePanel({ tree, onOpen }: { tree: TreeNode[]; onOpen: (node: TreeNode) => void }) {
  const { me, mySlot } = useRoom();
  const peers = usePeers();
  const following = useEditorUi((state) => state.following);
  const follow = useEditorUi((state) => state.follow);
  const [choosing, setChoosing] = useState(false);
  const files = new Map(flatten(tree).map((n) => [n.id, n]));

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center px-3 text-xs font-medium text-muted-foreground">
        People here <span className="ml-1.5 tabular-nums">{peers.length + 1}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <ul className="px-2">
          <li className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
            <PresenceAvatar name={me.user.name} image={me.user.image} personId={me.user.id} slot={mySlot} size={26} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{me.user.name} (you)</span>
              <StatusLine personId={me.user.id} />
            </span>
            <Button variant="ghost" size="icon-xs" aria-label="Set your status" title="Set your status" onClick={() => setChoosing(true)}>
              <SmilePlus />
            </Button>
          </li>
          {peers.map((peer) => {
            const file = peer.activeFileId ? files.get(peer.activeFileId) : undefined;
            return (
              <li key={peer.user.id} className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!file}
                  onClick={() => file && onOpen(file)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent disabled:hover:bg-transparent"
                  title={file ? `Open ${file.path}` : undefined}
                >
                  <PresenceAvatar name={peer.user.name} image={peer.user.image} personId={peer.user.id} slot={peer.user.slot} size={26} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{peer.user.name}</span>
                    <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                      {file && <span aria-hidden className="h-3 w-thread rounded-full" style={{ backgroundColor: presenceVar(peer.user.slot) }} />}
                      {file ? file.path : "Looking around"}
                    </span>
                    {peer.agent && (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Sparkles aria-hidden className="size-3 text-brand" /> The AI is working for them
                      </span>
                    )}
                    <StatusLine personId={peer.user.id} />
                  </span>
                </button>
                <Button
                  variant={following === peer.user.id ? "secondary" : "ghost"}
                  size="icon-xs"
                  aria-pressed={following === peer.user.id}
                  aria-label={following === peer.user.id ? `Stop following ${peer.user.name}` : `Follow ${peer.user.name}`}
                  title={following === peer.user.id ? "Stop following" : "Follow: their file opens for you as they move"}
                  onClick={() => follow(following === peer.user.id ? null : peer.user.id)}
                >
                  <Eye />
                </Button>
              </li>
            );
          })}
          {peers.length === 0 && (
            <li className="px-2 pt-4 text-xs text-muted-foreground">
              Nobody else is here yet. Share the room from the top bar and you’ll see them arrive.
            </li>
          )}
        </ul>
        <RoomMembers />
      </div>
      <StatusDialog meId={me.user.id} open={choosing} onOpenChange={setChoosing} />
    </div>
  );
}
