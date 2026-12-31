import { BIN_KEPT_MS, emptyBin, parseDocName } from "@codechatter/workspace-model";
import type { Extension } from "@hocuspocus/server";

/** Files deleted a month ago go for good as their room opens (workspace-model: bin.ts), so it doesn't take longer to open with everything ever deleted in it. */
export function deletedFilesExtension(now: () => number = Date.now): Extension {
  return {
    // After it's loaded, not while: what's changed from here on is saved, and reaches the other instances.
    async afterLoadDocument({ document, documentName }) {
      if (parseDocName(documentName)?.kind !== "files") return;
      try {
        emptyBin(document, { before: now() - BIN_KEPT_MS });
      } catch (error) {
        // Whatever somebody's own program wrote in there, the room opens.
        console.error(`[collab] deleted files of ${documentName} stay`, error);
      }
    },
  };
}
