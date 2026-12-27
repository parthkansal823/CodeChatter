"use client";

import { useEffect } from "react";

import { ensureMonaco } from "@/components/room/monaco-setup";
import { useRoom } from "@/components/room/room-context";

import { watchSecrets } from "./secret-marks";

/** Warns about keys written in the room's open files for as long as the room is open. */
export function useSecretWatch(): void {
  const { room, me, doc, synced, can } = useRoom();
  const canEdit = can("files.edit");
  const isPublic = room.visibility === "public";
  useEffect(() => {
    if (!synced) return;
    let stop: (() => void) | null = null;
    let left = false;
    void ensureMonaco().then(() => {
      if (!left) stop = watchSecrets({ doc, userId: me.user.id, canEdit, isPublic });
    });
    return () => {
      left = true;
      stop?.();
    };
  }, [doc, synced, me.user.id, canEdit, isPublic]);
}
