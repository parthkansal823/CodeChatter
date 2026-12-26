// When a page breaks, the connection drops or an update leaves an old tab behind: what people see, what gets them out of it, and what the server
// is told (page patterns, never a room's code). And that the app can be installed.
import { readFileSync } from "node:fs";

import { BASE, ROOM, check, finish, launch } from "./browser.mjs";

/** The API's own numbers, which it only gives out on its own port. */
const metrics = async () => {
  const token = /^METRICS_TOKEN=(.*)$/m.exec(readFileSync(new URL("../../../.env", import.meta.url), "utf8"))?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");
  return (await fetch("http://127.0.0.1:4000/metrics", { headers: token ? { authorization: `Bearer ${token}` } : {} })).text();
};
/** The value of the metric with these labels, in whatever order they're written. */
const valueOf = (text, name, labels) => Number(text.split("\n").find((line) => line.startsWith(`${name}{`) && labels.every((label) => line.includes(label)))?.split(" ").at(-1) ?? 0);

const browser = await launch();
try {
  const { page, context } = await browser.signIn("test1@codechatter.local");
  const before = await metrics();

  // A page that breaks: an answer that isn't what it should be.
  await page.goto(`${BASE}/settings`);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  await page.route("**/api/rooms", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { broken: true } }) : route.continue()));
  await page.goto(`${BASE}/dashboard`);
  const broke = page.getByRole("heading", { name: "This page stopped working", level: 1 });
  await broke.waitFor();
  check("a page that breaks says so, in words", await page.getByText("Trying again often fixes it").isVisible());
  check("the sidebar's still there", await page.getByRole("link", { name: "Settings" }).first().isVisible());
  await page.unroute("**/api/rooms");
  await page.getByRole("button", { name: "Try again" }).click();
  await broke.waitFor({ state: "detached" });
  await page.getByRole("link", { name: new RegExp(ROOM) }).or(page.getByText("Automated tests")).first().waitFor();
  check("Try again brings it back", true);

  // The connection drops.
  await context.setOffline(true);
  const offline = page.getByText("You’re offline");
  await offline.waitFor();
  check("being offline is said", await page.getByText("will load when your connection is back").isVisible());
  await context.setOffline(false);
  await offline.waitFor({ state: "detached", timeout: 20_000 });
  check("and taken back once it's over", true);

  // What the server's told. A room's error is thrown by hand; the dashboard's was the page above.
  await page.goto(`${BASE}/rooms/${ROOM}`);
  await page.waitForLoadState("domcontentloaded");
  await page.evaluate(() => { window.dispatchEvent(new ErrorEvent("error", { error: new Error("telemetry test") })); });
  await page.goto(`${BASE}/dashboard`); // leaving a page sends what it still had
  await page.waitForTimeout(6_000);
  const after = await metrics();
  for (const [name, metric, labels] of [
    ["the server's told when a page breaks", "codechatter_web_errors_total", ['page="/dashboard"']],
    ["and when a room does", "codechatter_web_errors_total", ['page="/rooms/[roomId]"']],
    ["and how fast pages were", "codechatter_web_vital_seconds_count", ['name="TTFB"', 'page="/dashboard"']],
  ]) {
    const [was, is] = [valueOf(before, metric, labels), valueOf(after, metric, labels)];
    check(name, is > was, `${was} -> ${is}`);
  }
  check("by the page's pattern, never the room's code", !after.includes(ROOM));

  // Installing it.
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
  check("it can be installed as an app", manifest.display === "standalone" && manifest.start_url === "/dashboard" && manifest.shortcuts.length === 3);
  const icon = await page.request.get(`${BASE}${manifest.icons[0].src}`);
  check("its icon is there", icon.ok() && icon.headers()["content-type"].startsWith("image/svg"));

  // Someone over the limit of requests in a minute (600; API_RATE_LIMIT). Really over it, so it's test2 on its own, and this waits until the minute's gone.
  const other = await browser.signIn("test2@codechatter.local");
  await other.page.goto(`${BASE}/settings`);
  const busy = other.page.getByRole("heading", { name: "Too much at once", level: 1 });
  let said = false;
  // The minute can turn over between using it up and opening the room: then it's a new minute to use up.
  for (let go = 0; go < 3 && !said; go++) {
    let status = 200;
    for (let round = 0; round < 30 && status !== 429; round++) status = (await Promise.all(Array.from({ length: 50 }, () => other.context.request.get(`${BASE}/api/me`)))).at(-1).status();
    await other.page.goto(`${BASE}/rooms/${ROOM}`);
    said = await busy.waitFor({ timeout: 8_000 }).then(() => true, () => false);
  }
  check("asking for too much isn't called a broken page", said);
  const back = other.page.getByRole("tree", { name: "Files" });
  check("and the room comes back without a click", await back.waitFor({ timeout: 90_000 }).then(() => true, () => false));
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  await browser.browser.close();
}
finish();
