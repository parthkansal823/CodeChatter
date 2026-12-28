"use client";

import type { GitRepository, GitRequestInput, GitResponse, GitStatus } from "@codechatter/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import * as Y from "yjs";

import { useRoom } from "@/components/room/room-context";
import { api } from "@/lib/api";

/**
 * Git in the room's sandbox, from the browser (API: sandbox/git.controller.ts). The
 * status is read again a moment after the room's files change, so edits, and git used
 * from the terminal, show up without a refresh button. `repository` is the folder of the
 * repository in the room, "" for the room's top folder.
 */

export const gitKey = (roomId: string, repository: string, what: "status" | "branches" | "log" | "show") => ["sandbox-git", roomId, repository, what] as const;
const repositoriesKey = (roomId: string) => ["sandbox-git-repositories", roomId] as const;

/** A repository's path as the room has it. */
export const roomPath = (repository: string, path: string) => (repository ? `${repository}/${path}` : path);

function stateVector(doc: Y.Doc): string {
  let binary = "";
  for (const byte of Y.encodeStateVector(doc)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** One request; ops that read the files carry this browser's state vector, so git sees its latest edits. */
export function gitRequest<Op extends GitResponse["op"]>(roomId: string, doc: Y.Doc, repository: string, request: GitRequestInput & { op: Op }): Promise<Extract<GitResponse, { op: Op }>> {
  const withEdits = request.op === "status" || request.op === "stage" || request.op === "commit" ? { ...request, stateVector: stateVector(doc) } : request;
  return api<Extract<GitResponse, { op: Op }>>(`/api/rooms/${roomId}/git`, { method: "POST", json: repository ? { ...withEdits, repository } : withEdits });
}

const chosenKey = (roomId: string) => `cc:sandbox-git-repository:${roomId}`;
function storedChoice(roomId: string): string | null {
  try {
    return localStorage.getItem(chosenKey(roomId));
  } catch {
    return null;
  }
}

/**
 * The room's repositories, and the one the panel shows: the last one chosen here, while it's still there; otherwise the top folder's, or the first
 * found when that has none.
 */
export function useRepositories(): { repositories: GitRepository[]; repository: string; loading: boolean; choose: (folder: string) => void; reload: () => Promise<unknown> } {
  const { room, doc } = useRoom();
  const [chosen, setChosen] = useState(() => storedChoice(room.id));
  const query = useQuery({
    queryKey: repositoriesKey(room.id),
    queryFn: async () => (await gitRequest(room.id, doc, "", { op: "repositories" })).repositories,
    staleTime: 10_000,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    retry: false,
  });
  const repositories = query.data ?? [];
  const has = (folder: string | null) => folder !== null && repositories.some((each) => each.folder === folder);
  return {
    repositories,
    repository: has(chosen) ? chosen! : has("") ? "" : (repositories[0]?.folder ?? ""),
    loading: query.isPending,
    choose: (folder) => {
      setChosen(folder);
      try {
        localStorage.setItem(chosenKey(room.id), folder);
      } catch {
        // Private windows: the choice just isn't remembered.
      }
    },
    reload: query.refetch,
  };
}

/** The repository's status, kept fresh while it's shown. */
export function useGitStatus(repository: string, enabled: boolean) {
  const { room, doc } = useRoom();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: gitKey(room.id, repository, "status"),
    queryFn: async () => (await gitRequest(room.id, doc, repository, { op: "status" })).status,
    enabled,
    staleTime: 2000,
    // Files may have changed while the view was closed (no listener then): ask again whenever it opens.
    refetchOnMount: "always",
    // git used from a terminal can change only .git, which never reaches the room's files.
    refetchInterval: enabled ? 20_000 : false,
    retry: false,
  });
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // At most once every 1.5 s, starting from the first change: a busy room still gets fresh status.
    const onUpdate = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void client.invalidateQueries({ queryKey: gitKey(room.id, repository, "status") });
      }, 1500);
    };
    doc.on("update", onUpdate);
    return () => {
      doc.off("update", onUpdate);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, doc, client, room.id, repository]);
  return query;
}

/** Put a status an operation returned in place, and let branches and history reload. */
export function useGitApply(repository: string) {
  const { room } = useRoom();
  const client = useQueryClient();
  return (status: GitStatus, { history = false } = {}) => {
    client.setQueryData(gitKey(room.id, repository, "status"), status);
    void client.invalidateQueries({ queryKey: gitKey(room.id, repository, "branches") });
    if (!history) return;
    void client.invalidateQueries({ queryKey: gitKey(room.id, repository, "log") });
    // The chooser shows each one's branch.
    void client.invalidateQueries({ queryKey: repositoriesKey(room.id) });
  };
}
