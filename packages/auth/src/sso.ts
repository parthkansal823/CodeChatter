/**
 * Single sign-on: an organisation's people sign in through its own identity provider (Okta, Entra ID, Google Workspace, Keycloak…), with OpenID Connect.
 * The sign-in library's plugin speaks the protocol; who may come in through it, as whom and for how long is decided here.
 *  - A provider is only one while its organisation has proved an email domain, and only lets in people with an address at exactly that domain.
 *  - Coming in makes the person a member. The sign-in ends when the organisation says, however much it's used.
 *  - An organisation can ask its members to sign in this way only. Its owners still can another way, or a broken provider would lock everyone out.
 */
import { schema, ssoHolds, type Db, type SealedText, type SsoOrg } from "@codechatter/db";
import { APIError } from "better-auth/api";
import type { BetterAuthOptions, GenericEndpointContext } from "better-auth";
import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";

import { uuidv7 } from "./ids.js";

export interface SsoOptions {
  /** The provider's client secret, or null when this server can't open it. */
  openSecret: (orgId: string, sealed: SealedText<"org-sso">) => string | null;
  /** Identity providers inside the server's own network that may be called: "host" for any port, or "host:port". */
  privateHosts: readonly string[];
  /** Someone's account was connected to an organisation's provider for the first time. */
  onConnected?: (input: { orgId: string; person: { id: string; email: string; name: string }; newAccount: boolean; joined: boolean }) => Promise<void>;
}

const PREFIX = "sso-";
export const ssoProviderId = (orgId: string): string => `${PREFIX}${orgId}`;
export const ssoOrgId = (providerId: unknown): string | null => (typeof providerId === "string" && providerId.startsWith(PREFIX) && providerId.length > PREFIX.length ? providerId.slice(PREFIX.length) : null);
/** Where the identity provider sends people back to. It has to be told this exact address. */
export const ssoRedirectUri = (appUrl: string, orgId: string): string => new URL(`/api/auth/sso/callback/${ssoProviderId(orgId)}`, appUrl).href;

/** What someone held to single sign-on left working (their agents' tokens) stops this long after they last came through the provider, as someone who left never will. */
export const SSO_TOKEN_DAYS = 30;
const HOUR = 3600_000;
const GOOGLE = "https://accounts.google.com";
const CALLBACK = /^\/sso\/callback\/[^/]+$/;
const isCallback = (path: string | undefined): boolean => path !== undefined && CALLBACK.test(path);
const isOwner = (role: string): boolean => role.split(",").some((one) => one.trim() === "owner");

/** The domain of a plain address, in lower case. Null for anything with more than one @, which programs read differently. */
export function domainOf(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const parts = email.trim().toLowerCase().split("@");
  return parts.length === 2 && parts[0] && parts[1] ? parts[1] : null;
}

/** Whose single sign-on people at this domain use, once it's proved and connected. */
export async function ssoForDomain(db: Db, domain: string | null): Promise<SsoOrg | null> {
  if (!domain) return null;
  const { orgSso, orgSsoDomains } = schema;
  const [found] = await db
    .select({ orgId: orgSso.orgId, name: orgSso.name, required: orgSso.required })
    .from(orgSsoDomains)
    .innerJoin(orgSso, eq(orgSso.orgId, orgSsoDomains.orgId))
    .where(and(eq(orgSsoDomains.domain, domain), isNotNull(orgSsoDomains.verifiedAt)))
    .limit(1);
  return found ?? null;
}

/** Whether someone held to single sign-on hasn't come through it for so long that what they left working (their agents) should stop. */
export async function ssoLapsed(db: Db, userId: string, now = new Date()): Promise<boolean> {
  const [held] = await ssoHolds(db, userId);
  if (!held) return false;
  const { account } = schema;
  const [recent] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, ssoProviderId(held.orgId)), gt(account.updatedAt, new Date(now.getTime() - SSO_TOKEN_DAYS * 24 * HOUR))))
    .limit(1);
  return !recent;
}

export const ssoRequired = (name: string): APIError =>
  new APIError("FORBIDDEN", { code: "SSO_REQUIRED", message: `${name} asks its members to sign in with single sign-on. Choose “Single sign-on” instead.` });

/**
 * The plugin's provider, made from what the organisation saved. It's looked up by its id only: by email or domain, the plugin would also take one that
 * nobody has proved. Null while there's no proved domain, so nothing can be signed in to.
 */
