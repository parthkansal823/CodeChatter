/** The limit on wrong passwords, with the installed Better Auth and its two-factor plugin on a stand-in store (the real one: apps/api/test/wrong-passwords.e2e.mjs). */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthMiddleware } from "better-auth/api";
import { symmetricDecrypt } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins";
import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";

import { knownBrowsers, passwordGuardHooks, WRONG_PASSWORDS } from "./password-guard.js";

const ORIGIN = "http://localhost:8080";
const SECRET = "unit-only-password-guard-secret-with-sufficient-length";
const EMAIL = "unit@codechatter.local";
const PASSWORD = "unit-only-password-for-disposable-memory-users";

async function fixture() {
  const records: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [], twoFactor: [] };
  const counts = new Map<string, number>();
  const store = {
    status: "ready",
    eval: async (script: string, _keys: number, key: string) => {
      if (script.includes("INCR'")) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return [counts.get(key), 900];
      }
      if (counts.has(key)) counts.set(key, counts.get(key)! - 1);
      return 0;
    },
    del: async (key: string) => Number(counts.delete(key)),
  };
  /** What whoever looks after accounts was told. */
  const told: string[] = [];
  const guard = passwordGuardHooks(store as unknown as Redis, SECRET, {
    locked: async (_ctx, email) => { told.push(`locked ${email}`); },
    signedIn: async (_ctx, _userId, known) => { told.push(known ? "signed in" : "signed in, new browser"); },
    passwordByLink: async () => { told.push("new password by link"); },
  });
  let resetUrl = "";
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: SECRET,
    database: memoryAdapter(records),
    logger: { disabled: true },
    rateLimit: { enabled: false },
    emailAndPassword: { enabled: true, sendResetPassword: async ({ url }) => { resetUrl = url; } },
    advanced: { cookiePrefix: "cc", useSecureCookies: false },
    plugins: [twoFactor({ issuer: "CodeChatter" })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => { await guard.before(ctx); }),
      after: createAuthMiddleware(async (ctx) => { await guard.after(ctx, ctx.context.returned); }),
    },
  });
  function browser() {
    const cookies = new Map<string, string>();
    const call = async (path: string, body: unknown) => {
      const response = await auth.handler(new Request(`${ORIGIN}/api/auth/${path}`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
        body: JSON.stringify(body),
      }));
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = ""] = cookie.split(";", 1);
        const at = pair.indexOf("=");
        if (/max-age=0/i.test(cookie)) cookies.delete(pair.slice(0, at));
        else cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null, headers: response.headers };
    };
    return { cookies, call, signIn: (password = PASSWORD, email = EMAIL) => call("sign-in/email", { email, password }) };
  }
  const owner = browser();
  expect((await owner.call("sign-up/email", { name: "Unit", email: EMAIL, password: PASSWORD })).status).toBe(200);
  return { auth, records, store, browser, owner, told, resetToken: () => new URL(resetUrl).pathname.split("/").pop()! };
}

describe("a browser that has signed in before", () => {
  const known = knownBrowsers(SECRET);

  it("is known for its own accounts only, and only with this server's marks", () => {
    const cookie = known.remember(undefined, "a@x.test")!;
    expect(known.knows(cookie, "a@x.test")).toBe(cookie.split(".")[0]);
    expect(known.knows(cookie, "b@x.test")).toBeNull();
    expect(knownBrowsers("another secret").knows(cookie, "a@x.test")).toBeNull();
    // Someone else's mark under another browser's name.
    const other = known.remember(undefined, "b@x.test")!;
    expect(known.knows(`${other.split(".")[0]}.${cookie.split(".")[1]}`, "a@x.test")).toBeNull();
    for (const bad of ["", "x", ".", "é".repeat(22), `${cookie.split(".")[0]}.short`, null, undefined]) expect(known.knows(bad, "a@x.test")).toBeNull();
  });

  it("remembers the last five accounts under one name, and asks for no new cookie when nothing changed", () => {
    let cookie = known.remember(undefined, "0@x.test")!;
    const name = cookie.split(".")[0];
    expect(known.remember(cookie, "0@x.test")).toBeNull();
    for (let i = 1; i <= 5; i += 1) cookie = known.remember(cookie, `${i}@x.test`)!;
    expect(cookie.split(".")).toHaveLength(6);
    expect(known.knows(cookie, "0@x.test")).toBeNull();
    for (let i = 1; i <= 5; i += 1) expect(known.knows(cookie, `${i}@x.test`)).toBe(name);
  });
});

