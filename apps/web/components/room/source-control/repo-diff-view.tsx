"use client";

import { markedBlob } from "@codechatter/contracts";

import { BlobDiffView } from "@/components/room/editor/blob-diff-view";
import { useRoomFiles } from "@/components/room/editor/room-files";
import { TextDiffView } from "@/components/room/editor/text-diff-view";

import { useBaseFiles, useRoomRepo } from "./use-repo";

/**
 * A file as it is on GitHub (at the commit the room last synced with, read-only) beside
 * the room's live file, which can be edited here. An added file has nothing on the left,
 * a deleted one nothing on the right. A binary file is compared by what it is, pictures
 * side by side.
 */
export function RepoDiffView({ path, onClose }: { path: string; onClose: () => void }) {
  const repo = useRoomRepo();
  const base = useBaseFiles(repo?.commit);
  const live = useRoomFiles().find((node) => node.path === path);
  const before = base?.get(path);
  const beforeBlob = markedBlob(before);
  const title = (
    <>
      {path} on GitHub
      {repo && (
        <>
          {" "}
          ({repo.branch}, {repo.commit.slice(0, 7)})
        </>
      )}
    </>
  );
  if (beforeBlob || (base && live?.blob)) {
    return (
      <BlobDiffView
        title={title}
        beforeLabel="On GitHub"
        before={beforeBlob ?? (before === undefined ? null : "text")}
        now={live?.blob ?? (live ? "text" : null)}
        onClose={onClose}
      />
    );
  }
  return <TextDiffView path={path} before={before} loaded={Boolean(base)} scheme="github-base" title={title} onClose={onClose} />;
}
