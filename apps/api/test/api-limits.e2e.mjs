// How many requests the API takes, with a real API whose limits are low: per signed-in person, per address, the server's own calls, and people
// who are let through when they've waited. And on the dev API, how often one person may have a room's packages checked.
//   node --env-file=../../.env test/api-limits.e2e.mjs        (from apps/api, with the dev stack running and the dev watcher's dist built)
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import { Redis } from "ioredis";

const PORT = 4026;
const API = `http://127.0.0.1:${PORT}`;
const ORIGIN = "http://localhost:8080";
const PERSON = 12;
const ADDRESS = 25;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(detail).slice(0, 240)}` : ""}`);
};

const redis = new Redis(process.env.VALKEY_URL);
/** Only what this test counts: its two people's and its made-up addresses' (203.0.113.0/24 and 2001:db8::/32 are for documentation). */
async function forget(people = []) {
  const keys = [...people.map((id) => `*api:person*${id}*`), "*api:address*203.0.113.*", "*api:address*2001:db8*", "*203.0.113.9*request-password-reset*", ...people.map((id) => `*dependencies:rate*${id}*`)];
  for (const pattern of keys) {
    const found = await redis.keys(pattern);
    if (found.length > 0) await redis.del(...found);
  }
}

const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, API_RATE_LIMIT: String(PERSON), API_ADDRESS_RATE_LIMIT: String(ADDRESS) },
  stdio: ["ignore", "ignore", "inherit"],
});

const get = (path, { cookie, from } = {}) => fetch(`${API}${path}`, { headers: { origin: ORIGIN, ...(cookie && { cookie }), ...(from && { "x-forwarded-for": from }) } });
const many = async (count, path, options) => {
  const statuses = [];
  let last;
  for (let i = 0; i < count; i += 1) {
    last = await get(path, options);
    statuses.push(last.status);
    if (i < count - 1) await last.arrayBuffer();
  }
  return { statuses, last };
};
async function signIn(email) {
  const response = await fetch(`${API}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return { cookie, id: (await response.json()).user.id };
}

let people = [];
try {
  for (let tries = 0; ; tries += 1) {
    if (child.exitCode !== null) throw new Error(`The API stopped (${child.exitCode}).`);
    if (await fetch(`${API}/api/healthz`).then(() => true, () => false)) break;
    if (tries > 80) throw new Error("The API didn't start.");
    await sleep(500);
  }
  const [one, two] = [await signIn("test1@codechatter.local"), await signIn("test2@codechatter.local")];
  people = [one.id, two.id];
  await forget(people);

  const mine = await many(PERSON + 1, "/api/rooms", { cookie: one.cookie });
  check("a person's requests are answered up to the limit", mine.statuses.slice(0, PERSON).every((status) => status === 200), mine.statuses);
  check("the next one is refused", mine.last.status === 429, mine.statuses);
  const wait = Number(mine.last.headers.get("retry-after"));
  // The window slides: the minute before counts too, less and less, so it can take most of the next one.
  check("it says when to come back", wait > 0 && wait <= 120, wait);
  const problem = await mine.last.json();
  check("and why, in words", /Too many requests/.test(JSON.stringify(problem)), JSON.stringify(problem));
  check("nobody else is held up", (await get("/api/rooms", { cookie: two.cookie })).status === 200);
  check("a new sign-in doesn't start the count again", (await get("/api/rooms", { cookie: (await signIn("test1@codechatter.local")).cookie })).status === 429);

  const flood = await many(ADDRESS + 1, "/api/rooms", { from: "203.0.113.7" });
  check("an address that isn't signed in is refused as such up to its limit", flood.statuses.slice(0, ADDRESS).every((status) => status === 401), flood.statuses);
  check("and then told to slow down", flood.last.status === 429 && Number(flood.last.headers.get("retry-after")) > 0, flood.statuses);
  check("another address isn't", (await get("/api/rooms", { from: "203.0.113.8" })).status === 401);
  await many(ADDRESS, "/api/rooms", { from: "2001:db8:5:6::1" });
  check("one IPv6 customer counts once, whatever address they take", (await get("/api/rooms", { from: "2001:db8:5:6:aaaa::9" })).status === 429);
  check("a made-up address in front of the real one doesn't help", (await get("/api/rooms", { from: "198.51.100.1, 203.0.113.7" })).status === 429);
  // Asking for a new password sends someone mail, so it has a limit of its own: 5 in ten minutes.
  const resets = [];
  for (let i = 0; i < 6; i += 1) {
    resets.push(
      await fetch(`${API}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ email: "nobody-at-all@codechatter.local", redirectTo: "/reset-password" }),
      }),
    );
  }
  const later = Number(resets[5].headers.get("x-retry-after"));
  check("a password reset can be asked for 5 times in ten minutes", resets.slice(0, 5).every((one) => one.status === 200) && resets[5].status === 429, resets.map((one) => one.status));
  check("and the wait is minutes, not seconds", later > 60 && later <= 600, later);
  // Its own limit, on the dev API: this one's for everything is lower. No packages, so nothing is asked of OSV.
  const packages = (cookie) =>
    fetch("http://127.0.0.1:4000/api/rooms/E2ETST/dependencies/check", { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie }, body: JSON.stringify({ packages: [] }) });
  const checks = [];
  for (let i = 0; i < 21; i += 1) checks.push(await packages(two.cookie));
  check("a room's packages can be checked 20 times a minute by one person", checks.slice(0, 20).every((one) => one.status === 200) && checks[20].status === 429, checks.map((one) => one.status));
  const why = JSON.stringify(await checks[20].json());
  check("and then it says how long to wait", /Try again in \d+ seconds/.test(why), why);
  check("while someone else's checks go on", (await packages(one.cookie)).status === 200);
  const own = await many(ADDRESS + 5, "/api/healthz");
  check("the server's own calls aren't counted", own.statuses.every((status) => status === 200), own.statuses);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? error);
} finally {
  await forget(people);
  child.kill();
  redis.disconnect();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exitCode = failed ? 1 : 0;
