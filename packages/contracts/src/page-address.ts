/**
 * An address its author chose for a published page: /p/acme/onboarding, beside the long link, which goes on working. The names are an organisation's own, so
 * nobody else can take one of them, or have a page that looks like theirs. Someone's own workspace has no name anybody should see: there, a name is among
 * its room's, whose code the long link has too.
 */
import { z } from "zod";

import { RoomCode } from "./rooms.js";

export const PAGE_NAME_MAX = 60;
export const PageName = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Write an address.")
  .max(PAGE_NAME_MAX, `An address is up to ${PAGE_NAME_MAX} characters.`)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use letters, digits and single hyphens, such as team-handbook.");

/** Whose names it's among, as the address says it: an organisation's own short name, or a room's code. */
const OrgPart = z.string().regex(/^[a-z0-9]+(?:-+[a-z0-9]+)*$/).max(100);
export const PageAddress = z.object({ space: z.union([RoomCode, OrgPart]), name: PageName });
export type PageAddress = z.infer<typeof PageAddress>;

/** What an address starts with, for a room of this organisation. An organisation's short name can be anything; one that isn't fit for an address isn't used. */
export const spaceName = (org: { slug: string; personal: boolean }, roomId: string): string => (!org.personal && OrgPart.safeParse(org.slug).success ? org.slug : roomId);

/** `name` is null for a page without one. `others` are this room's pages that have one: a page can take theirs over. */
export type PageAddressView = { space: string; name: string | null; others: Array<{ pageId: string; name: string }> };
/** `move`: from another page of the same room. */
export const SetPageAddress = z.strictObject({ name: PageName, move: z.boolean().default(false) });
export type SetPageAddress = z.input<typeof SetPageAddress>;

/** What a page could be called, from its title. Empty if the title has nothing an address can be made of. */
export const pageNameFor = (title: string): string =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PAGE_NAME_MAX)
    .replace(/-+$/, "");

/** What a token for collab's own route is about, when the page was asked for by its address and not by its link. */
export const addressedSubject = (roomId: string, pageId: string) => `published-at:${roomId}:${pageId}`;