async function providerRow(db: Db, sso: SsoOptions, providerId: unknown): Promise<Record<string, unknown> | null> {
  const orgId = ssoOrgId(providerId);
  if (!orgId) return null;
  const { orgSso, orgSsoDomains } = schema;
  const [row] = await db.select().from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1);
  if (!row) return null;
  const domains = await verifiedDomains(db, orgId);
  if (!domains.length) return null;
  const clientSecret = sso.openSecret(orgId, row.clientSecretSealed);
  if (clientSecret === null) return null;
  return {
    id: orgId,
    providerId: ssoProviderId(orgId),
    issuer: row.issuer,
    domain: domains.join(","),
    domainVerified: true,
    organizationId: null,
    userId: null,
    samlConfig: null,
    oidcConfig: JSON.stringify({
      issuer: row.issuer,
      discoveryEndpoint: `${row.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
      authorizationEndpoint: row.endpoints.authorization,
      tokenEndpoint: row.endpoints.token,
      ...(row.endpoints.userInfo && { userInfoEndpoint: row.endpoints.userInfo }),
      jwksEndpoint: row.endpoints.jwks,
      tokenEndpointAuthentication: row.endpoints.tokenAuth,
      clientId: row.clientId,
      clientSecret,
      pkce: true,
      // Nothing is done for the person later, so nothing that would allow it is asked for.
      scopes: ["openid", "email", "profile"],
      overrideUserInfo: false,
    }),
  };
}

async function verifiedDomains(db: Db, orgId: string): Promise<string[]> {
  const { orgSsoDomains } = schema;
  const rows = await db.select({ domain: orgSsoDomains.domain }).from(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), isNotNull(orgSsoDomains.verifiedAt))).orderBy(orgSsoDomains.domain);
  return rows.map((row) => row.domain);
}

type Query = { model: string; where?: { field: string; value: unknown }[] };
/** The plugin's questions about providers, answered from the organisations' settings. Everything else goes on to the database. */
export function ssoProviderReads(db: Db, sso: SsoOptions) {
  return {
    is: (query: { model: string }): boolean => query.model === "ssoProvider",
    one: (query: Query): Promise<Record<string, unknown> | null> => providerRow(db, sso, query.where?.find((part) => part.field === "providerId")?.value),
  };
}

/** What the identity provider said about someone, before it counts. A `error` refuses them; the sign-in page says it in words. */
export function refusedByClaims(input: { email: unknown; claims: Record<string, unknown>; issuer: string; domains: readonly string[] }): { error: string; errorDescription: string } | null {
  const domain = domainOf(input.email);
  if (!domain || !input.domains.includes(domain)) return { error: "SSO_WRONG_DOMAIN", errorDescription: "That address isn't at one of the organisation's own domains." };
  // Left out by many. Said to be false, someone may have typed in an address that isn't theirs.
  const verified = input.claims.email_verified;
  if (verified === false || (typeof verified === "string" && verified.toLowerCase() === "false")) return { error: "SSO_EMAIL_UNVERIFIED", errorDescription: "The organisation's sign-in says that address isn't confirmed." };
  // Anyone can have a Google account with a work address. Only an account the company's Workspace manages has its domain here.
  const hosted = input.claims.hd;
  if (input.issuer.replace(/\/$/, "") === GOOGLE && !(typeof hosted === "string" && input.domains.includes(hosted.toLowerCase()))) return { error: "SSO_WRONG_DOMAIN", errorDescription: "That Google account isn't managed by the organisation." };
  return null;
}

type Validate = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;
type SessionOf = (ctx: GenericEndpointContext) => Promise<{ user: { id: string } } | null>;

export function ssoHooks(db: Db, sso: SsoOptions | undefined, appUrl: string, currentSession: SessionOf) {
  const { account, invitation, member, orgSso, organization, user } = schema;
  /** Whose accounts were made in this request, to tell them from ones that were there. */
  const fresh = new WeakMap<object, string>();
  const callbackOrg = (ctx: GenericEndpointContext | null | undefined): string | null => (ctx && isCallback(ctx.path) ? ssoOrgId((ctx.params as Record<string, unknown> | undefined)?.providerId) : null);

  /** Makes the person a member, with the role they were invited with if they were. True when they weren't one. */
  async function join(orgId: string, person: { id: string; email: string }): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [org] = await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, orgId)).for("update");
      if (!org) throw new APIError("FORBIDDEN", { code: "SSO_GONE", message: "That organisation no longer exists." });
      const [already] = await tx.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, person.id))).limit(1);
      if (already) return false;
      const invited = await tx
        .select()
        .from(invitation)
        .where(and(eq(invitation.organizationId, orgId), eq(invitation.email, person.email.toLowerCase()), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())));
      let role = invited[0]?.role || "member";
      if (isOwner(role)) {
        // As when it's accepted by hand: only while whoever sent it is still an owner.
        const [inviter] = await tx.select({ role: member.role }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, invited[0]!.inviterId))).limit(1);
        if (!inviter || !isOwner(inviter.role)) role = "member";
      }
      if (invited.length) await tx.update(invitation).set({ status: "accepted" }).where(inArray(invitation.id, invited.map((one) => one.id)));
      await tx.insert(member).values({ id: uuidv7(), organizationId: orgId, userId: person.id, role, createdAt: new Date() });
      return true;
    });
  }

  const validateUserInfo: Validate = async (data, ctx) => {
    if (data.source.method !== "sso-oidc" || !("sso" in data.source) || !data.source.sso) return;
    const orgId = ssoOrgId(data.source.sso.providerId);
    const [row] = orgId ? await db.select({ issuer: orgSso.issuer }).from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1) : [];
    if (!orgId || !row) return { error: "SSO_GONE", errorDescription: "That organisation doesn't use single sign-on any more." };
    const refused = refusedByClaims({ email: data.user.email, claims: (data.source.sso.profile ?? {}) as Record<string, unknown>, issuer: row.issuer, domains: await verifiedDomains(db, orgId) });
    if (refused) return refused;
    if (data.source.action !== "link-account") return;

    // From here an account that's already there would be opened by the organisation's provider from now on.
    const id = String(data.user.id);
    const [person] = await db.select({ role: user.role, twoFactorEnabled: user.twoFactorEnabled }).from(user).where(eq(user.id, id)).limit(1);
    const [other] = await db.select({ id: account.id }).from(account).where(and(eq(account.userId, id), eq(account.providerId, ssoProviderId(orgId)))).limit(1);
    if (other) return { error: "SSO_OTHER_PERSON", errorDescription: "That address already belongs to another account at the organisation's sign-in." };
    if (person?.twoFactorEnabled || (person?.role ?? "").split(",").includes("admin")) {
      // Whoever runs the provider could otherwise step over the code this person asked for. A member has let the organisation in already.
      const [membership] = await db.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, id))).limit(1);
      const signedIn = membership ? null : await currentSession(ctx).catch(() => null);
      if (!membership && signedIn?.user.id !== id) return { error: "SSO_SIGN_IN_FIRST", errorDescription: "This account has two-factor sign-in on. Sign in as usual once, then connect single sign-on in Settings, Preferences." };
    }
  };

  const databaseHooks = {
    user: {
      create: {
        before: async (person: { email: string; emailVerified?: boolean | null; name?: string | null } & Record<string, unknown>, ctx: GenericEndpointContext | null) => {
          if (callbackOrg(ctx)) {
            if (ctx) fresh.set(ctx.context, person.email);
            // The organisation proved the domain is its own, so its word is enough. Pictures are left where they are: many can't be seen without signing in there.
            return { data: { ...person, emailVerified: true, name: person.name?.trim() || person.email.split("@")[0]!, image: null } };
          }
          // An address nobody confirmed can't be connected to single sign-on later, so one like that would keep its real owner out.
          if (ctx?.path?.startsWith("/callback/") && !person.emailVerified) await refuseSignUp(person.email);
        },
      },
    },
    account: {
      create: {
        // Nothing uses the provider's tokens once someone is in.
        before: async (made: Record<string, unknown>, ctx: GenericEndpointContext | null) => (callbackOrg(ctx) ? { data: { ...made, ...NO_TOKENS } } : undefined),
        after: async (made: { userId: string; providerId: string }, ctx: GenericEndpointContext | null) => {
          const orgId = callbackOrg(ctx);
          if (!orgId || !sso?.onConnected || !ctx) return;
          const [person] = await db.select({ id: user.id, email: user.email, name: user.name }).from(user).where(eq(user.id, made.userId)).limit(1);
          const [there] = await db.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, made.userId))).limit(1);
          if (person) await sso.onConnected({ orgId, person, newAccount: fresh.has(ctx.context), joined: !there }).catch((error: unknown) => console.warn(`single sign-on: ${String(error)}`));
        },
      },
      update: {
        before: async (changed: Record<string, unknown>, ctx: GenericEndpointContext | null) => (callbackOrg(ctx) ? { data: { ...changed, ...NO_TOKENS, updatedAt: new Date() } } : undefined),
      },
    },
    session: {
      create: {
        before: async (made: { userId: string; expiresAt: Date } & Record<string, unknown>, ctx: GenericEndpointContext | null) => {
          const orgId = callbackOrg(ctx);
          if (orgId) {
            const [row] = await db.select({ hours: orgSso.sessionHours }).from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1);
            const [person] = await db.select({ id: user.id, email: user.email }).from(user).where(eq(user.id, made.userId)).limit(1);
            if (!row || !person) throw new APIError("FORBIDDEN", { code: "SSO_GONE", message: "That organisation doesn't use single sign-on any more." });
            await join(orgId, person);
            const endsAt = new Date(Date.now() + row.hours * HOUR);
            return { data: { ...made, ssoProviderId: ssoProviderId(orgId), endsAt, expiresAt: endsAt < made.expiresAt ? endsAt : made.expiresAt, activeOrganizationId: orgId } };
          }
          // Whoever runs this server, looking into someone's trouble.
          if (made.impersonatedBy) return;
          const [held] = await ssoHolds(db, made.userId);
          if (!held) return;
          // The link in an email is opened by itself: nothing there could show an answer.
          if (ctx?.path === "/verify-email") throw ctx.redirect(new URL("/sign-in?error=SSO_REQUIRED", appUrl).href);
          throw ssoRequired(held.name);
        },
      },
      update: {
        // Sign-ins are made longer as they're used. One through a provider still ends on time, and one that was here before it was asked for ends now.
        before: async (changed: { expiresAt?: Date } & Record<string, unknown>, ctx: GenericEndpointContext | null) => {
          const current = ctx?.context.session?.session as { userId: string; endsAt?: Date | string | null; impersonatedBy?: string | null } | undefined;
          if (!changed.expiresAt || !current) return;
          if (current.endsAt) {
            const endsAt = new Date(current.endsAt);
            return { data: { ...changed, expiresAt: endsAt < changed.expiresAt ? endsAt : changed.expiresAt } };
          }
          if (!current.impersonatedBy && (await ssoHolds(db, current.userId)).length > 0) return false;
        },
      },
    },
  };

  async function refuseSignUp(email: unknown): Promise<void> {
    const org = await ssoForDomain(db, domainOf(email));
    if (org) throw new APIError("FORBIDDEN", { code: "SSO_SIGN_UP", message: `${org.name} has single sign-on for its people. Choose “Single sign-on” to make your account.` });
  }

  return {
    validateUserInfo,
    databaseHooks,
    async before(ctx: { path: string; body?: unknown }): Promise<void> {
      if (ctx.path === "/sign-up/email") return refuseSignUp((ctx.body as { email?: unknown } | undefined)?.email);
      if (ctx.path === "/sign-in/sso") return onlyOurs(ctx.body);
      // The plugin can also be asked to add and change providers, and speaks SAML. Neither is offered: providers are the organisation's settings (api: sso/).
      if (ctx.path.startsWith("/sso/") && !isCallback(ctx.path)) throw new APIError("NOT_FOUND");
    },
    /**
     * A sign-in this short would be written again on every request, to make it longer. The library leaves one alone that isn't to be remembered, so that's
     * said for as long as it lasts.
     */
    async after(ctx: GenericEndpointContext): Promise<void> {
      const made = ctx.context.newSession?.session as { endsAt?: Date | string | null } | undefined;
      if (!isCallback(ctx.path) || !made?.endsAt) return;
      const { name, attributes } = ctx.context.authCookies.dontRememberToken;
      await ctx.setSignedCookie(name, "true", ctx.context.secret, { ...attributes, maxAge: Math.max(1, Math.floor((new Date(made.endsAt).getTime() - Date.now()) / 1000)) });
    },
  };
}

const NO_TOKENS = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null } as const;

/** The page may say which provider, where to go afterwards and which address to fill in. The rest of what the plugin takes (scopes, extra parameters) is ours to say. */
function onlyOurs(body: unknown): void {
  const said = (body ?? {}) as Record<string, unknown>;
  const page = (value: unknown) => typeof value === "string" && value.length <= 2000 && /^\/(?![/\\])/.test(value);
  const known = Object.keys(said).every((key) => ["providerId", "callbackURL", "errorCallbackURL", "loginHint"].includes(key));
  const fine = known && ssoOrgId(said.providerId) !== null && page(said.callbackURL) && page(said.errorCallbackURL) && (said.loginHint === undefined || (typeof said.loginHint === "string" && said.loginHint.length <= 320));
  if (!fine) throw new APIError("BAD_REQUEST", { message: "That isn't how single sign-on starts." });
}

/** For the plugin to call an identity provider in the server's own network, its address has to be one the server trusts. Only where it's called from. */
export function privateSsoOrigins(url: string | undefined, hosts: readonly string[]): string[] {
  if (!url || !hosts.length || !URL.canParse(url)) return [];
  const { pathname } = new URL(url);
  if (pathname !== "/api/auth/sign-in/sso" && !pathname.startsWith("/api/auth/sso/callback/")) return [];
  return hosts.flatMap((host) => {
    const port = /:(\d+)$/.exec(host)?.[1];
    if (!port) return ["https", "http"].flatMap((scheme) => [`${scheme}://${host}`, `${scheme}://${host}:*`]);
    const bare = host.slice(0, -port.length - 1);
    return [`https://${port === "443" ? bare : host}`, `http://${port === "80" ? bare : host}`];
  });
}
