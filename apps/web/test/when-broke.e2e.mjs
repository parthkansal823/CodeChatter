/** "When did it break?" in History, with two people in a disposable room and real containers: the edit that broke a command, whose it was and what it changed, putting the file
 *  back, the room's own sandbox and files left alone, a command that works, one that isn't there, stopping, and who may ask. */
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

// axe-core comes with eslint-plugin-jsx-a11y, as in a11y.e2e.mjs.
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const browser = await launch();
let room = null;
let call;
let a;
try {
  const one = await browser.signIn("test1@codechatter.local");
  const two = await browser.signIn("test2@codechatter.local");
  a = one.page;
  const b = two.page;
  for (const { context, page } of [one, two]) {
    page.setDefaultTimeout(20_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  call = (page, method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  room = (await (await call(a, "POST", "/api/rooms", { name: "Broken room", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).json()).id;
  const refused = await call(b, "POST", `/api/rooms/${room}/when-broke`, { command: "true" });
  check("someone looking at a public room can't run anything on it", refused.status() === 403, String(refused.status()));
  const joined = await call(b, "POST", "/api/rooms/join", { code: room });
  const people = (await (await call(a, "GET", `/api/rooms/${room}/members`)).json()).members ?? [];
  const other = people.find((person) => person.name !== "test1" && person.role !== "owner");
  if (other && other.role !== "editor") await call(a, "PATCH", `/api/rooms/${room}/people/${other.id}`, { role: "editor" });
  check("the second person joins", joined.ok(), `${joined.status()} ${JSON.stringify(people).slice(0, 200)}`);

  for (const page of [a, b]) {
    await page.goto(`${BASE}/rooms/${room}`);
    await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  }
  const code = (page) => page.locator(".monaco-editor .view-lines:visible").first();
  const write = async (page, text) => {
    await page.bringToFront();
    await code(page).click();
    await page.evaluate((value) => navigator.clipboard.writeText(value), text);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+v");
    await sleep(1200);
  };
  await a.getByRole("button", { name: "New file" }).click();
  await a.getByPlaceholder("name.ext").fill("calc.py");
  await a.getByPlaceholder("name.ext").press("Enter");
  await a.getByRole("tab", { name: /calc\.py/ }).waitFor();
  const good = "def add(a, b):\n    return a + b\n";
  await write(a, good);
  await b.getByRole("treeitem", { name: /^calc\.py/ }).click();
  await b.getByRole("tab", { name: /calc\.py/ }).waitFor();
  // Each person's turn is a version of its own; the third turn, the second person's, breaks it.
  await write(b, `# adds\n${good}`);
  await write(a, `# adds two numbers\n${good}`);
  await write(b, `# adds two numbers\n${good.replace("a + b", "a - b")}`);
  await write(a, `# adds two numbers, always\n${good.replace("a + b", "a - b")}`);

  await a.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "History" }).click();
  await a.getByRole("button", { name: "When did it break?" }).click();
  const dialog = a.getByRole("dialog", { name: "When did it break?" });
  const command = dialog.getByLabel("Command", { exact: true });
  const answer = dialog.getByRole("region", { name: "Answer" });
  const ask = async (text) => {
    await command.fill(text);
    await command.press("Enter");
    await answer.waitFor({ timeout: 60_000 });
  };
  check("it can't be asked with no command", await dialog.getByRole("button", { name: "Find it" }).isDisabled());
  await ask(`touch made-here; python3 -c "from calc import add; assert add(2, 2) == 4, 'add is wrong'"`);
  const said = await answer.innerText();
  check("it names whose edit broke it", /It broke in test2.s edit/.test(said), said);
  const diff = answer.getByLabel("What changed in calc.py");
  const lines = await diff.innerText();
  check("and shows the lines that did", /-\s+return a \+ b/.test(lines) && /\+\s+return a - b/.test(lines), lines);
  await answer.getByText("What the command printed").click();
  check("with what the command printed", await answer.getByLabel("What the command printed", { exact: true }).getByText("add is wrong").isVisible());
  const tried = await dialog.getByRole("list", { name: "Versions tried" }).getByRole("listitem").allInnerTexts();
  check("the versions tried are listed, working and failing", tried.some((line) => line.startsWith("Works")) && tried.some((line) => line.startsWith("Fails")), tried.join(" | "));
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [900, "light"]]) {
    await a.setViewportSize({ width, height: 900 });
    await a.emulateMedia({ colorScheme: scheme });
    await sleep(400);
    check(`the dialog fits ${width}px`, await dialog.evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
    await a.screenshot({ path: join(tmpdir(), `when-broke-${width}-${scheme}.png`) });
    await a.evaluate(AXE);
    const found = await a.evaluate(async () => (await window.axe.run(document.querySelector("[role=dialog]"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((rule) => `${rule.id}: ${rule.nodes[0].html.slice(0, 200)}`));
    check(`it's accessible at ${width}px, ${scheme}`, found.length === 0, found.join("\n"));
  }
  await a.setViewportSize({ width: 1440, height: 900 });

  await answer.getByRole("button", { name: "Put back calc.py" }).click();
  await a.getByText("Put back calc.py as it was.", { exact: false }).waitFor();
  await ask(`python3 -c "from calc import add; assert add(2, 2) == 4"`);
  check("putting the file back mends it, and it says it works now", (await answer.innerText()).includes("It works now"), await answer.innerText());
  await ask("no-such-command");
  check("a command that isn't there is said to be untried, not broken", (await answer.innerText()).includes("It couldn't be tried"), await answer.innerText());

  await command.fill("sleep 50; false");
  await command.press("Enter");
  await dialog.getByText("Trying").waitFor();
  const busy = await call(b, "POST", `/api/rooms/${room}/when-broke`, { command: "true" });
  check("one search at a time in a room", (await busy.text()).includes("already looking"), `${busy.status()}`);
  await dialog.getByRole("button", { name: "Stop" }).click();
  await dialog.getByRole("button", { name: /Find it|Look again/ }).waitFor();
  let after = "";
  for (let i = 0; i < 20 && !after.includes("works-now"); i++) {
    await sleep(500);
    after = await (await call(b, "POST", `/api/rooms/${room}/when-broke`, { command: "true" })).text();
  }
  check("stopping it ends the search on the server too", after.includes("works-now"), after.slice(0, 300));
  const strange = await call(a, "POST", `/api/rooms/${room}/when-broke`, { command: "true", since: crypto.randomUUID() });
  check("a checkpoint of another room is refused", strange.status() === 404, String(strange.status()));
  await dialog.getByRole("button", { name: "Close" }).click();
  const phone = await browser.signIn("test1@codechatter.local", { width: 390, height: 844 });
  await phone.page.goto(`${BASE}/rooms/${room}`);
  await phone.page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "History" }).click({ timeout: 60_000 });
  await phone.page.getByRole("button", { name: "When did it break?" }).click();
  const small = phone.page.getByRole("dialog", { name: "When did it break?" });
  await small.getByLabel("Command", { exact: true }).fill("no-such-command");
  await small.getByLabel("Command", { exact: true }).press("Enter");
  await small.getByRole("region", { name: "Answer" }).waitFor({ timeout: 60_000 });
  check("on a phone it fits too", await small.evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
  await phone.page.screenshot({ path: join(tmpdir(), "when-broke-phone.png") });
  await phone.context.close();
  check("the room's files have nothing the command made", (await a.getByRole("treeitem", { name: /made-here/ }).count()) === 0);
  check("no page errors", browser.errors.length === 0, browser.errors.join("\n"));
} catch (error) {
  await a?.screenshot({ path: join(tmpdir(), "when-broke-failure.png") }).catch(() => {});
  check("the test ran to its end", false, String(error).slice(0, 600));
} finally {
  if (room) check("the room is removed", (await call(a, "DELETE", `/api/rooms/${room}`)).ok());
  await browser.browser.close();
}
finish();
