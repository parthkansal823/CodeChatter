/** Joining an organisation without an invitation, with an address at one of its domains. */
import { z } from "zod";

/** An organisation that's open to whoever has an address at `domain`. */
export type JoinableOrg = { id: string; name: string; domain: string };
/** In at once, or once the link sent to `sentTo` has been opened. */
export type JoinedOrg = { joined: boolean; sentTo: string | null };

export const JoinOrgToken = z.strictObject({ token: z.string().regex(/^[\w-]{43}$/, "That link isn't whole. Copy all of it from the email.") });
export type JoinOrgToken = z.infer<typeof JoinOrgToken>;
