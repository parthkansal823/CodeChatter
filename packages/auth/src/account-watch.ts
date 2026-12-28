/**
 * What happened to people's accounts and to who is in an organisation, for the API to write in the log and tell people about
 * (apps/api/src/security). Told after it happened, and whoever listens can't stop it or make it fail.
 */
import { schema, type Db } from "@codechatter/db";
import { getSessionFromCtx, isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";

type HookContext = Parameters<typeof getSessionFromCtx>[0];

/** Where a request came from. */
export type From = { ip: string | null; userAgent: string | null };

export type AccountEvent = From &
  (
    | { did: "locked"; userId: string }
    /** `known`: with a browser that has signed in to this account before. */
    | { did: "signed-in"; userId: string; known: boolean }
    | { did: "two-factor-off"; userId: string }
    /** `byLink`: with the link from their mail, not with the password they had. */
    | { did: "password"; userId: string; byLink: boolean }
    | { did: "role"; orgId: string; userId: string; by: string; role: string }
    | { did: "invited" | "invite-cancelled"; orgId: string; by: string; email: string; role: string }
    | { did: "accepted"; orgId: string; userId: string; role: string }
  );

export function requestFrom(headers: Headers | undefined): From {
  // Caddy is the only way in and writes this itself; the last one is what it saw.
  const ip = headers?.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return { ip: ip ? ip.slice(0, 64) : null, userAgent: headers?.get("user-agent")?.slice(0, 300) ?? null };
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

export function accountWatch(db: Db, tell: ((event: AccountEvent) => void | Promise<void>) | undefined) {
  const say = async (event: AccountEvent) => {
    try { await tell?.(event); } catch { /* Whoever listens says what went wrong; what happened has happened. */ }
  };

  return {
    /** An account's password was tried too often. An address nobody has an account with is nothing to tell. */
    async locked(ctx: HookContext, email: string): Promise<void> {
      if (!tell) return;
      const [person] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email)).limit(1);
      if (person) await say({ did: "locked", userId: person.id, ...requestFrom(ctx.headers) });
    },

    signedIn: (ctx: HookContext, userId: string, known: boolean) => say({ did: "signed-in", userId, known, ...requestFrom(ctx.headers) }),
    passwordByLink: (ctx: HookContext, userId: string) => say({ did: "password", userId, byLink: true, ...requestFrom(ctx.headers) }),

    async after(ctx: HookContext, result: unknown): Promise<void> {
      if (!tell || !result || (isAPIError(result) && result.statusCode >= 400)) return;
      const from = requestFrom(ctx.headers);
      // Both of an account's own changes can give this browser a new session in place of the one it came with.
      const by = async () => (ctx.context as { newSession?: { user: { id: string } } | null }).newSession?.user.id ?? (await getSessionFromCtx(ctx).catch(() => null))?.user.id ?? null;
      const said = result as Record<string, unknown>;
      switch (ctx.path) {
        case "/two-factor/disable":
        case "/change-password": {
          // The session as it was before: turning off what was never on is nothing.
          if (ctx.path === "/two-factor/disable" && !(ctx.context as { session?: { user?: { twoFactorEnabled?: boolean } } | null }).session?.user?.twoFactorEnabled) return;
          const userId = await by();
          if (userId) await say(ctx.path === "/two-factor/disable" ? { did: "two-factor-off", userId, ...from } : { did: "password", userId, byLink: false, ...from });
          return;
        }
        case "/organization/update-member-role": {
          const member = (said.member ?? said) as Record<string, unknown>;
          const [orgId, userId, role, who] = [text(member.organizationId), text(member.userId), text(member.role), await by()];
          if (orgId && userId && role && who) await say({ did: "role", orgId, userId, role, by: who, ...from });
          return;
        }
        case "/organization/invite-member":
        case "/organization/cancel-invitation": {
          const invitation = (said.invitation ?? said) as Record<string, unknown>;
          const [orgId, email, who] = [text(invitation.organizationId), text(invitation.email), await by()];
          if (orgId && email && who) await say({ did: ctx.path === "/organization/invite-member" ? "invited" : "invite-cancelled", orgId, email, role: text(invitation.role) ?? "member", by: who, ...from });
          return;
        }
        case "/organization/accept-invitation": {
          const member = (said.member ?? {}) as Record<string, unknown>;
          const [orgId, userId] = [text(member.organizationId), text(member.userId)];
          if (orgId && userId) await say({ did: "accepted", orgId, userId, role: text(member.role) ?? "member", ...from });
        }
      }
    },
  };
}
export type AccountWatch = ReturnType<typeof accountWatch>;
