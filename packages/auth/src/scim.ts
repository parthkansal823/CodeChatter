/**
 * SCIM: a company's directory (Okta, Entra ID, OneLogin…) adds people to its organisation here, and takes them out when they leave the company.
 * The sign-in library's plugin speaks the protocol and keeps what the directory said. What that means here is decided in this file:
 *  - The directory speaks only for addresses at exactly the domains its organisation has proved, as single sign-on does.
 *  - Adding someone makes them a member. Taking them out ends that, their places in its rooms, and everything they have open. The account stays theirs.
 *  - An organisation keeps its last owner, whatever the directory says.
 *  - An account someone protects with two-factor sign-in, or that looks after this server, isn't taken into an organisation without its person.
 *
 * It's a sign-in library of its own, with only this in it. The plugin needs real transactions, which the main one runs without, and nothing it opens can be
 * reached where people sign in. Who's calling is settled before it gets here (api: scim/scim.controller.ts).
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { scim } from "@better-auth/scim";
import { emailDomain, isOwnerRow, schema, type Db } from "@codechatter/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Redis } from "ioredis";

import { uuidv7 } from "./ids.js";
import { afterLeaving, joinOrganisation, type Left, type Tx } from "./membership.js";
import { schemaShapingOptions } from "./options.js";
import { ensurePersonalOrg } from "./personal-org.js";
import { tidyUserBody } from "./scim-body.js";
import { domainOf } from "./sso-ids.js";
import { valkeyStorage } from "./storage.js";

const { account, member, organization, orgScim, orgSsoDomains, scimConnectionBinding, scimGroup, scimGroupMember, scimIdentityTombstone, scimProjectionGrant, scimSubject, scimUser, user } = schema;
const SCOPES = ["scim.users.read", "scim.users.write", "scim.groups.read", "scim.groups.write"] as const;
/** How many changes of one organisation may wait for each other. A directory sends what's turned away again. */
const MAX_WAITING = 100;
const hold = (tx: Tx, orgId: string) => tx.select({ id: organization.id }).from(organization).where(eq(organization.id, orgId)).for("update");
const isOwner = (role: string): boolean => role.split(",").some((one) => one.trim() === "owner");

/** Something the directory did, once it's done. */
export type DirectoryChange = { orgId: string; userId: string } & ({ did: "added"; newAccount: boolean } | { did: "removed" } | { did: "role"; role: string });

export interface ScimOptions {
  db: Db;
  redis: Redis;
  appUrl: string;
  secret: string;
  onSessionEnded: (sessionId: string) => void | Promise<void>;
  onLeft: (left: Left) => Promise<void>;
  onChanged: (change: DirectoryChange) => Promise<void>;
}

/** What one request is about, from the moment it comes in. */
type Call = { orgId: string; made: Set<string>; refused: { who: string; why: string } | null };
type Work = { tx: Tx; changes: DirectoryChange[]; left: Left[] };

