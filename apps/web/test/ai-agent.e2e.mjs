/** The AI's agent working by itself, with two people in a disposable organisation's room. Only the model is stood in for: files, runs and tests are real. What it may do without asking;
 *  fixing a program that fails and running it again; stopping when it's going round in circles; and asking before what matters (secrets, a file someone has open, an older version).
 *    node test/ai-agent.e2e.mjs        (from apps/web, with the dev stack running) */
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, openApp, sleep } from "./browser.mjs";

// axe-core comes with eslint-plugin-jsx-a11y, as in a11y.e2e.mjs.
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const until = async (test, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await test()) return true;
  return false;
};
const browser = await launch();
let room = null;
let orgId = null;
let a;
const call = (page, method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });

// What the model says next, in turn, and everything it was asked. An answer can wait for something to happen first.
const asked = [];
let answers = [];
const DONE = "It's done.";
const change = (kind, path, content) => `<${kind} path="${path}">\n${content}\n</${kind}>`;
const lastMessage = () => asked.at(-1)?.messages.at(-1).content ?? "";

try {
  const [one, two] = await Promise.all([browser.signIn("test1@codechatter.local"), browser.signIn("test2@codechatter.local")]);
  a = one.page;
  const b = two.page;
  for (const { page } of [one, two]) page.setDefaultTimeout(20_000);
  await a.route("**/api/ai/status*", (route) =>
    route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 } } }),
  );
  await a.route("**/api/rooms/*/ai/chat", async (route) => {
    asked.push(route.request().postDataJSON());
    const next = answers.shift() ?? DONE;
    if (typeof next !== "string") await next.after;
    const events = [{ type: "delta", text: typeof next === "string" ? next : next.text }, { type: "done", stop: "end", usage: { inputTokens: next.tokens ?? 10, outputTokens: 10, estimated: false } }];
    // Stopped while it waited: there's nobody to answer.
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") }).catch(() => {});
  });
  const slug = `e2e-agent-${Date.now().toString(36)}`;
  orgId = (await (await call(a, "POST", "/api/auth/organization/create", { name: "Agent team", slug })).json()).id;
  await call(a, "POST", "/api/auth/organization/set-active", { organizationId: orgId });
  room = (await (await call(a, "POST", "/api/rooms", { name: "Agent", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).json()).id;
  await call(b, "POST", "/api/rooms/join", { code: room });
  const { members } = await (await call(a, "GET", `/api/rooms/${room}/members`)).json();
  const other = members.find((person) => person.role !== "owner");
  if (other.role !== "editor") await call(a, "PATCH", `/api/rooms/${room}/people/${other.id}`, { role: "editor" });
  await Promise.all([a, b].map((page) => page.goto(`${BASE}/rooms/${room}`)));

  const code = (page) => page.locator(".monaco-editor .view-lines:visible").first();
  const textIn = async (page) => ((await code(page).innerText().catch(() => "")) ?? "").replaceAll("\u00a0", " ");
  const open = async (page, name) => {
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) }).click({ timeout: 60_000 });
    await page.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")), selected: true }).waitFor();
  };
  await open(b, "main.py");

  await a.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  const panelTab = (name) => a.getByRole("tab", { name, exact: true });
  await a.getByRole("button", { name: "AI", exact: true }).first().click();
  const input = a.getByRole("textbox", { name: "Message to the AI" });
  const log = a.getByRole("log", { name: "AI conversation" });
  const bar = a.getByRole("status", { name: "The agent" });
  const level = a.getByRole("combobox", { name: "What the agent may do without asking" });
  await a.getByRole("combobox", { name: "AI mode" }).click();
  await a.getByRole("option", { name: "Agent", exact: true }).click();
  const may = async (name) => {
    await level.click();
    await a.getByRole("option", { name }).click();
  };
  const ask = async (text, ...says) => {
    answers = says;
    await input.fill(text);
    await input.press("Enter");
  };
  const card = (name) => log.getByRole("group", { name, exact: true });
  const settled = (text) => ok(bar.getByText(text).waitFor({ timeout: 30_000 }));

  // Asking each time, as it starts.
  check("it starts by asking each time", (await level.innerText()) === "Nothing: ask each time", await level.innerText());
  await ask("Make a price list", `<plan>\n1. Write it.\n2. Run it.\n</plan>\n${change("create", "price.py", "total = 40 + 2\nprint('total', totl)")}\n<run path="price.py"/>`, `The name is misspelt.\n${change("edit", "price.py", "total = 40 + 2\nprint('total', total)")}\n<run path="price.py"/>`);
  await card("Create price.py").getByRole("button", { name: "Review file" }).waitFor();
  await sleep(1_000);
  check("nothing happens before a yes", (await a.getByRole("treeitem", { name: /^price\.py/ }).count()) === 0 && asked.length === 1 && asked[0].context.agent === "ask", asked[0].context.agent);

  // Reading and running by itself: a change still waits, and what comes after it waits for that.
  await may("Read and run files");
  check("a change waits, and the page says for what", await settled("Waiting for you: Create price.py."), await bar.innerText());
  await card("Create price.py").getByRole("button", { name: "Review file" }).click();
  await a.getByRole("button", { name: "Create file" }).click();
  check("then it runs the file by itself", await ok(card("Run price.py").first().getByText("exit code 1").waitFor({ timeout: 90_000 })));
  check("and shows the AI the error", await until(() => asked.length === 2 && lastMessage().includes("NameError") && asked[1].context.agent === "safe"), lastMessage());
  check("with the file as it is now", JSON.stringify(asked[1].context).includes("print('total', totl)"), JSON.stringify(asked[1].context).slice(0, 300));
  check("and its fix waits for a yes", await settled("Waiting for you: Edit price.py."), await bar.innerText());

  // Changing files too: it goes on from where it was, to the end.
  await may("Change files too");
  check("let to change files, it makes the fix, runs it and finishes", await settled("Changed price.py by itself."), await bar.innerText());
  check("having seen it work", asked.length === 3 && asked[2].context.agent === "edits" && /Ran price\.py: exit code 0[\s\S]*total 42/.test(lastMessage()), lastMessage());
  await open(a, "price.py");
  check("the file has the fix", await until(async () => (await textIn(a)).includes("print('total', total)")), await textIn(a));
  await card("Edit price.py").getByRole("button", { name: "See change" }).click();
  const seen = a.getByRole("dialog", { name: "What the AI did to price.py" });
  check("a change can be looked at afterwards", (await seen.getByRole("group", { name: "Before price.py" }).innerText()).includes("totl") && (await seen.getByRole("group", { name: "After price.py" }).innerText()).includes("total)"));
  await a.screenshot({ path: join(tmpdir(), "ai-agent-change.png") });
  await seen.getByRole("button", { name: "Keep it" }).click();
  await seen.waitFor({ state: "detached" });
  await a.screenshot({ path: join(tmpdir(), "ai-agent.png") });
  await a.evaluate(AXE);
  const problems = await a.evaluate(async () => (await axe.run(document.querySelector("[aria-label='AI conversation']").parentElement, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] })).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`));
  check("the panel has no accessibility problems", problems.length === 0, problems.join(" | "));

  // A second file, and everything put back at once.
  await ask("Add a discount", `${change("create", "discount.py", "rate = 0.1")}\n${change("edit", "price.py", "total = 38\nprint('total', total)")}`);
  check("it can do several changes in one go", await settled("Changed discount.py and price.py by itself."), await bar.innerText());
  await bar.getByRole("button", { name: "Undo all" }).click();
  check("Undo all puts every one of them back", (await until(async () => (await textIn(a)).includes("total = 40 + 2"))) && (await until(async () => (await a.getByRole("treeitem", { name: /^discount\.py/ }).count()) === 0)), await textIn(a));

  // The same error, whatever it tries.
  const tries = (n) => `${change("edit", "price.py", `# try ${n}\nimport nothing_like_it`)}\n<run path="price.py"/>`;
  const before = asked.length;
  await ask("Use the other library", tries(1), tries(2), tries(3), tries(4), "I can't find that library. Which one did you mean?");
  const stopped = await settled("The same error came back three times, so it stopped.");
  if (!stopped) console.log(await a.evaluate((id) => JSON.stringify(JSON.parse(sessionStorage.getItem("cc-ai:" + id)).entries.slice(-9).map((entry) => entry.steps)), room));
  check("the same error three times stops it", stopped, await bar.innerText());
  await sleep(1_000);
  check("and it asks for nothing more", asked.length === before + 3, `${asked.length - before} requests`);
  await bar.getByRole("button", { name: "Carry on" }).click();
  check("until it's let to carry on", await ok(log.getByText("Which one did you mean?").waitFor({ timeout: 60_000 })));

  // What one task may use.
  const limit = a.getByRole("combobox", { name: "What one task may use before the agent stops to ask" });
  check("a task may use 200k tokens until told otherwise", (await limit.innerText()) === "200k tokens", await limit.innerText());
  await limit.click();
  await a.getByRole("option", { name: "50k tokens", exact: true }).click();
  const beforeLimit = asked.length;
  await ask("Look around", { text: `<read path="price.py"/>`, tokens: 30_000 }, { text: `<read path="main.py"/>`, tokens: 30_000 }, "Nothing to change here.");
  check("it stops when a task has used as much as it may", await settled("It's used as many tokens as you let it for one task."), await bar.innerText());
  check("and says how much that was", (await bar.innerText()).includes("60k tokens"), await bar.innerText());
  await sleep(1_000);
  check("without asking the AI for more", asked.length === beforeLimit + 2, `${asked.length - beforeLimit} requests`);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/agent-limit.png` });
  await bar.getByRole("button", { name: "Carry on" }).click();
  check("Carry on gives it as much again", (await ok(log.getByText("Nothing to change here.").waitFor({ timeout: 30_000 }))) && asked.length === beforeLimit + 3, `${asked.length - beforeLimit} requests`);

  // Someone else has the file open.
  await open(b, "price.py");
  await ask("Tidy it", change("edit", "price.py", "print('tidy')"));
  check("a file someone has open waits, with their name", (await settled("Waiting for you: Edit price.py. test2 has this file open.")) && (await card("Edit price.py").last().getByText("test2 has this file open.").isVisible()), await bar.innerText());
  await open(b, "main.py");
  check("and goes ahead when they've moved on", await settled("Changed price.py by itself."), await bar.innerText());

  // They type in it while the AI is writing its change.
  let typed;
  await ask("Greet people", { text: change("edit", "price.py", "print('hello')"), after: new Promise((resolve) => (typed = resolve)) }, change("edit", "price.py", "print('hello')\n# from test2"));
  await open(b, "price.py");
  await code(b).click();
  await b.keyboard.press("Control+End");
  await b.keyboard.type("\n# from test2");
  await until(async () => (await textIn(a)).includes("# from test2"));
  await open(b, "main.py");
  await sleep(500);
  const asks = asked.length;
  typed();
  check("a change from before someone typed isn't made", await ok(card("Edit price.py").getByText(/isn't as you last saw it/).waitFor()));
  check("the AI gets the file as it is and changes that", (await until(() => asked.length > asks)) && JSON.stringify(asked[asks].context).includes("# from test2") && (await until(async () => /hello[\s\S]*# from test2/.test(await textIn(a)))), await textIn(a));

  // Secrets, and stopping a program that's running.
  await ask("Check the settings", `<read path=".env"/>`);
  check("a file with secrets always asks", await settled("Waiting for you: Read .env. It may hold secrets. The AI would see their names, not the values."), await bar.innerText());
  await card("Read .env").getByRole("button", { name: "Skip" }).click();
  await ask("Wait for it", `${change("create", "slow.py", "import time\nprint('up', flush=True)\ntime.sleep(100)")}\n<run path="slow.py"/>`);
  await a.getByRole("log", { name: "AI conversation" }).getByText("Running…").waitFor();
  check("it says what it's doing", await settled("Running slow.py"), await bar.innerText());
  // The other person sees that it's at work, and for whom.
  const forWhom = b.locator('[aria-label^="The AI is working for "]');
  check("the others see it's at work", await ok(forWhom.waitFor({ timeout: 10_000 })));
  await b.locator("header").getByRole("button", { name: /people here|waiting to join/ }).click();
  const inPeople = b.getByText("The AI is working for them");
  check("and in the list of who's here", await ok(inPeople.first().waitFor({ timeout: 10_000 })));
  if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/agent-others.png` });
  check("nobody's told it about themselves", (await a.locator('[aria-label^="The AI is working for "]').count()) === 0);

  // Looking at the chat doesn't stop it, and Stop does.
  await panelTab("Chat").click();
  await sleep(4_000);
  await panelTab("AI").click();
  check("another panel in front doesn't stop it", await bar.getByText("Running slow.py").isVisible(), await bar.innerText());
  const sent = asked.length;
  await bar.getByRole("button", { name: "Stop the agent" }).click();
  check("and that it has stopped", (await ok(forWhom.waitFor({ state: "detached", timeout: 10_000 }))) && (await inPeople.count()) === 0);
  check("Stop ends the program too", await ok(card("Run slow.py").getByText("stopped by a person").waitFor()), await card("Run slow.py").innerText());
  await sleep(1_000);
  check("and nothing more is asked", asked.length === sent && (await bar.innerText()).startsWith("Stopped."), await bar.innerText());

  // With another panel in front, it says when it's done.
  let release;
  await ask("One more", { text: change("edit", "price.py", "print('last')\n# from test2"), after: new Promise((resolve) => (release = resolve)) });
  await panelTab("Chat").click();
  release();
  const told = a.getByText("The AI finished its task");
  check("behind another panel, it says when it's done", await ok(told.waitFor({ timeout: 30_000 })));
  await a.getByRole("listitem").filter({ hasText: "The AI finished its task" }).getByRole("button", { name: "Open" }).click();
  check("and Open shows it", await ok(input.waitFor()));

  // The page loads again: the choice stays, and nothing goes on by itself.
  await ask("And one", { text: `<run path="price.py"/>`, after: sleep(300) }, DONE);
  await settled("Working by itself");
  await until(async () => (await bar.innerText()) === "" || (await bar.innerText()).startsWith("Changed"));
  await a.reload();
  await input.waitFor({ timeout: 60_000 });
  check("the choice stays when the page loads again", (await level.innerText()) === "Change files too" && (await limit.innerText()) === "50k tokens", `${await level.innerText()}, ${await limit.innerText()}`);

  // An organisation can rule out changes nobody looked at.
  const { policy } = await (await call(a, "GET", `/api/orgs/${orgId}/policy`)).json();
  check("the organisation's rule is saved", (await call(a, "PUT", `/api/orgs/${orgId}/policy`, { ...policy, aiEdits: false })).ok() && policy.aiEdits === true);
  await a.reload();
  await input.waitFor({ timeout: 60_000 });
  const fallsTo = await level.innerText();
  await level.click();
  const third = a.getByRole("option", { name: "Change files too (off in this organisation)" });
  check("an organisation can rule out changes nobody looked at", fallsTo === "Read and run files" && (await third.getAttribute("aria-disabled")) === "true", fallsTo);
  await a.keyboard.press("Escape");

  const phone = await browser.signIn("test1@codechatter.local", { width: 390, height: 844 });
  await phone.page.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 } } }));
  await phone.page.route("**/api/rooms/*/ai/chat", (route) => route.fulfill({ status: 200, contentType: "text/event-stream", body: [{ type: "delta", text: `Reading first.\n<read path=".env"/>` }, { type: "done", stop: "end" }].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") }));
  await phone.page.emulateMedia({ colorScheme: "dark" });
  await phone.page.goto(`${BASE}/rooms/${room}`);
  await phone.page.getByRole("navigation", { name: "Panels" }).waitFor({ timeout: 60_000 });
  await phone.page.getByRole("button", { name: "AI", exact: true }).first().click().catch(() => openApp(phone.page, "AI"));
  await phone.page.getByRole("combobox", { name: "AI mode" }).click();
  await phone.page.getByRole("option", { name: "Agent", exact: true }).click();
  await phone.page.getByRole("combobox", { name: "What the agent may do without asking" }).click();
  await phone.page.getByRole("option", { name: "Read and run files" }).click();
  await phone.page.getByRole("textbox", { name: "Message to the AI" }).fill("Look at the settings");
  await phone.page.keyboard.press("Enter");
  await phone.page.getByText("Waiting for you: Read .env").waitFor();
  check("on a phone it fits too", await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.page.screenshot({ path: join(tmpdir(), "ai-agent-phone.png") });
  await phone.context.close();
  check("no page errors", browser.errors.length === 0, browser.errors.join("\n"));
} catch (error) {
  await a?.screenshot({ path: join(tmpdir(), "ai-agent-failure.png") }).catch(() => {});
  check("the test ran to its end", false, String(error).slice(0, 600));
} finally {
  if (room) check("the room is removed", (await call(a, "DELETE", `/api/rooms/${room}`)).ok());
  if (orgId) await call(a, "POST", "/api/auth/organization/delete", { organizationId: orgId });
  await browser.browser.close();
}
finish();
