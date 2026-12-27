// Wrong passwords, limited for each account: guessing from many addresses is stopped, and the account's owner isn't kept out by it.
// On the running API and its real Valkey, with throwaway accounts. Straight to the API's port, so each request can name its own address
// (203.0.113.0/24 and 198.51.100.0/24 are for documentation).
//   node --env-file=../../.env test/wrong-passwords.e2e.mjs        (from apps/api, with the dev stack running)
import { randomBytes, randomUUID } from "node:crypto";

import { createAuth, hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { inArray } from "drizzle-orm";
import { Redis } from "ioredis";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const API = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";
if (process.env.NODE_ENV === "production" || ![ORIGIN, API].every((url) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname))) throw new Error("Only for a development stack on this machine.");

const results = [];
function check(name, ok, detail = "") {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(detail).slice(0, 240)}` : ""}`);
}

const database = createDb(process.env.DATABASE_URL, { max: 3 });
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
let resetUrl = "";
// Only to make a reset link without sending a mail: the running API is what's tested.
const mailless = createAuth({
  db: database.db, redis, appUrl: ORIGIN, secret: process.env.BETTER_AUTH_SECRET, production: false,
  mail: { sendVerificationEmail: async () => {}, sendPasswordResetEmail: async (_to, url) => { resetUrl = url; }, sendOrgInvitationEmail: async () => {} },
});

const stamp = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
const PASSWORD = `Right-${randomBytes(18).toString("base64url")}`;
const NEW_PASSWORD = `Newer-${randomBytes(18).toString("base64url")}`;
const WRONG = "wrong-wrong-wrong";
const accounts = Object.fromEntries(["guessed", "burst", "forgetful", "unverified", "attacker"].map((label) => [label, { id: randomUUID(), name: label, email: `wrong-pw-${label}-${stamp}@codechatter.local` }]));

let last = 0;
/** A new address for every request, so the limit for each address never comes into it. */
const address = () => { last += 1; return `${last < 250 ? "203.0.113" : "198.51.100"}.${(last % 250) + 1}`; };