export function createScim(options: ScimOptions) {
  const { db } = options;
  const calls = new AsyncLocalStorage<Call>();
  const works = new AsyncLocalStorage<Work>();
  const call = (): Call => {
    const now = calls.getStore();
    if (!now) throw new Error("scim: outside a request");
    return now;
  };

  /** Refuses in the protocol's own words, so the directory shows `why` to whoever runs it. The organisation's owners see it too. */
  function refuse(who: string, why: string): never {
    call().refused = { who, why };
    throw new APIError("CONFLICT", { schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: "409", detail: why });
  }

  /**
   * The database as the plugin uses it. Its transactions are kept hold of, so what's decided here is part of them, and their effects wait until they're done.
   * Each takes the organisation first: two changes that both came to need it would otherwise wait for each other.
   */
  const transaction: Db["transaction"] = async (work, config) => {
    const changes: DirectoryChange[] = [];
    const left: Left[] = [];
    const done = await db.transaction(async (tx) => {
      await hold(tx, call().orgId);
      return works.run({ tx, changes, left }, () => work(tx));
    }, config);
    const quietly = (error: unknown) => console.warn(`scim: ${String(error)}`);
    for (const one of left) await options.onLeft(one).catch(quietly);
    for (const change of changes) await options.onChanged(change).catch(quietly);
    return done;
  };
  const database = Object.create(db, { transaction: { value: transaction } }) as Db;

  /** The transaction under way, where there is one. Asking for a second connection inside it could wait for ever, with every connection held by one that waits. */
  const current = (): Db | Tx => works.getStore()?.tx ?? db;

  // A directory sends many changes at once. Each would hold a connection while it waited for the organisation, and leave everyone else here without one.
  const queues = new Map<string, { last: Promise<unknown>; waiting: number }>();
  async function inTurn(orgId: string, work: () => Promise<Response>): Promise<Response> {
    const queue = queues.get(orgId) ?? { last: Promise.resolve(), waiting: 0 };
    if (queue.waiting >= MAX_WAITING) return Response.json({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: "429", detail: "Too many changes at once. Try again in a moment." }, { status: 429, headers: { "content-type": "application/scim+json", "retry-after": "5" } });
    queues.set(orgId, queue);
    queue.waiting += 1;
    const mine = queue.last.then(work);
    queue.last = mine.catch(() => {});
    try {
      return await mine;
    } finally {
      queue.waiting -= 1;
      if (!queue.waiting) queues.delete(orgId);
    }
  }

  const atOwnDomain = async (from: Db | Tx, orgId: string, email: string): Promise<boolean> => {
    const domain = domainOf(email);
    if (!domain) return false;
    const [found] = await from.select({ domain: orgSsoDomains.domain }).from(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), eq(orgSsoDomains.domain, domain), isNotNull(orgSsoDomains.verifiedAt))).limit(1);
    return Boolean(found);
  };
  const notOurs = (email: string) => refuse(email, `${email} isn't at a domain this organisation has proved. Add its domain in CodeChatter's Settings, Single sign-on.`);

  /** Whose account it is that the directory means. Not asked about someone it has told us of before. */
  async function resolveUser({ resource }: { resource: { primaryEmail: string } }) {
    const { orgId } = call();
    const email = resource.primaryEmail.toLowerCase();
    const from = current();
    if (!(await atOwnDomain(from, orgId, email))) return notOurs(email);
    const [person] = await from.select({ id: user.id, emailVerified: user.emailVerified }).from(user).where(eq(user.email, email)).limit(1);
    if (!person) return { action: "create" as const };
    if (!person.emailVerified) {
      // Someone made this account and never showed the address was theirs. The organisation has shown it's the organisation's. A password nobody could sign in with yet goes.
      const others = await from.select({ provider: account.providerId }).from(account).where(eq(account.userId, person.id));
      if (others.some((one) => one.provider !== "credential")) return refuse(email, `${email} has an account that hasn't confirmed its address yet. They need to confirm it first, with the link they were emailed.`);
      await from.delete(account).where(and(eq(account.userId, person.id), eq(account.providerId, "credential")));
      await from.update(user).set({ emailVerified: true }).where(eq(user.id, person.id));
    }
    // Their name and address stay as they have them.
    return { action: "link" as const, userId: person.id, profile: "preserve" as const };
  }

  /** The directory made this account, so it's the organisation's to bring back, whatever they've turned on since. */
  async function madeByDirectory(tx: Tx, orgId: string, userId: string): Promise<boolean> {
    const [found] = await tx
      .select({ id: scimSubject.id })
      .from(scimSubject)
      .innerJoin(scimUser, and(eq(scimUser.id, scimSubject.profileSourceId), eq(scimUser.provisioningDomainId, orgId)))
      .where(eq(scimSubject.userId, userId))
      .limit(1);
    return Boolean(found);
  }

  async function add({ tx, changes }: Work, orgId: string, userId: string): Promise<void> {
    const [person] = await tx.select({ id: user.id, email: user.email, role: user.role, twoFactor: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).limit(1);
    if (!person) return;
    const [already] = await tx.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, userId))).limit(1);
    if (!already) {
      // Asked here as well as of someone new: a person the directory had removed comes back without that.
      if (!(await atOwnDomain(tx, orgId, person.email))) return notOurs(person.email);
      const admin = (person.role ?? "").split(",").includes("admin");
      if (admin || (person.twoFactor && !(await madeByDirectory(tx, orgId, userId)))) {
        return refuse(person.email, `${person.email} has a protected account, so they have to agree to join. Invite them in CodeChatter's Settings, Members, and this works once they've accepted.`);
      }
      await joinOrganisation(tx, orgId, person);
      changes.push({ orgId, userId, did: "added", newAccount: call().made.has(person.email) });
    }
    await settled(tx, orgId, person.email);
    changes.push(...(await matchRoles(tx, orgId, userId)));
  }

  async function remove({ tx, changes, left }: Work, orgId: string, userId: string): Promise<void> {
    const [there] = await tx.select({ id: member.id, role: member.role, email: user.email }).from(member).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.organizationId, orgId), eq(member.userId, userId))).limit(1);
    if (!there) return;
    if (isOwner(there.role)) {
      const owners = await tx.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), isOwnerRow));
      if (owners.length <= 1) return refuse(there.email, `${there.email} is this organisation's only owner. Make someone else an owner in CodeChatter's Settings, Members first.`);
    }
    await tx.delete(member).where(eq(member.id, there.id));
    left.push(await afterLeaving(tx, orgId, userId));
    changes.push({ orgId, userId, did: "removed" });
    await settled(tx, orgId, there.email);
  }

  /** What was refused about them has worked now. */
  async function settled(tx: Tx, orgId: string, email: string): Promise<void> {
    await tx.update(orgScim).set({ refused: null }).where(and(eq(orgScim.orgId, orgId), sql`${orgScim.refused} ->> 'who' = ${email}`));
  }

  const { user: userFields, session, plugins, appName } = schemaShapingOptions();
  const auth = betterAuth({
    appName,
    basePath: "/api",
    baseURL: options.appUrl,
    secret: options.secret,
    // The same sign-ins as the main one's, so that ending them here ends them there.
    database: drizzleAdapter(database, { provider: "pg", schema, transaction: true }),
    secondaryStorage: valkeyStorage(options.redis),
    session: { ...session, storeSessionInDatabase: true },
    user: { additionalFields: userFields.additionalFields },
    advanced: { database: { generateId: () => uuidv7() } },
    // Counted by the organisation, before it gets here.
    rateLimit: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          before: async (made) => {
            call().made.add(made.email);
            return { data: { ...made, name: made.name.trim().slice(0, 100) || made.email.split("@")[0]!, emailVerified: true } };
          },
          after: async (made) => {
            await ensurePersonalOrg(db, made);
          },
        },
        update: {
          // Only an account the directory made has its name and address changed from there. The new address has to be the organisation's too, and is then confirmed by its word.
          before: async (changed) => {
            if (typeof changed.email !== "string") return;
            const tx = current();
            if (!(await atOwnDomain(tx, call().orgId, changed.email))) {
              const [same] = await tx.select({ id: user.id }).from(user).where(eq(user.email, changed.email)).limit(1);
              if (!same) return notOurs(changed.email);
            } else if (changed.emailVerified === false) return { data: { ...changed, emailVerified: true } };
          },
        },
      },
      session: { delete: { after: async (ended) => options.onSessionEnded(ended.id) } },
    },
    plugins: [
      ...plugins,
      scim({
        connections: [],
        authentication: {
          // The organisation is known by now. Nothing about who's calling is taken from the request here.
          verifyBearerToken: () => {
            const { orgId } = call();
            return { connection: { id: orgId, provisioningDomainId: orgId }, credentialId: orgId, scopes: SCOPES };
          },
        },
        identity: { resolveUser },
        projection: {
          reconcileUser: async ({ provisioningDomainId, userId, active }) => {
            const work = works.getStore();
            if (!work) throw new Error("scim: outside a transaction");
            try {
              await (active ? add : remove)(work, provisioningDomainId, userId);
            } catch (error) {
              // The plugin answers 500 and keeps the reason to itself.
              if (!(error instanceof APIError)) console.error("scim: a change couldn't be made", error);
              throw error;
            }
          },
        },
        compatibility: { microsoftEntra: { acceptLegacyGroupSchema: true } },
      }),
    ],
  });

  return {
    /**
     * Answers one request of an organisation's directory. `path` is what comes after /scim/v2, such as /Users/ID. `refused` is what a rule here turned down.
     */
    async handle(orgId: string, request: { method: string; path: string; query: string; body: unknown }): Promise<{ response: Response; refused: Call["refused"] }> {
      const about: Call = { orgId, made: new Set(), refused: null };
      let { method, body } = request;
      if (/^\/Users(\/|$)/.test(request.path) && body !== undefined) {
        body = tidyUserBody(method, body);
        // Only things that aren't kept were to change. It's told how the person is now, as after any change.
        if (body === null) method = "GET";
      }
      const url = new URL(`/api/scim/v2${request.path}${request.query}`, options.appUrl);
      const sent = method !== "GET" && method !== "DELETE" && body !== undefined && body !== null;
      const answer = () =>
        calls.run(about, () => auth.handler(new Request(url, { method, headers: { authorization: "Bearer known", ...(sent && { "content-type": "application/scim+json" }) }, ...(sent && { body: JSON.stringify(body) }) })));
      const response = await (method === "GET" ? answer() : inTurn(orgId, answer));
      return { response, refused: about.refused };
    },
    /** For the settings: brings the roles of everyone the directory looks after in line with the group that was chosen. */
    matchRoles: (orgId: string): Promise<DirectoryChange[]> => db.transaction(async (tx) => (await hold(tx, orgId), matchRoles(tx, orgId))),
    forget: (orgId: string): Promise<void> => db.transaction(async (tx) => (await hold(tx, orgId), forget(tx, orgId))),
  };
}

