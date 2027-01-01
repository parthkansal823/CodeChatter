"use client";

import { markedBlob } from "@codechatter/contracts";

import { BlobDiffView } from "@/components/room/editor/blob-diff-view";
import { TextDiffView } from "@/components/room/editor/text-diff-view";
import { useRoomFiles } from "@/components/room/editor/room-files";

import { checkpointTitle, useCheckpointFiles, useCheckpoints } from "./checkpoints";

/**
 * A file as it was at a checkpoint (read-only) beside the live file, which can be edited
 * here. A binary file on either side is compared by what it is (images side by side)
 * instead of as text.
 */
export function HistoryDiffView({ checkpointId, path, onClose }: { checkpointId: string; path: string; onClose: () => void }) {
  const files = useCheckpointFiles(checkpointId);
  const live = useRoomFiles().find((node) => node.path === path);
  const checkpoint = useCheckpoints()?.find((c) => c.id === checkpointId);
  const when = checkpoint ? new Date(checkpoint.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
  const title = (
    <>
      {path} at “{checkpoint ? checkpointTitle(checkpoint) : "a checkpoint"}”{when && <> ({when})</>}
    </>
  );
  const before = files?.get(path);
  const beforeBlob = markedBlob(before);
  if (beforeBlob || live?.blob) {
    return (
      <BlobDiffView
        title={title}
        beforeLabel="At the checkpoint"
        before={beforeBlob ?? (before === undefined ? null : "text")}
        now={live?.blob ?? (live ? "text" : null)}
        onClose={onClose}
      />
    );
  }
  return <TextDiffView path={path} before={before} loaded={Boolean(files)} scheme={`checkpoint-${checkpointId}`} title={title} onClose={onClose} />;
}
