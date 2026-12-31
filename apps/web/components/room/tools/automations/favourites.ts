/** Each person's own favourite automations: kept in the document of the room only they can open (room:ID:mine:<userId>, as their private notes), so they're there on their other computers and nobody else sees them. By the file's id, so a flow that's renamed or moved stays one. */
"use client";

import { roomDocName } from "@codechatter/workspace-model";

import { useRoom } from "@/components/room/room-context";
import { useYVersion } from "@/components/room/tools/api-studio/connection";
import { useDocConnection } from "@/components/room/tools/docs/connection";

export function useFavouriteFlows() {
  const { room, me } = useRoom();
  const mine = useDocConnection(roomDocName(room.id, "mine", me.user.id));
  const map = mine ? mine.doc.getMap<true>("favouriteFlows") : null;
  useYVersion(map);
  return {
    /** Not until what's saved has come: a star pressed before that could be for one that's a favourite already. */
    ready: Boolean(mine?.synced),
    has: (fileId: string) => map?.has(fileId) ?? false,
    toggle(fileId: string) {
      if (!map) return;
      if (map.has(fileId)) map.delete(fileId);
      else map.set(fileId, true);
    },
  };
}