export type Scim = ReturnType<typeof createScim>;

/**
 * Where the organisation chose one of the directory's groups for its admins: whoever the directory looks after is an admin when they're in it, and a member
 * when they aren't. Owners are left as they are. Without one, everyone's role is whatever it's set to here.
 */
async function matchRoles(tx: Tx, orgId: string, userId?: string): Promise<DirectoryChange[]> {
  const [on] = await tx.select({ group: orgScim.adminGroupId }).from(orgScim).where(eq(orgScim.orgId, orgId)).limit(1);
  if (!on?.group) return [];
  const rows = await tx
    .select({
      id: member.id,
      userId: member.userId,
      role: member.role,
      admin: sql<boolean>`exists (select 1 from ${scimGroupMember} where ${scimGroupMember.scimUserId} = ${scimUser.id} and ${scimGroupMember.groupId} = ${on.group})`,
    })
    .from(member)
    .innerJoin(scimUser, and(eq(scimUser.userId, member.userId), eq(scimUser.provisioningDomainId, orgId), eq(scimUser.active, true)))
    .where(and(eq(member.organizationId, orgId), sql`not ${isOwnerRow}`, userId ? eq(member.userId, userId) : undefined));
  const changes: DirectoryChange[] = [];
  for (const role of ["admin", "member"] as const) {
    const now = rows.filter((row) => (row.admin ? "admin" : "member") === role && row.role !== role);
    if (now.length) await tx.update(member).set({ role }).where(inArray(member.id, now.map((row) => row.id)));
    changes.push(...now.map((row) => ({ orgId, userId: row.userId, did: "role" as const, role })));
  }
  return changes;
}

