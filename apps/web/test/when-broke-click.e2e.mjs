/** "When did it break?" in one click, with two people in a disposable room and real containers: from a Run that failed and from a failed test, and the answer staying open
 *  when somebody else runs something. The search itself is in when-broke.e2e.mjs. */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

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
  room = (await (await call(a, "POST", "/api/rooms", { name: "Broken in one click", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).json()).id;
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
  await b.getByRole("treeitem", { name: /^calc\.py/ }).click();
  await b.getByRole("tab", { name: /calc\.py/ }).waitFor();
  const dialog = a.getByRole("dialog", { name: "When did it break?" });
  const command = dialog.getByLabel("Command", { exact: true });
  const answer = dialog.getByRole("region", { name: "Answer" });

  // From what has just failed, with nothing to type.
  const top = (page) => page.getByRole("banner").getByRole("button", { name: /^Run/ }).first();
  const offer = a.getByRole("button", { name: "When did it break?", exact: true }).last();
  const sum = (sign) => `a, b = map(int, input().split())\nprint(a ${sign} b)\n`;
  const works = "print(2 + 2)\n";
  await write(a, works);
  await write(b, `${works}raise SystemExit("stopped here")\n`);
  await write(a, `# still stops\n${works}raise SystemExit("stopped here")\n`);
  await a.bringToFront();
  check("nothing is offered before something fails", (await a.getByRole("button", { name: "When did it break?" }).count()) === 0);
  await top(a).click();
  await offer.waitFor({ timeout: 90_000 });
  await a.screenshot({ path: join(tmpdir(), "when-broke-run.png") });
  await offer.click();
  await answer.waitFor({ timeout: 60_000 });
  const fromRun = await dialog.innerText();
  check("a failed Run finds whose edit it was, in one click", /It broke in test2.s edit/.test(fromRun) && /calc\.py/.test(fromRun), fromRun);
  check("with nothing to fill in", (await command.count()) === 0);
  check("the reason is there to read", (await answer.getByLabel("What changed in calc.py").innerText()).includes('raise SystemExit("stopped here")'));
  await a.screenshot({ path: join(tmpdir(), "when-broke-from-run.png") });
  await write(b, works);
  await top(b).click();
  await a.locator("button", { hasText: "When did it break?" }).waitFor({ state: "detached", timeout: 60_000 });
  check("someone else's Run that works takes the offer away, not the answer being read", await answer.isVisible());
  await dialog.getByRole("button", { name: "Use a command" }).click();
  check("a command can be given instead", await command.isVisible());
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await write(b, sum("+"));
  await write(a, `# a sum\n${sum("+")}`);
  await write(b, sum("-"));
  await write(a, `# a sum, still\n${sum("-")}`);
  await a.bringToFront();
  await a.getByRole("tab", { name: /^Tests/ }).click();
  const tests = a.getByRole("region", { name: "Test cases" });
  await tests.getByRole("button", { name: "Add the first test" }).click();
  await tests.getByRole("listitem").getByLabel("Input", { exact: true }).fill("5 3\n");
  await tests.getByLabel("Expected output").fill("8\n");
  await tests.getByRole("button", { name: "Run tests" }).click();
  const offered = tests.getByRole("button", { name: "When did it break? Test 1" });
  await offered.waitFor({ timeout: 60_000 });
  await a.screenshot({ path: join(tmpdir(), "when-broke-tests.png") });
  await offered.click();
  await answer.waitFor({ timeout: 60_000 });
  const fromTest = await dialog.innerText();
  check("a failed test does too", /It broke in test2.s edit/.test(fromTest) && fromTest.includes("one of its tests"), fromTest);
  const changed = await answer.getByLabel("What changed in calc.py").innerText();
  check("with the line that changed its answer", /-\s+print\(a \+ b\)/.test(changed) && /\+\s+print\(a - b\)/.test(changed), changed);
  await dialog.getByRole("button", { name: "Close" }).first().click();
  for (const width of [900, 390]) {
    await a.setViewportSize({ width, height: 844 });
    await sleep(600);
    await a.screenshot({ path: join(tmpdir(), `when-broke-tests-${width}.png`) });
    const inside = (button) => button.evaluate((node) => node.getBoundingClientRect().right <= innerWidth && node.getBoundingClientRect().height >= 24);
    for (const button of [offered, tests.getByRole("button", { name: "Run tests" }), tests.getByRole("button", { name: "Delete test 1" })]) check(`${await button.evaluate((node) => node.ariaLabel ?? node.textContent.trim())} fits at ${width}px`, await inside(button));
  }
  check("no page errors", browser.errors.length === 0, browser.errors.join("\n"));
} catch (error) {
  await a?.screenshot({ path: join(tmpdir(), "when-broke-click-failure.png") }).catch(() => {});
  check("the test ran to its end", false, String(error).slice(0, 600));
} finally {
  if (room) check("the room is removed", (await call(a, "DELETE", `/api/rooms/${room}`)).ok());
  await browser.browser.close();
}
finish();
