/** "Why is this code here?" in the editor, with two people in a disposable room: from a line's menu and from the palette, who wrote what, what was said in chat, an AI's change
 *  they accepted (only the model stood in for), a comment on the line, the file as it was before, the question for the AI, and a room someone can only look at.
 *    node test/line-story.e2e.mjs        (from apps/web, with the dev stack running) */
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

// axe-core comes with eslint-plugin-jsx-a11y, as in a11y.e2e.mjs.
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const browser = await launch();
let room = null;
let a;
const call = (page, method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
try {
  const [one, two] = await Promise.all([browser.signIn("test1@codechatter.local"), browser.signIn("test2@codechatter.local")]);
  a = one.page;
  const b = two.page;
  for (const { context, page } of [one, two]) {
    page.setDefaultTimeout(20_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  const asked = [];
  const answers = ["```python\n# Takes one from the other.\ndef take(first, second):\n    return first - second\n```", "It subtracts because the totals were wrong."];
  await a.route("**/api/ai/status*", (route) =>
    route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 } } }),
  );
  await a.route("**/api/rooms/*/ai/chat", async (route) => {
    asked.push(route.request().postDataJSON());
    const events = [{ type: "delta", text: answers.shift() ?? "Nothing." }, { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } }];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  room = (await (await call(a, "POST", "/api/rooms", { name: "Line story", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).json()).id;

  // Someone only looking may ask too.
  await b.goto(`${BASE}/rooms/${room}`);
  const code = (page) => page.locator(".monaco-editor .view-lines:visible").first();
  const dialogOf = (page) => page.getByRole("dialog", { name: "Why is this code here?" });
  const steps = (page) => dialogOf(page).getByRole("list", { name: "What happened, oldest first" });
  const file = async (page, name) => {
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) }).click({ timeout: 60_000 });
    await page.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }).waitFor();
    await page.locator(".monaco-editor .view-line").first().waitFor();
  };
  const fromPalette = async (page) => {
    await page.keyboard.press("Control+Shift+p");
    await page.keyboard.type("Why is this code");
    await page.getByRole("option", { name: "Why is this code here?" }).click();
  };
  const fromMenu = async (page, text) => {
    await code(page).getByText(text).first().click({ button: "right" });
    // Monaco's menu takes no click in the moment after it opens.
    await sleep(500);
    await page.getByRole("menuitem", { name: "Why is this code here?" }).click();
    await steps(page).waitFor();
  };
  const close = (page) => dialogOf(page).getByRole("button", { name: "Close" }).click();
  await file(b, "main.py");
  await code(b).click();
  await b.keyboard.press("Control+Home");
  await fromPalette(b);
  await steps(b).waitFor();
  check("someone looking on sees that a template's line was there from the start", (await steps(b).innerText()).includes("Here from the start"), await steps(b).innerText());
  await close(b);

  await call(b, "POST", "/api/rooms/join", { code: room });
  const { members } = await (await call(a, "GET", `/api/rooms/${room}/members`)).json();
  const other = members.find((person) => person.role !== "owner");
  if (other.role !== "editor") await call(a, "PATCH", `/api/rooms/${room}/people/${other.id}`, { role: "editor" });
  await Promise.all([a, b].map((page) => page.goto(`${BASE}/rooms/${room}`)));
  await a.getByRole("button", { name: "New file" }).click({ timeout: 60_000 });
  await a.getByPlaceholder("name.ext").fill("calc.py");
  await a.getByPlaceholder("name.ext").press("Enter");
  await a.getByRole("tab", { name: /calc\.py/ }).waitFor();
  await code(a).click();
  await a.evaluate((text) => navigator.clipboard.writeText(text), "def take(first, second):\n    return first + second\n");
  await a.keyboard.press("Control+v");
  const say = async (page, text) => {
    await page.getByRole("button", { name: /^Chat/ }).first().click();
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    if (!(await box.isVisible().catch(() => false))) await page.getByRole("tab", { name: /^Chat/ }).click();
    await box.fill(text);
    await box.press("Enter");
    await page.getByText(text).first().waitFor();
  };
  await say(a, "calc.py gives customers the wrong total");
  await file(b, "calc.py");
  await code(b).getByText("second").last().waitFor();
  await code(b).click();
  await b.keyboard.press("Control+Home");
  await b.keyboard.press("ArrowDown");
  await b.keyboard.press("Home");
  for (let i = 0; i < 13; i++) await b.keyboard.press("ArrowRight");
  await b.keyboard.press("Delete");
  await b.keyboard.type("-");
  await code(a).getByText("-").first().waitFor();

  await fromMenu(b, "return");
  const story = await steps(b).innerText();
  check("a line's menu tells who wrote it and who changed it", /test1[\s\S]*test2/.test(story) && /Wrote\s+-/.test(story), story);
  check("with what was said in chat", story.includes("calc.py gives customers the wrong total") && story.includes("about this code"), story);
  check("and the line itself", (await dialogOf(b).getByLabel("The code").innerText()).includes("return first - second"));
  await close(b);

  // The AI's change, accepted.
  await a.getByRole("button", { name: "AI", exact: true }).click();
  const input = a.getByRole("textbox", { name: "Message to the AI" });
  if (!(await input.isVisible().catch(() => false))) await a.getByRole("tab", { name: "AI", exact: true }).click();
  await a.getByRole("combobox", { name: "AI mode" }).click();
  await a.getByRole("option", { name: /^Edit/ }).click();
  await input.fill("Say what it does");
  await input.press("Enter");
  await a.getByRole("button", { name: "Review change" }).click();
  await a.getByRole("button", { name: "Accept change" }).click();
  await code(a).getByText("# Takes one from the other.").waitFor();
  // A comment on that line.
  await code(a).getByText("# Takes one").click();
  await a.keyboard.press("Control+Alt+m");
  const draft = a.getByRole("group", { name: "New comment on line 1" });
  await draft.getByLabel("Comment").fill("Is this right for refunds?");
  await draft.getByLabel("Comment").press("Control+Enter");
  await a.getByRole("group", { name: "Comment thread on line 1" }).waitFor();

  await code(a).getByText("# Takes one").click();
  await a.keyboard.press("Control+a");
  await fromPalette(a);
  await steps(a).waitFor();
  const all = await steps(a).innerText();
  check("an AI's change says so", all.includes("With the AI"), all);
  check("what was said is told once", all.split("wrong total").length === 2, all);
  check("only on what the AI wrote", (await steps(a).getByText("With the AI").count()) === 1 && /With the AI[\s\S]*?Wrote[^\n]*line 1/.test(all), all);
  check("the comment is there", all.includes("Is this right for refunds?") && all.includes("commented here"), all);
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [900, "light"]]) {
    await a.setViewportSize({ width, height: 900 });
    await a.emulateMedia({ colorScheme: scheme });
    await sleep(400);
    check(`the window fits ${width}px`, await dialogOf(a).evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
    await a.screenshot({ path: join(tmpdir(), `line-story-${width}-${scheme}.png`) });
    await a.evaluate(AXE);
    const found = await a.evaluate(async () => (await window.axe.run(document.querySelector("[role=dialog]"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((one) => `${one.id}: ${one.nodes.map((node) => node.html.slice(0, 160)).join(" | ")}`));
    check(`it's accessible at ${width}px, ${scheme}`, found.length === 0, found.join("\n"));
  }
  await a.setViewportSize({ width: 1440, height: 900 });

  await dialogOf(a).getByRole("button", { name: "Ask the AI to explain" }).click();
  await a.getByText("It subtracts because the totals were wrong.").waitFor();
  const question = asked.at(-1).messages.at(-1).content;
  check("the AI is asked with what's known", /Why is this code here\?/.test(question) && question.includes("wrong total") && question.includes("refunds") && question.includes("accepting an AI's change"), question);

  await code(a).getByText("return").first().click();
  await fromMenu(a, "return");
  await steps(a).getByRole("button", { name: "See the file before this" }).last().click();
  const comparison = a.getByRole("region", { name: "Changes to calc.py" });
  await comparison.waitFor();
  check("the file as it was before opens beside it", (await comparison.innerText()).includes("calc.py at"), await comparison.innerText());
  await comparison.getByRole("button", { name: "Close the comparison" }).click();

  await code(a).click();
  await a.keyboard.press("Control+End");
  await fromPalette(a);
  await a.getByText("There's nothing on this line.").waitFor();
  check("an empty line says there's nothing to tell", !(await dialogOf(a).isVisible()));

  const phone = await browser.signIn("test1@codechatter.local", { width: 390, height: 844 });
  await phone.page.goto(`${BASE}/rooms/${room}`);
  await phone.page.getByRole("navigation", { name: "Panels" }).waitFor({ timeout: 60_000 });
  if (!(await phone.page.locator(".monaco-editor .view-line").first().isVisible().catch(() => false))) {
    const tree = phone.page.getByRole("treeitem", { name: /^calc\.py/ });
    if (!(await tree.isVisible().catch(() => false))) await phone.page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Files" }).click();
    await tree.click();
  }
  await phone.page.locator(".monaco-editor .view-line").first().click();
  await phone.page.keyboard.press("Control+Home");
  await fromPalette(phone.page);
  await steps(phone.page).waitFor();
  check("on a phone it fits too", await dialogOf(phone.page).evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
  await phone.page.screenshot({ path: join(tmpdir(), "line-story-phone.png") });
  await phone.context.close();
  check("no page errors", browser.errors.length === 0, browser.errors.join("\n"));
} catch (error) {
  await a?.screenshot({ path: join(tmpdir(), "line-story-failure.png") }).catch(() => {});
  check("the test ran to its end", false, String(error).slice(0, 600));
} finally {
  if (room) check("the room is removed", (await call(a, "DELETE", `/api/rooms/${room}`)).ok());
  await browser.browser.close();
}
finish();
