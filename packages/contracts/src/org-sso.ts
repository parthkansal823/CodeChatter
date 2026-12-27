/**
 * An organisation's single sign-on (Settings, Single sign-on): the email domains it has proved are its own, the identity provider its people sign in
 * through, with OpenID Connect, and what it asks of them. The client secret is written and never read back.
 */
import { z } from "zod";

/** The part of an address after the @, as DNS writes it. Null for anything that can't be a domain a company has. */
export function readDomain(raw: string): string | null {
  const said = raw.trim().toLowerCase().replace(/^(https?:\/\/|.*@)/, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!said || /[\s:@\\%]/.test(said) || !URL.canParse(`https://${said}`)) return null;
  const { hostname } = new URL(`https://${said}`);
  const labels = hostname.split(".");
  const fits = hostname.length <= 253 && labels.length >= 2 && labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) && !/^\d+$/.test(labels.at(-1)!);
  return fits ? hostname : null;
}

const NOT_A_DOMAIN = "Write a domain, such as example.com.";
export const SsoDomain = z
  .string()
  .max(300, NOT_A_DOMAIN)
  .transform((raw, ctx) => {
    const domain = readDomain(raw);
    if (domain === null) ctx.addIssue({ code: "custom", message: NOT_A_DOMAIN });
    return domain ?? z.NEVER;
  });
export const OrgSsoDomainInput = z.strictObject({ domain: SsoDomain });
export type OrgSsoDomainInput = z.infer<typeof OrgSsoDomainInput>;
/** Whether people with an address there may join without an invitation. */
export const OrgSsoDomainRules = z.strictObject({ joinable: z.boolean() });
export type OrgSsoDomainRules = z.infer<typeof OrgSsoDomainRules>;

const issuer = z
  .string()
  .trim()
  .max(500, "That address is too long.")
  // Many guides give the address of the description itself.
  .transform((raw) => raw.replace(/\/\.well-known\/openid-configuration\/?$/, ""))
  .pipe(z.url({ protocol: /^https?$/, error: "Write the whole address, such as https://example.okta.com." }))
  .refine((raw) => {
    if (!URL.canParse(raw)) return true;
    const url = new URL(raw);
    return !url.username && !url.password && !url.search && !url.hash;
  }, "Leave anything after ? or #, and any password, out of the address.");

export const OrgSsoInput = z.strictObject({
  /** What the sign-in page calls it. */
  name: z.string().trim().min(1, "Give it a name people will know, such as your company's.").max(60, "That name is too long.").regex(/^[^\p{Cc}<>]+$/u, "A name can't have < or >."),
  issuer,
  clientId: z.string().trim().min(1, "Enter the client ID.").max(300, "That client ID is too long.").regex(/^[\x21-\x7e]+$/, "A client ID has no spaces."),
  /** Left out to keep the one that's saved, for the same provider and client. */
  clientSecret: z.string().trim().min(8, "That secret looks too short.").max(1000, "That secret is too long.").regex(/^[\x21-\x7e]+$/, "A secret has no spaces.").optional(),
});
export type OrgSsoInput = z.infer<typeof OrgSsoInput>;

/** After how long someone signs in at the provider again, however much they use CodeChatter. */
export const SSO_SESSION_HOURS = [12, 24, 168, 720] as const;
export const OrgSsoRules = z.strictObject({
  /** Members with an address at one of the domains sign in this way only. Not the owners. */
  required: z.boolean(),
  sessionHours: z.union(SSO_SESSION_HOURS.map((hours) => z.literal(hours))),
});
export type OrgSsoRules = z.infer<typeof OrgSsoRules>;

export type OrgSsoDomainView = { domain: string; /** What to add to its DNS. */ record: { name: string; value: string }; verifiedAt: string | null; joinable: boolean };

/** GET orgs/:orgId/sso. */
export type OrgSsoView = OrgSsoRules & {
  domains: OrgSsoDomainView[];
  provider:
    | (Omit<OrgSsoInput, "clientSecret"> & { /** The server can't open the secret any more, so it has to be entered again. */ unreadable: boolean; updatedBy: string | null; updatedAt: string })
    | null;
  /** Where the provider sends people back to: it has to be told this address. */
  redirectUri: string;
  /** Opens the provider's sign-in straight away, for its page of apps. Null until a domain is proved. */
  signInUrl: string | null;
  people: {
    members: number;
    /** Have come in through the provider at least once. */
    connected: number;
    /** With no password or other account to sign in with. */
    onlyThisWay: number;
    /** Members with an address somewhere else, who can't use it. */
    elsewhere: number;
  };
};

/** GET sso/for?domain=: whose single sign-on an address uses, for the sign-in page. */
export type SsoFor = { sso: { providerId: string; name: string; required: boolean } | null };

/** GET sso/mine: for your account's page. */
export type MySso = {
  connected: { providerId: string; name: string; /** Your organisation asks for it, so it stays. */ required: boolean }[];
  /** Your address's organisation has it, and your account isn't connected yet. */
  available: { providerId: string; name: string } | null;
};
