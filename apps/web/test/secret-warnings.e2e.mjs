/** What happens as a secret is about to get out, with two people in a disposable room: a key pasted in code (moved to .env, and the program still runs with it), one
 *  typed, one the room's .env has, a mark the AI left, a key in a chat message and in a comment, and a room with keys in it made public.
 *    node test/secret-warnings.e2e.mjs        (from apps/web, with the dev stack running) */
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

// axe-core comes with eslint-plugin-jsx-a11y, as in a11y.e2e.mjs.
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
// In pieces, so this file has nothing a scanner would stop.
const GITHUB = ["ghp_", "R8kd2LmQ9xZp4TnW7vYb3HcJ6fGd1EaU5oRi"].join("");
const STRIPE = ["sk_live_", "51HqZ8kLmQ9xZp4TnW7vYb3HcJ"].join("");
const browser = await launch();
let room = null;
let a;
const call = (page, method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
const within = (promise) => promise.then(() => true, () => false);
const accessible = async (page, selector) => {
  await page.evaluate(AXE);
  const found = await page.evaluate(
    async (scope) => (await window.axe.run(document.querySelector(scope), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((one) => `${one.id}: ${one.nodes[0].html.slice(0, 200)}`),
    selector,
  );
  return found.join("\n");
};
try {
  const [one, two] = await Promise.all([browser.signIn("test1@codechatter.local"), browser.signIn("test2@codechatter.local")]);
  a = one.page;
  const b = two.page;
  for (const { context, page } of [one, two]) {
    page.setDefaultTimeout(20_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  const made = await (await call(a, "POST", "/api/rooms", { name: "Secret warnings", description: "", templateId: "python", visibility: "private", joinPolicy: "open" })).json();
  room = made.id;
  const code = (page) => page.locator(".monaco-editor .view-lines:visible").first();
  const text = async (page) => (await code(page).innerText()).replaceAll("\u00a0", " ");
  const open = async (page, name) => {
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) }).click({ timeout: 60_000 });
    await page.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }).waitFor();
    await page.locator(".monaco-editor .view-line").first().waitFor();
  };
  const paste = async (page, value) => {
    await code(page).click();
    await page.evaluate((words) => navigator.clipboard.writeText(words), value);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+v");
  };
  const panel = a.getByRole("region", { name: "Output and terminals" });
  const problems = panel.getByRole("list", { name: "Problems" });

  await call(b, "POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  await a.goto(`${BASE}/rooms/${room}`);
  await open(a, "main.py");

  // A key pasted into code.
  await paste(a, `token = "${GITHUB}"\nprint("it has", len(token))\n`);
  const pasted = a.locator("[data-sonner-toast]").filter({ hasText: "What you pasted looks like a GitHub token" });
  check("pasting a key says so at once", await within(pasted.waitFor({ timeout: 5_000 })));
  check("and who could read it", (await pasted.innerText()).includes("Everyone in the room can read this file"), await pasted.innerText());
  await sleep(500);
  await a.screenshot({ path: join(tmpdir(), "secret-pasted.png") });
  await pasted.getByRole("button", { name: "Move to .env" }).click();
  const moved = a.locator("[data-sonner-toast]").filter({ hasText: "Moved to .env as GITHUB_TOKEN" });
  check("it moves to .env", await within(moved.waitFor({ timeout: 5_000 })));
  const after = await text(a);
  check("and the code reads it from there", after.includes('token = os.environ["GITHUB_TOKEN"]') && after.includes("import os") && !after.includes("ghp_"), after);
  await a.locator("header").getByRole("button", { name: /^Run/ }).first().click();
  const output = panel.locator(".xterm-rows, .xterm-accessibility").first();
  check("Run gives it to the program", await within(a.waitForFunction(() => document.querySelector("[aria-label='Output and terminals']")?.innerText.includes(`it has 40`), null, { timeout: 60_000 })), await output.innerText().catch(() => ""));

  // Somebody else's screen has both files.
  await b.goto(`${BASE}/rooms/${room}`);
  const inside = await within(b.getByRole("treeitem", { name: /^\.env/ }).waitFor({ timeout: 60_000 }));
  check("the other person has the .env", inside, await b.locator("body").innerText().catch(() => ""));
  await open(b, ".gitignore");
  check("and a .gitignore that keeps it out of git", (await text(b)).trim() === ".env", await text(b));
  await open(b, "main.py");
  // The value itself, in a file of theirs: it isn't a key's shape that gives it away, but the room's own .env.
  const theirs = b.locator(".monaco-editor .view-lines:visible").first();
  await theirs.click();
  await b.keyboard.press("Control+End");
  await b.keyboard.type(`again = "${GITHUB}`);
  await b.getByRole("button", { name: /^Problems: 0 errors, [1-9]/ }).click();
  const theirProblem = b.getByRole("list", { name: "Problems" }).getByRole("button", { name: /This is GITHUB_TOKEN, which the room keeps in \.env/ });
  check("a value the room's .env has is known for what it is", await within(theirProblem.waitFor({ timeout: 10_000 })), await b.getByRole("list", { name: "Problems" }).innerText().catch(() => ""));
  await theirProblem.click();
  await b.keyboard.press("Control+.");
  const fix = b.getByText("Move it to .env as GITHUB_TOKEN", { exact: true });
  check("the quick fix is there", await within(fix.waitFor({ timeout: 10_000 })));
  await b.screenshot({ path: join(tmpdir(), "secret-quick-fix.png") });
  await fix.click();
  await b.locator("[data-sonner-toast]").filter({ hasText: "Moved to .env as GITHUB_TOKEN" }).waitFor();
  check("it's read from the setting that's there already", (await text(b)).split('os.environ["GITHUB_TOKEN"]').length === 3, await text(b));
  await open(b, ".env");
  check("which isn't written twice", (await text(b)).split("GITHUB_TOKEN=").length === 2 && !(await text(b)).includes("GITHUB_TOKEN_2"), await text(b));
  check("a .env isn't warned about", !(await b.getByRole("list", { name: "Problems" }).innerText().catch(() => "")).includes(".env\n"));

  // A test value, and what the AI left.
  await open(a, "main.py");
  await paste(a, `fixture = "${STRIPE}"\nkey = "HIDDEN_SECRET_3F9A21BC"\n`);
  await a.getByRole("button", { name: "Problems: 0 errors, 2 warnings" }).click();
  check("a mark the AI left is explained", await within(problems.getByRole("button", { name: /The AI was shown this in place of a secret/ }).waitFor()), await problems.innerText().catch(() => ""));
  await problems.getByRole("button", { name: /This looks like a Stripe live key/ }).click();
  await a.keyboard.press("Control+.");
  await a.getByText("Not a secret: stop warning", { exact: true }).click();
  check("a line can say it isn't a secret", (await within(a.getByRole("button", { name: "Problems: 0 errors, 1 warning" }).waitFor())) && (await text(a)).includes("# gitleaks:allow"), await text(a));

  check("and the question about pasting it goes", await within(a.locator("[data-sonner-toast]").filter({ hasText: "What you pasted" }).waitFor({ state: "detached", timeout: 5_000 })));

  // Chat.
  const chat = (page) => page.getByRole("region", { name: "Chat panel" });
  for (const page of [a, b]) await page.locator("header").getByRole("group", { name: "Side panel", exact: true }).getByRole("button", { name: /^Chat(?:,|$)/ }).click();
  const box = chat(a).getByRole("textbox", { name: "Message", exact: true });
  await box.fill("morning");
  await box.press("Enter");
  await chat(b).getByText("morning", { exact: true }).waitFor();
  await box.fill(`use ${STRIPE} for now`);
  await box.press("Enter");
  const ask = chat(a).getByRole("alert", { name: "A secret in your message" });
  check("a key in a message is asked about first", (await within(ask.waitFor({ timeout: 5_000 }))) && (await ask.innerText()).includes("Stripe live key"), await chat(a).innerText());
  await sleep(1_000);
  check("nobody has it meanwhile", !(await chat(b).innerText()).includes("for now"));
  const bad = await accessible(a, "[aria-label='Chat panel']");
  check("the question is accessible", !bad, bad);
  await a.screenshot({ path: join(tmpdir(), "secret-chat.png") });
  await ask.getByRole("button", { name: "Hide it and send" }).click();
  check("it goes without the key", await within(chat(b).getByText("use [hidden: Stripe live key] for now").waitFor({ timeout: 10_000 })), await chat(b).innerText());
  check("the box is empty again", (await box.inputValue()) === "" && !(await ask.isVisible()));
  await box.fill(`the test one: ${STRIPE}`);
  await box.press("Enter");
  await ask.getByRole("button", { name: "Send it as it is" }).click();
  check("or as it is, when that's what they want", await within(chat(b).getByText(`the test one: ${STRIPE}`).waitFor({ timeout: 10_000 })));

  // GitHub: .env isn't among what's sent (GitHub itself is stood in for).
  let sent = null;
  await a.route("**/api/rooms/*/repo/publish", (route) => {
    sent = route.request().postDataJSON().files.map((file) => file.path).sort();
    return route.fulfill({ json: { repo: "someone/secret-warnings", url: "https://github.com/someone/secret-warnings", branch: "main", commit: "0".repeat(40) } });
  });
  await a.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Source control" }).click();
  await a.getByRole("region", { name: "Source control" }).getByRole("button", { name: "Publish to GitHub" }).click();
  const published = a.locator("[data-sonner-toast]").filter({ hasText: "Published to" });
  check("publishing says what it left out", (await within(published.waitFor())) && (await published.innerText()).includes("Left out: .env (it holds secrets)."), await published.innerText().catch(() => ""));
  check("and leaves it out", sent?.includes("main.py") && sent.includes(".gitignore") && !sent.includes(".env"), JSON.stringify(sent));

  // Public.
  const lock = a.getByRole("button", { name: /^(Private|Public) room: change who can see it$/ });
  const goPublic = async () => {
    await lock.click();
    await a.getByRole("menuitem", { name: /^Public/ }).click();
  };
  const dialog = a.getByRole("alertdialog", { name: "This room has secrets in it" });
  await goPublic();
  await dialog.waitFor();
  const said = await dialog.innerText();
  check("making it public names what's in it, and no value", said.includes(".env") && said.includes("GITHUB_TOKEN") && !said.includes("ghp_"), said);
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [700, "light"]]) {
    await a.setViewportSize({ width, height: 900 });
    await a.emulateMedia({ colorScheme: scheme });
    await sleep(400);
    const found = await accessible(a, "[role=alertdialog]");
    check(`the window fits and is accessible at ${width}px, ${scheme}`, !found && (await dialog.evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth)), found);
    await a.screenshot({ path: join(tmpdir(), `secret-public-${width}-${scheme}.png`) });
  }
  await a.setViewportSize({ width: 1440, height: 900 });
  await a.emulateMedia({ colorScheme: "light" });
  await dialog.getByRole("button", { name: "Keep it private" }).click();
  const visibility = async () => (await (await call(a, "GET", `/api/rooms/${room}`)).json()).visibility;
  check("it can stay private", (await visibility()) === "private");
  await goPublic();
  await dialog.getByRole("button", { name: /\.env/ }).click();
  check("a file in the list opens", await within(a.getByRole("tab", { name: /^\.env/, selected: true }).waitFor()));
  await goPublic();
  await dialog.getByRole("button", { name: "Make it public anyway" }).click();
  await a.getByText("The room is public: anyone signed in can look and fork it.").waitFor();
  check("or go public, knowing it", (await visibility()) === "public");
  check("no page errors", browser.errors.length === 0, browser.errors.join("\n"));
} catch (error) {
  await a?.screenshot({ path: join(tmpdir(), "secret-warnings-failure.png") }).catch(() => {});
  check("the test ran to its end", false, String(error).slice(0, 900));
} finally {
  if (room) check("the room is removed", (await call(a, "DELETE", `/api/rooms/${room}`)).ok());
  await browser.browser.close();
}
finish();