function browser() {
  const cookies = new Map();
  const call = async (path, body) => {
    const response = await fetch(`${API}/api/auth/${path}`, {
      method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { origin: ORIGIN, "content-type": "application/json", "x-forwarded-for": address(), ...(cookies.size && { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") }) },
      body: JSON.stringify(body),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";", 1)[0];
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(cookie)) cookies.delete(pair.slice(0, at));
      else cookies.set(pair.slice(0, at), pair.slice(at + 1));
      if (pair.startsWith("cc.known_browser")) call.known = cookie;
    }
    return { status: response.status, body: await response.json().catch(() => null), retryAfter: Number(response.headers.get("retry-after")) };
  };
  call.cookies = cookies;
  call.signIn = (email, password) => call("sign-in/email", { email, password });
  return call;
}
const times = async (count, run) => { const out = []; for (let i = 0; i < count; i += 1) out.push((await run(i)).status); return out; };
const all = (statuses, status) => statuses.every((value) => value === status);

try {
  const hash = await hashPassword(PASSWORD);
  const now = new Date();
  await database.db.insert(schema.user).values(Object.entries(accounts).map(([label, a]) => ({ ...a, emailVerified: label !== "unverified", createdAt: now, updatedAt: now })));
  await database.db.insert(schema.account).values(Object.values(accounts).map((a) => ({ id: randomUUID(), accountId: a.id, providerId: "credential", userId: a.id, password: hash, createdAt: now, updatedAt: now })));

  // The owner signed in some time ago; then someone guesses from many addresses.
  const { guessed } = accounts;
  const owner = browser();
  check("the owner signs in", (await owner.signIn(guessed.email, PASSWORD)).status === 200);
  check("and their browser is remembered, out of scripts' reach", /HttpOnly/i.test(owner.known ?? "") && /SameSite=Lax/i.test(owner.known ?? ""), owner.known);
  check("without their address in it", !decodeURIComponent(owner.known ?? guessed.email).includes(guessed.email));
  const guesses = await times(10, (i) => browser().signIn(i % 2 ? guessed.email : guessed.email.toUpperCase(), `${WRONG}-${i}`));
  check("ten wrong passwords from ten addresses are only wrong", all(guesses, 401), guesses);
  const stopped = await browser().signIn(guessed.email, `${WRONG}-11`);
  check("the eleventh is stopped", stopped.status === 429 && stopped.body?.code === "TOO_MANY_WRONG_PASSWORDS", JSON.stringify(stopped));
  check("it says when to try again, and the way round", stopped.retryAfter > 0 && stopped.retryAfter <= 900 && /Try again in 1[0-5] minutes, or reset your password\./.test(stopped.body?.message ?? ""), JSON.stringify(stopped));
  check("the right password is stopped too, so a guess learns nothing", (await browser().signIn(guessed.email, PASSWORD)).status === 429);
  check("the owner gets in from their own browser meanwhile", (await owner.signIn(guessed.email, PASSWORD)).status === 200);

  // An address nobody has an account with looks the same.
  const nobody = `wrong-pw-nobody-${stamp}@codechatter.local`;
  const strangers = await times(11, () => browser().signIn(nobody, WRONG));
  check("an address without an account behaves the same", all(strangers.slice(0, 10), 401) && strangers[10] === 429, strangers);

  // Someone else's remembered browser doesn't count as the owner's.
  const attacker = browser();
  await attacker.signIn(accounts.attacker.email, PASSWORD);
  check("a browser remembered for another account is a stranger here", Boolean(attacker.known) && (await attacker.signIn(guessed.email, PASSWORD)).status === 429);

  // All at once.
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => browser().signIn(accounts.burst.email, `${WRONG}-${i}`)));
  const looked = burst.filter((answer) => answer.status === 401).length;
  check("forty at once: ten are looked at, the rest stopped", looked === 10 && burst.filter((answer) => answer.status === 429).length === 30, burst.map((answer) => answer.status));

  // Signing in starts the count again; the owner's own mistakes have a way out.
  const { forgetful } = accounts;
  const theirs = browser();
  await times(9, () => theirs.signIn(forgetful.email, WRONG));
  check("nine mistakes and then the right one gets in", (await theirs.signIn(forgetful.email, PASSWORD)).status === 200);
  const again = await times(10, () => theirs.signIn(forgetful.email, WRONG));
  check("and the count starts again", all(again, 401), again);
  check("a remembered browser has a limit as well", (await theirs.signIn(forgetful.email, PASSWORD)).status === 429);
  check("which doesn't touch anyone else's", (await browser().signIn(forgetful.email, PASSWORD)).status === 200);
  await times(11, () => browser().signIn(forgetful.email, WRONG));
  await mailless.api.requestPasswordReset({ body: { email: forgetful.email, redirectTo: "/reset-password" } });
  const token = new URL(resetUrl).pathname.split("/").pop();
  check("a new password from the link in their mail", (await theirs("reset-password", { newPassword: NEW_PASSWORD, token })).status === 200);
  check("lets them in at once, with guesses still going on", (await theirs.signIn(forgetful.email, NEW_PASSWORD)).status === 200 && (await browser().signIn(forgetful.email, NEW_PASSWORD)).status === 429);

  // The right password of an account that isn't verified yet is no guess.
  const waiting = await times(12, () => browser().signIn(accounts.unverified.email, PASSWORD));
  check("an unverified address isn't counted as wrong", all(waiting, 403), waiting);

  // With an open session, someone could guess the password to turn off two-factor sign-in.
  const session = await times(10, () => theirs("two-factor/disable", { password: WRONG }));
  check("ten wrong passwords in an open session are only wrong", all(session, 400), session);
  const more = await theirs("change-password", { currentPassword: NEW_PASSWORD, newPassword: `${NEW_PASSWORD}!` });
  check("the next is stopped, wherever it asks", more.status === 429 && /^Too many wrong passwords\. Try again in \d+ minutes\.$/.test(more.body?.message ?? ""), JSON.stringify(more));
  check("and signing in still works", (await theirs.signIn(forgetful.email, NEW_PASSWORD)).status === 200);
} catch (error) {
  check("the suite ran to its end", false, error?.message ?? error);
} finally {
  await database.db.delete(schema.organization).where(inArray(schema.organization.slug, Object.values(accounts).map((a) => `u-${a.id}`)));
  await database.db.delete(schema.user).where(inArray(schema.user.id, Object.values(accounts).map((a) => a.id)));
  await redis.quit();
  await database.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
