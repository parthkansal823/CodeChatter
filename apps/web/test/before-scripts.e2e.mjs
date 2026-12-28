/**
 * The pages people sign in with, before their script has loaded, as on a slow connection. What someone types is still there once it has, and sending the form
 * too early does nothing: the browser would send it itself, and a password in the address goes into the history and the servers' logs.
 *    node test/before-scripts.e2e.mjs      (from apps/web, with the dev stack running)
 */
import { BASE, check, finish, launch } from "./browser.mjs";

const TYPED = "typed-too-early";
const EMAIL = `${TYPED}@example.com`;
const { browser, errors } = await launch();
const field = (page, label) => page.getByLabel(label, { exact: true });

try {
  for (const [path, fields] of [
    ["/sign-in?returnTo=%2Frooms%2FTEAM22", { Email: EMAIL, Password: TYPED }],
    ["/sign-up", { Name: TYPED, Email: EMAIL, Password: TYPED }],
    ["/forgot-password", { Email: EMAIL }],
  ]) {
    const name = path.split("?")[0].slice(1);
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message.split("\n")[0]}`));
    const asked = [];
    page.on("request", (request) => asked.push(request.url()));
    let arrive;
    const late = new Promise((resolve) => (arrive = resolve));
    await page.route(/\/_next\/static\/.*\.js/, async (route) => (await late, await route.continue()));
    await page.goto(`${BASE}${path}`, { waitUntil: "commit" });
    for (const [label, value] of Object.entries(fields)) await field(page, label).fill(value);
    const last = field(page, Object.keys(fields).at(-1));
    await last.press("Enter");
    const button = page.locator("form button[type=submit]");
    const waits = await button.isDisabled();
    await page.waitForTimeout(700);
    check(`${name}: sending it too early does nothing`, waits && page.url() === `${BASE}${path}` && !asked.some((address) => address.includes(TYPED)), `${waits} ${page.url()}`);

    arrive();
    await page.waitForFunction(() => !document.querySelector("form button[type=submit]").disabled, null, { timeout: 60_000 });
    const kept = await Promise.all(Object.keys(fields).map((label) => field(page, label).inputValue()));
    check(`${name}: what was typed is still there when the page is ready`, kept.join() === Object.values(fields).join(), kept);

    // And it's what is sent.
    let sent = null;
    await page.route("**/api/auth/**", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      sent = route.request().postDataJSON();
      return route.fulfill({ status: 401, json: { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" } });
    });
    await last.press("Enter");
    await page.waitForTimeout(1500);
    check(`${name}: and it's what is sent`, sent?.email === EMAIL && (!("Password" in fields) || sent.password === TYPED), Object.keys(sent ?? {}));

    // Left empty, it still says what's missing.
    await page.reload();
    await button.click();
    check(`${name}: an empty one says what's missing`, await page.getByText("Enter a valid email address.").waitFor({ timeout: 10_000 }).then(() => true, () => false));
    await context.close();
  }

  // With scripts off, a form without a button that waits is what the other pages have: theirs go by POST (the linter sees to it).
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${BASE}/sign-in`);
  check("every form there goes by POST", await page.locator("form").evaluateAll((forms) => forms.length > 0 && forms.every((form) => form.method === "post")));
  await context.close();
} catch (error) {
  check("ran to the end", false, error.message);
}
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
finish();
