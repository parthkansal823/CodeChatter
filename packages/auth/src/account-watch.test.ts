/** What's told after a request to the sign-in library: who, where from, and nothing when it was refused. The real library: apps/api/test/security-events.e2e.mjs. */
import type { Db } from "@codechatter/db";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";

import { accountWatch, requestFrom, type AccountEvent } from "./account-watch.js";

const headers = new Headers({ "x-forwarded-for": "10.0.0.1, 203.0.113.9", "user-agent": "Unit/1.0" });
const FROM = { ip: "203.0.113.9", userAgent: "Unit/1.0" };

function fixture(people: { id: string }[] = [], listener?: (event: AccountEvent) => void) {
  const told: AccountEvent[] = [];
  const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => people }) }) }) } as unknown as Db;
  const watch = accountWatch(db, listener ?? ((event) => { told.push(event); }));
  const ctx = (path: string, twoFactorEnabled = true) => ({ path, headers, context: { newSession: { user: { id: "ana" } }, session: { user: { id: "ana", twoFactorEnabled } } } }) as unknown as Parameters<typeof watch.after>[0];
  return { told, watch, ctx };
}

describe("the account watch", () => {
  it("reads the address the gateway saw, not one the browser sent along", () => {
    expect(requestFrom(headers)).toEqual(FROM);
    expect(requestFrom(undefined)).toEqual({ ip: null, userAgent: null });
  });

  it("tells about members, invitations and an account's own settings", async () => {
    const { told, watch, ctx } = fixture();
    await watch.after(ctx("/organization/update-member-role"), { organizationId: "o", userId: "ben", role: "admin" });
    await watch.after(ctx("/organization/invite-member"), { organizationId: "o", email: "cy@x.test", role: "member" });
    await watch.after(ctx("/organization/accept-invitation"), { invitation: {}, member: { organizationId: "o", userId: "cy", role: "member" } });
    await watch.after(ctx("/two-factor/disable"), { status: true });
    await watch.after(ctx("/change-password"), { token: null });
    expect(told).toEqual([
      { did: "role", orgId: "o", userId: "ben", role: "admin", by: "ana", ...FROM },
      { did: "invited", orgId: "o", email: "cy@x.test", role: "member", by: "ana", ...FROM },
      { did: "accepted", orgId: "o", userId: "cy", role: "member", ...FROM },
      { did: "two-factor-off", userId: "ana", ...FROM },
      { did: "password", userId: "ana", byLink: false, ...FROM },
    ]);
  });

  it("says nothing when it was refused, or of anything else", async () => {
    const { told, watch, ctx } = fixture();
    await watch.after(ctx("/two-factor/disable"), new APIError("BAD_REQUEST"));
    await watch.after(ctx("/two-factor/disable", false), { status: true });
    await watch.after(ctx("/organization/update-member-role"), null);
    await watch.after(ctx("/organization/update-member-role"), { role: "admin" });
    await watch.after(ctx("/get-session"), { user: {} });
    await watch.locked(ctx("/sign-in/email"), "nobody@x.test");
    expect(told).toEqual([]);
  });

  it("isn't stopped by a listener that fails", async () => {
    const { watch, ctx } = fixture([{ id: "ana" }], () => { throw new Error("down"); });
    await expect(watch.locked(ctx("/sign-in/email"), "ana@x.test")).resolves.toBeUndefined();
    await expect(watch.signedIn(ctx("/sign-in/email"), "ana", false)).resolves.toBeUndefined();
  });
});
