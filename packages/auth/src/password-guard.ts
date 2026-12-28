/**
 * Wrong passwords, limited for each account: ten in a quarter of an hour, from however many addresses they come
 * (the limit for each address is Better Auth's own, in index.ts). A browser that has signed in to the account
 * before is counted on its own, so someone guessing can't keep the account's owner out.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { APIError, getSessionFromCtx, isAPIError } from "better-auth/api";
import type { Redis } from "ioredis";

import type { AccountWatch } from "./account-watch.js";

export const WRONG_PASSWORDS = 10;
export const WINDOW_SECONDS = 15 * 60;
const STORE_TIMEOUT_MS = 2_000;
/** How many accounts one browser is remembered for, and for how long. */
const REMEMBERED = 5;
const REMEMBER_SECONDS = 180 * 24 * 60 * 60;

type HookContext = Parameters<typeof getSessionFromCtx>[0];
type GuardStore = Pick<Redis, "eval" | "del" | "status">;

/** Counted before the password is looked at, so many at once can't all get in under the limit. */
const RESERVE = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`;
/** The try turned out not to be a wrong password. */
const UNDO = "if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECR', KEYS[1]) else return 0 end";

/** Signed-in requests that ask for the password again: guessed at with someone's open session, they'd turn off two-factor sign-in or change the password. */
const ASKS_AGAIN: Record<string, string> = {
  "/change-password": "currentPassword",
  "/verify-password": "password",
  "/two-factor/enable": "password",
  "/two-factor/disable": "password",
  "/two-factor/generate-backup-codes": "password",
  "/two-factor/get-totp-uri": "password",
};
const WRONG = new Set(["INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD"]);

const unavailable = () => new APIError("SERVICE_UNAVAILABLE", { code: "PASSWORD_CHECK_UNAVAILABLE", message: "Couldn't check the password right now. Try again shortly." });

async function bounded<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(unavailable()), STORE_TIMEOUT_MS); }),
    ]);
  } catch {
    // Never the store's own error: it may hold a command's arguments.
    throw unavailable();
  } finally { clearTimeout(timer); }
}

/**
 * The cookie that says which accounts this browser has signed in to: a random name for the browser, then a mark
 * for each account that only this server can make. It isn't a way in, and says nothing about who they are.
 */
export function knownBrowsers(secret: string) {
  const mark = (browser: string, email: string) => createHmac("sha256", secret).update(JSON.stringify(["known-browser", browser, email])).digest("base64url").slice(0, 22);
  const read = (cookie: string | null | undefined) => {
    const [browser = "", ...marks] = (cookie ?? "").split(".");
    return /^[\w-]{22}$/.test(browser) ? { browser, marks: marks.filter((value) => /^[\w-]{22}$/.test(value)).slice(0, REMEMBERED) } : null;
  };
  return {
    /** This browser's name, if it has signed in to the account before. */
    knows(cookie: string | null | undefined, email: string): string | null {
      const known = read(cookie);
      if (!known) return null;
      const wanted = Buffer.from(mark(known.browser, email));
      return known.marks.some((value) => timingSafeEqual(Buffer.from(value), wanted)) ? known.browser : null;
    },
    /** The cookie with this account in it, or null when it's there already. */
    remember(cookie: string | null | undefined, email: string): string | null {
      const known = read(cookie) ?? { browser: randomBytes(16).toString("base64url"), marks: [] };
      const added = mark(known.browser, email);
      if (known.marks[0] === added) return null;
      return [known.browser, added, ...known.marks.filter((value) => value !== added).slice(0, REMEMBERED - 1)].join(".");
    },
  };
}

export function passwordGuardHooks(redis: GuardStore, secret: string, watch?: Pick<AccountWatch, "locked" | "signedIn" | "passwordByLink">) {
  const known = knownBrowsers(secret);
  // As in totp-replay.ts: Better Auth keeps this nested context from the before hook to the after one.
  const counted = new WeakMap<object, string>();
  const resetting = new WeakMap<object, { id: string; email: string }>();
  const cookieOf = (ctx: HookContext) => ctx.context.createAuthCookie("known_browser", { maxAge: REMEMBER_SECONDS });
  const keyFor = (...parts: string[]) => `cc:wrong-passwords:v1:${createHmac("sha256", secret).update(JSON.stringify(parts)).digest("base64url")}`;
  const accountKey = (ctx: HookContext, email: string) => {
    const browser = known.knows(ctx.getCookie(cookieOf(ctx).name), email);
    return browser ? keyFor("account", email, browser) : keyFor("account", email);
  };

  async function reserve(ctx: HookContext, key: string, email: string, message: (minutes: string) => string): Promise<void> {
    if (redis.status !== "ready") throw unavailable();
    const [count, seconds] = (await bounded(() => redis.eval(RESERVE, 1, key, WINDOW_SECONDS))) as [number, number];
    if (count > WRONG_PASSWORDS) {
      // Told once for each quarter of an hour, however many more tries come.
      if (count === WRONG_PASSWORDS + 1) await watch?.locked(ctx, email).catch(() => {});
      const wait = Math.max(1, seconds);
      const minutes = Math.ceil(wait / 60);
      throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_WRONG_PASSWORDS", message: message(`${minutes} minute${minutes === 1 ? "" : "s"}`) }, { "Retry-After": String(wait) });
    }
    counted.set(ctx.context, key);
  }

  return {
    async before(ctx: HookContext): Promise<void> {
      const body = (ctx.body ?? {}) as Record<string, unknown>;
      if (ctx.path === "/sign-in/email") {
        if (typeof body.email !== "string" || typeof body.password !== "string") return;
        // The same for an address without an account, so the limit doesn't say which ones have one.
        await reserve(ctx, accountKey(ctx, body.email.toLowerCase()), body.email.toLowerCase(), (minutes) => `Too many wrong passwords for this account. Try again in ${minutes}, or reset your password.`);
        return;
      }
      if (ctx.path === "/reset-password") {
        const token = body.token || (ctx.query as { token?: unknown } | undefined)?.token;
        if (typeof token !== "string") return;
        const found = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
        const user = found && (await ctx.context.internalAdapter.findUserById(found.value));
        if (user) resetting.set(ctx.context, { id: user.id, email: user.email.toLowerCase() });
        return;
      }
      const field = ASKS_AGAIN[ctx.path ?? ""];
      if (!field || typeof body[field] !== "string") return;
      // Better Auth refuses it by itself when nobody's signed in.
      const session = await getSessionFromCtx(ctx);
      if (session) await reserve(ctx, keyFor("session", session.session.id), session.user.email.toLowerCase(), (minutes) => `Too many wrong passwords. Try again in ${minutes}.`);
    },

    async after(ctx: HookContext, result: unknown): Promise<void> {
      const failed = isAPIError(result) && result.statusCode >= 400;
      const key = counted.get(ctx.context);
      counted.delete(ctx.context);
      if (key && !(isAPIError(result) && WRONG.has(result.body?.code ?? ""))) {
        // Right: start again from none. Anything else (an unverified address, our mistake) isn't a guess.
        try { await bounded(() => (failed ? redis.eval(UNDO, 1, key) : redis.del(key))); } catch { /* It counts until the quarter of an hour is over. */ }
      }

      // Signed in, by whatever way, or a new password set from the link in their mail: this browser is theirs.
      const reset = resetting.get(ctx.context);
      resetting.delete(ctx.context);
      const signedIn = (ctx.context as { newSession?: { user: { id: string; email: string; twoFactorEnabled?: boolean } } | null }).newSession?.user;
      // These hooks run before the two-factor plugin's own, which takes this session back until the code is in too.
      const codeToCome = ctx.path === "/sign-in/email" && signedIn?.twoFactorEnabled;
      const email = failed || codeToCome ? undefined : (reset?.email ?? signedIn?.email.toLowerCase());
      if (!email) return;
      const cookie = cookieOf(ctx);
      const current = ctx.getCookie(cookie.name);
      if (reset) await watch?.passwordByLink(ctx, reset.id);
      // Changing the password can give a browser that's signed in already a new session: that's nobody signing in.
      else if (signedIn && !(ctx.path && ctx.path in ASKS_AGAIN)) await watch?.signedIn(ctx, signedIn.id, known.knows(current, email) !== null);
      const next = known.remember(current, email);
      if (next) ctx.setCookie(cookie.name, next, cookie.attributes);
      const browser = reset && known.knows(next ?? current, email);
      if (browser) await bounded(() => redis.del(keyFor("account", email, browser))).catch(() => {});
    },
  };
}
