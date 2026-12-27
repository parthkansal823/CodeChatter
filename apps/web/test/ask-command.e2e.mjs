/** "Ask for a command" over a real terminal in a disposable room: what's sent, a command that waits for a person, warnings, answers that can't be used, the keyboard, and no AI. Only the model is stood in for. */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

const browser = await launch();
let room = null;
let call;
let page;
try {
  ({ page } = await browser.signIn("test1@codechatter.local"));
  page.setDefaultTimeout(20_000);
  call = (method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  room = (await (await call("POST", "/api/rooms", { name: "Command room", description: "", templateId: "python", visibility: "private", joinPolicy: "invite" })).json()).id;

  const asked = [];
  let answers = [];
  let configured = true;
  await page.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 }, ollama: null } }));
  await page.route("**/api/rooms/*/ai/chat", async (route) => {
    asked.push(route.request().postDataJSON());
    const answer = answers.shift();
    if (answer === undefined) return; // never answers: the test stops it
    const events = [{ type: "delta", text: typeof answer === "string" ? answer : JSON.stringify(answer) }, { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } }];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });

  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  const open = async () => {
    const add = page.getByRole("button", { name: "New terminal" });
    // A reload brings back an open panel by itself, a moment after the files.
    if (!(await add.waitFor({ timeout: 4000 }).then(() => true, () => false))) await page.keyboard.press("Control+`");
    if (!(await page.getByRole("textbox", { name: "Terminal 1" }).count())) await add.click();
  };
  await open();
  const start = page.getByRole("button", { name: "Ask the AI for a command" });
  await start.waitFor({ timeout: 90_000 });
  const screen = page.locator(".xterm-rows:visible");
  const shows = (text, ms = 15_000) => screen.filter({ hasText: text }).waitFor({ timeout: ms }).then(() => true, () => false);
  await page.getByRole("textbox", { name: "Terminal 1" }).focus();
  await page.keyboard.type("echo on-the-screen-already\r");
  await shows("on-the-screen-already");

  const box = page.getByRole("region", { name: "Ask for a command" });
  const wish = box.getByLabel("What do you want to do?");
  const command = box.getByLabel("The command");
  const ask = async (text, answer) => {
    if (answer !== undefined) answers = [answer];
    await wish.fill(text);
    await wish.press("Enter");
  };

  await page.keyboard.press("Control+i");
  await wish.waitFor();
  check("Ctrl+I opens it, ready to type in", await wish.evaluate((input) => input === document.activeElement));
  await ask("say hello", { command: "echo hel''lo-from-the-ai", why: "Prints a greeting." });
  await command.waitFor();
  const sent = asked[0];
  check("it sends the wish and the files' names, and not the screen", sent.mode === "command" && sent.messages[0].content === "say hello" && sent.context.paths.includes("main.py") && sent.context.terminal === undefined && !JSON.stringify(sent).includes("on-the-screen"), JSON.stringify(sent.context));
  check("the command is shown with what it does, and isn't run", (await command.inputValue()) === "echo hel''lo-from-the-ai" && (await box.getByText("Prints a greeting.").isVisible()) && !(await shows("hello-from-the-ai", 1000)));
  await page.screenshot({ path: join(tmpdir(), "ask-command-light.png") });
  await command.press("Enter");
  check("Enter runs it, and the box closes", (await shows("hello-from-the-ai")) && (await box.count()) === 0);
  check("and you're back in the terminal", await page.getByRole("textbox", { name: "Terminal 1" }).evaluate((input) => input === document.activeElement));

  // Something to lose: whatever the model says, or leaves out.
  await page.keyboard.type("half typed");
  await start.click();
  await box.getByLabel("Send the end of this terminal too", { exact: false }).check();
  await ask("remove the old build", { command: "rm -rf old-build && echo go''ne", why: "Removes the folder." });
  await box.getByRole("alert").getByText("This deletes files.", { exact: false }).waitFor();
  check("the screen goes too when it's ticked", asked[1].context.terminal?.includes("on-the-screen-already"), asked[1].context.terminal?.slice(-120));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: join(tmpdir(), "ask-command-dark.png") });
  await command.press("Enter");
  check("with something to lose, Enter only puts it in the terminal, in place of what was half typed", (await shows("rm -rf old-build")) && !(await shows("gone", 1500)) && !(await screen.innerText()).includes("half typed"));
  await page.keyboard.press("Enter");
  check("where a person runs it", await shows("gone"));

  await start.click();
  await ask("list", { command: "ls", why: "Lists the files." });
  await command.fill("git reset --hard");
  await box.getByRole("alert").getByText("throws away changes", { exact: false }).waitFor();
  await command.fill("echo cha''nged");
  check("a command changed by hand is looked at again", (await box.getByRole("alert").count()) === 0);
  await box.getByRole("button", { name: "Run", exact: true }).click();
  check("and it's the changed one that runs", await shows("changed"));

  await start.click();
  await ask("trick", { command: "ls\nrm -rf ~", why: "Lists files." });
  check("two lines are never shown as one", (await box.getByRole("alert").innerText()).includes("didn't give a command that can be used") && (await command.count()) === 0);
  await ask("that", { why: "Say which file you mean." });
  await box.getByText("Say which file you mean.").waitFor();
  check("it says what's missing when there's no command", (await command.count()) === 0);
  answers = [];
  await ask("something slow");
  await box.getByRole("button", { name: "Stop" }).click();
  check("asking can be stopped", await box.getByRole("button", { name: "Ask", exact: true }).isEnabled());
  await wish.press("Escape");
  check("Escape closes it", (await box.count()) === 0 && (await start.isVisible()));

  configured = false;
  await page.reload();
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await open();
  await page.getByRole("textbox", { name: "Terminal 1" }).waitFor({ timeout: 60_000 });
  await shows("changed");
  await sleep(1000);
  check("without AI there's no button", (await start.count()) === 0);
} catch (error) {
  check("the test ran to its end", false, error.message.split("\n").slice(0, 4).join(" "));
  await page?.screenshot({ path: join(tmpdir(), "ask-command-failure.png") }).catch(() => {});
} finally {
  if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  await browser.browser.close();
  finish();
}