/** Everything the directory said, when it's no longer connected. People stay members, as they are. */
async function forget(tx: Tx, orgId: string): Promise<void> {
  const known = await tx.select({ userId: scimUser.userId }).from(scimUser).where(eq(scimUser.provisioningDomainId, orgId));
  await tx.delete(orgScim).where(eq(orgScim.orgId, orgId));
  await tx.delete(scimGroup).where(eq(scimGroup.provisioningDomainId, orgId));
  await tx.delete(scimProjectionGrant).where(eq(scimProjectionGrant.provisioningDomainId, orgId));
  await tx.delete(scimUser).where(eq(scimUser.provisioningDomainId, orgId));
  await tx.delete(scimIdentityTombstone).where(eq(scimIdentityTombstone.provisioningDomainId, orgId));
  await tx.delete(scimConnectionBinding).where(eq(scimConnectionBinding.provisioningDomainId, orgId));
  // One for each person any directory knows. Another organisation's may still.
  const ids = [...new Set(known.map((row) => row.userId))];
  for (let at = 0; at < ids.length; at += 1000) {
    await tx.delete(scimSubject).where(and(inArray(scimSubject.userId, ids.slice(at, at + 1000)), sql`not exists (select 1 from ${scimUser} where ${scimUser.userId} = ${scimSubject.userId})`));
  }
}
