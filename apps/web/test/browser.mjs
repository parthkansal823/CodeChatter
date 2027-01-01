// Shared helpers for the browser end-to-end tests (Playwright-core driving Edge).
// The dev stack must be running (app at http://localhost:8080) and seeded
// (pnpm seed): the tests use test1/test2 in the "Automated tests" room.
import { createRequire } from "node:module";

// playwright-core comes from the editor spike until the web app gets its own copy.
const { chromium } = createRequire(new URL("../../../spikes/s1-editor/package.json", import.meta.url))("playwright-core");

export const BASE = process.env.APP_URL ?? "http://localhost:8080";
export const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
export const PASSWORD = "codechatter123";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const results = [];
export function check(name, ok, detail = "") {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, ok ? 160 : 600)}` : ""}`);
}

/** Anything the app's security policy refused, on any page of any suite (see launch). */
const refused = [];
/** For the suite that attacks the policy on purpose: what it set off so far doesn't count. */
export const forgetRefused = () => {
  refused.length = 0;
};

/** Prints the summary and exits non-zero when a check failed. */
export function finish() {
  check("nothing was refused by the security policy", refused.length === 0, [...new Set(refused)].join(" | "));
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
}

/** `args`: extra browser switches (the call test's fake camera and microphone). */
/** Opens one of the room's apps, or a panel beside the code, from the activity bar's Apps list (components/room/apps-launcher.tsx). */
export async function openApp(page, name) {
  // Exactly "Apps": "Your apps", the ones in the bar, would match too.
  const list = page.getByRole("group", { name: "Apps", exact: true });
  if (!(await list.isVisible().catch(() => false))) await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Apps", exact: true }).click();
  await list.getByRole("button", { name, exact: true }).click();
}

/** Chooses something from the title bar's More menu (Present, Fork…, the theme). */
export async function fromMore(page, name) {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/** The Databases console's query editor (Monaco): `write` replaces what's in it, `run` does that and Ctrl+Enter. */
export function queryEditor(page) {
  const box = page.getByRole("textbox", { name: "Query", exact: true });
  // Monaco's own text box is there without a size, which isn't "visible" here.
  const ready = () => box.waitFor({ state: "attached" });
  const read = () =>
    page.locator(".monaco-editor", { has: box }).evaluate((editor) =>
      [...editor.querySelectorAll(".view-line")]
        .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
        .map((line) => line.textContent.replaceAll("\u00a0", " "))
        .join("\n"),
    );
  const write = async (text) => {
    const tab = page.getByRole("tab", { name: "Query", exact: true });
    if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
    await ready();
    await box.focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(text);
  };
  return {
    box,
    ready,
    read,
    write,
    run: async (text) => {
      await write(text);
      await page.keyboard.press("Control+Enter");
    },
  };
}

/** Once what's fading or sliding in has finished: halfway through, text is paler than it ends up. What never ends (a spinner) isn't waited for. */
export const still = (page) => page.evaluate(() => {
  const ending = document.getAnimations().filter((one) => one.effect?.getTiming().iterations !== Infinity);
  return Promise.race([Promise.allSettled(ending.map((one) => one.finished)), new Promise((done) => setTimeout(done, 3_000))]).then(() => undefined);
});

export async function launch({ args = [] } = {}) {
  const browser = await chromium.launch({ channel: "msedge", headless: process.env.HEADED !== "1", args });
  // A page that crashes says only "Target crashed" to Playwright. The browser knows how it ended.
  const session = await browser.newBrowserCDPSession();
  session.on("Target.targetCrashed", ({ status, errorCode }) => console.log(`The browser's page crashed at ${new Date().toLocaleTimeString("en-GB")}: ${status}, code ${errorCode} (0x${(errorCode >>> 0).toString(16)})`));
  await session.send("Target.setDiscoverTargets", { discover: true });
  // Every suite also proves the policy doesn't break what it tests.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    context.on("page", (page) => {
      page.on("console", (message) => {
        if (message.type() !== "error" || !/Content Security Policy/.test(message.text())) return;
        // A frame's own stricter policy (API Studio's response preview) isn't the app's.
        if (message.location().url === "about:srcdoc") return;
        refused.push(message.text().slice(0, 240));
      });
    });
    return context;
  };
  const errors = [];
  return {
    browser,
    errors,
    /** A new browser profile signed in as `email`, on the test room. */
    async signIn(email, { width = 1440, height = 900 } = {}) {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(`${email}: ${error.message.split("\n")[0]}`));
      await page.goto(`${BASE}/sign-in?returnTo=${encodeURIComponent(`/rooms/${ROOM}`)}`);
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      const sent = [];
      page.on("request", (request) => request.url().includes("/api/auth/sign-in") && sent.push("sent"));
      page.on("requestfailed", (request) => request.url().includes("/api/auth/sign-in") && sent.push(`failed: ${request.failure()?.errorText}`));
      page.on("response", (response) => response.url().includes("/api/auth/sign-in") && sent.push(response.status()));
      const inRoom = page.waitForURL(new RegExp(`/rooms/${ROOM}`), { timeout: 120_000 }).then(
        () => true,
        // "Timed out" alone doesn't say whether the form was sent, was refused, or was never ready.
        async (error) => {
          const shown = await page.evaluate(() => [...document.querySelectorAll("[role=alert], button[type=submit]")].map((one) => `${one.textContent}${one.disabled ? " (off)" : ""}`)).catch((why) => [why.message]);
          throw new Error(`Signing in as ${email} got stuck at ${page.url()}. The request: ${sent.join(", ") || "never sent"}. The page says: ${shown.join(" | ")}`, { cause: error });
        },
      );
      const refused = page.getByText("Too many attempts. Wait a minute, then try again.");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      // The API takes ten sign-ins a minute from one address, which suites side by side can use up: wait it out, as it says.
      while (!(await Promise.race([inRoom, refused.waitFor({ timeout: 120_000 }).then(() => false)]))) {
        await page.waitForTimeout(15_000);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await refused.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
      }
      await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
      return { context, page };
    },
  };
}