// Each guess is a real password hash, slow on purpose: two seconds of them here, more than vitest's five on CI's machines.
describe("wrong passwords with the installed Better Auth", { timeout: 60_000 }, () => {
  it("stops a stranger after ten, right password or not, and lets the owner's own browser in", async () => {
    const { browser, owner } = await fixture();
    for (let i = 0; i < WRONG_PASSWORDS; i += 1) expect((await browser().signIn(`wrong ${i} wrong`)).status).toBe(401);
    const blocked = await browser().signIn();
    expect(blocked.status).toBe(429);
    expect(blocked.body?.code).toBe("TOO_MANY_WRONG_PASSWORDS");
    expect(blocked.headers.get("retry-after")).toBe("900");
    expect((await owner.signIn()).status).toBe(200);
  });

  it("tells of a lock once, of a browser that's new, and of nothing else as a sign-in", async () => {
    const { browser, owner, told, resetToken } = await fixture();
    told.length = 0;
    for (let i = 0; i < WRONG_PASSWORDS + 3; i += 1) await browser().signIn("wrong wrong wrong");
    expect(told).toEqual([`locked ${EMAIL}`]);
    await browser().signIn(PASSWORD, "nobody@codechatter.local");
    await owner.signIn();
    expect(told.splice(0)).toEqual([`locked ${EMAIL}`, "signed in"]);

    expect((await owner.call("change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD}-2`, revokeOtherSessions: true })).status).toBe(200);
    expect(told).toEqual([]);
    await owner.call("request-password-reset", { email: EMAIL, redirectTo: "/reset" });
    const other = browser();
    expect((await other.call("reset-password", { token: resetToken(), newPassword: PASSWORD })).status).toBe(200);
    expect(told).toEqual(["new password by link"]);
  });

  it("lets someone who set a new password from their mail straight in", async () => {
    const { browser, owner, resetToken } = await fixture();
    for (let i = 0; i <= WRONG_PASSWORDS; i += 1) { await owner.signIn("wrong wrong wrong"); await browser().signIn("wrong wrong wrong"); }
    expect((await owner.signIn()).status).toBe(429);
    for (const person of [owner, browser()]) {
      expect((await person.call("request-password-reset", { email: EMAIL })).status).toBe(200);
      expect((await person.call("reset-password", { newPassword: `${PASSWORD} new`, token: resetToken() })).status).toBe(200);
      expect((await person.signIn(`${PASSWORD} new`)).status).toBe(200);
    }
    // A link that doesn't work makes no browser known.
    const stranger = browser();
    expect((await stranger.call("reset-password", { newPassword: `${PASSWORD} theirs`, token: "none" })).status).toBe(400);
    expect(stranger.cookies.has("cc.known_browser")).toBe(false);
  });

  it("knows a browser only once the second factor is through as well", async () => {
    const { auth, records, browser, owner } = await fixture();
    expect((await owner.call("two-factor/enable", { password: PASSWORD })).status).toBe(200);
    const secret = await symmetricDecrypt({ key: SECRET, data: records.twoFactor![0]!.secret as string });
    const code = async () => (await auth.api.generateTOTP({ body: { secret } })).code;
    expect((await owner.call("two-factor/verify-totp", { code: await code() })).status).toBe(200);
    const next = browser();
    expect((await next.signIn()).body?.twoFactorRedirect).toBe(true);
    expect(next.cookies.has("cc.known_browser")).toBe(false);
    expect((await next.call("two-factor/verify-totp", { code: await code() })).status).toBe(200);
    expect(next.cookies.has("cc.known_browser")).toBe(true);
  });

  it("limits guesses made with an open session, without touching the person's other ones", async () => {
    const { browser, owner } = await fixture();
    const other = browser();
    expect((await other.signIn()).status).toBe(200);
    for (let i = 0; i < WRONG_PASSWORDS; i += 1) expect((await owner.call("change-password", { currentPassword: "wrong wrong wrong", newPassword: `${PASSWORD} new` })).body?.code).toBe("INVALID_PASSWORD");
    expect((await owner.call("change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD} new` })).status).toBe(429);
    expect((await owner.call("two-factor/enable", { password: PASSWORD })).status).toBe(429);
    expect((await other.call("change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD} new` })).status).toBe(200);
  });

  it("checks no password while it can't count", async () => {
    const { store, browser, owner } = await fixture();
    store.status = "reconnecting";
    expect((await browser().signIn()).status).toBe(503);
    store.status = "ready";
    store.eval = async () => { throw new Error("READONLY with arguments in it"); };
    const answer = await owner.signIn();
    expect(answer.status).toBe(503);
    expect(JSON.stringify(answer.body)).not.toContain("READONLY");
  });
});
