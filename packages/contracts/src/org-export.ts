/** An organisation as one zip, for its owners (api: orgs/org-export.*): what they're told before, and how far a download has got. */

export type OrgExportView = {
  /** Every room the organisation has. */
  rooms: number;
  /** Those this owner may open: only these come with their files and chat. */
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
