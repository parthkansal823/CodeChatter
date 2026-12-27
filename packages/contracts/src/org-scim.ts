/** An organisation's company directory (Settings, Single sign-on): with SCIM, it adds people here and takes them out as they join and leave the company. */
import { z } from "zod";

/** What its directory signs in to CodeChatter with. Written so that a scanner can tell what it is. */
export const DIRECTORY_TOKEN_PREFIX = "ccscim_";

/** Which of the directory's groups the organisation's admins are in. Null when roles are set by hand. */
export const OrgScimAdmins = z.strictObject({ groupId: z.string().min(1).max(64).nullable() });
export type OrgScimAdmins = z.infer<typeof OrgScimAdmins>;

/** How many of the directory's groups are listed. */
export const SCIM_GROUPS_SHOWN = 500;

/** GET orgs/:orgId/scim. */
export type OrgScimView = {
  /** Where the directory sends its changes. */
  address: string;
  token: { /** The last few characters, to tell it by. */ end: string; madeAt: string; madeBy: string | null; lastUsedAt: string | null } | null;
  people: { /** Members it looks after. */ active: number; /** People it has taken out. */ out: number };
  groups: { id: string; name: string; people: number }[];
  /** Its name is null when the directory has deleted the group. */
  admins: { id: string; name: string | null } | null;
  /** The last thing it asked for that wasn't done, until that works. */
  refused: { why: string; at: string } | null;
};

/** The answer to making a token, the only one that has it. */
export type OrgScimToken = { token: string; view: OrgScimView };
