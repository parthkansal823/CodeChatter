/** An organisation as one zip, for its owners (api: orgs/org-export.*): what they're told before, and how far a download has got. */

export type OrgExportView = {
  /** Every room the organisation has. */
  rooms: number;
  /** Those this owner may open: only these come with what's in them. */
  open: number;
  /** Why the organisation's rules keep them out of its rooms, if they do. */
  refusal: string | null;
};

/** A download that's ready to start, once. */
export type OrgExportTicket = { id: string };

export type OrgExportState =
  /** Not started: the browser hasn't asked for the file yet. */
  | "ready"
  | "running"
  | "done"
  /** The browser stopped taking it. */
  | "stopped"
  | "failed";

export type OrgExportProgress = {
  state: OrgExportState;
  rooms: number;
  /** Rooms gone through so far, of either kind. */
  done: number;
  /** Listed by name only, as this person may not open them. */
  closed: number;
  /** With something left out that should have been there: a file too large, files that couldn't be read. */
  incomplete: number;
  bytes: number;
};

/**
 * What collab answers with when the API takes out a room's pages, drawings, tasks and the rest: one of these on each line. The last is `done`, so an answer that was
 * cut off never looks whole.
 */
export type TakenOutLine = { path: string; text: string } | { problem: string } | { done: true };

/** What the token for it names, so it opens nothing else. */
export const takeOutSubject = (roomId: string) => `take-out:${roomId}`;
