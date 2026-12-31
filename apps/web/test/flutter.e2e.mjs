// The Flutter template as someone would use it: a new room, one Start, the app in the preview through the room's real preview address, and code typed in the
// editor showing in the open page by itself, with what was counted still there. In a room of its own, deleted afterwards.
//   node test/flutter.e2e.mjs      (from apps/web, with the dev stack running)
// Needs the current sandbox images, the internet, and rooms (or a larger size for them) of 1.5 GB or more. Five minutes, or one where the server keeps the SDK
// ready (pnpm sandbox:warm flutter). SHOT_DIR keeps pictures.
import { join } from "node:path";
import { tmpdir } from "node:os";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

const { browser, errors, signIn } = await launch();
const { page } = await signIn("test1@codechatter.local");
const shot = (on, name) => on.screenshot({ path: join(process.env.SHOT_DIR ?? tmpdir(), `flutter-${name}.png`) }).catch(() => {});
let room = null;
let preview = null;
try {
  await page.goto(`${BASE}/dashboard`);
  await page.getByRole("button", { name: "New room" }).click();
  await page.getByLabel("Name").fill(`Flutter check ${Date.now().toString(36)}`);
  await page.getByRole("radio", { name: /^Flutter/ }).click();
  await shot(page, "picker");
  await page.getByRole("button", { name: "Create room" }).click();
  await page.getByRole("heading", { name: /is ready$/ }).waitFor({ timeout: 30_000 });
  room = /Room code (\w{6})/.exec(await page.getByRole("dialog").innerText())?.[1];
  await page.getByRole("button", { name: "Open room" }).click();
  const files = page.getByRole("tree", { name: "Files" });
  await files.waitFor({ timeout: 60_000 });

  let started = Date.now();
  await page.keyboard.press("Control+`");
  await page.getByRole("tab", { name: "Dev server", exact: true }).click();
  await page.getByRole("button", { name: "Allow installs and start" }).click();
  const status = await page.evaluate((id) => fetch(`/api/rooms/${id}/sandbox`).then((r) => r.json()), room);
  const { choice, usual, large } = status.size;
  check("theRoomIsLargeEnough", (choice === "large" && large ? large : usual).memoryMb >= 1400, JSON.stringify(status.size));
  await page.getByText("Running on port 8080", { exact: true }).waitFor({ timeout: 9 * 60_000 });
  check("oneStartIsEnough", true, `${Math.round((Date.now() - started) / 1000)}s`);
  await page.getByRole("heading", { name: "Android SDK", exact: true }).first().waitFor({ timeout: 20_000 });
  check("theLicenceIsOfferedForItsAndroidSide", true);

  started = Date.now();
  [preview] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open preview" }).click()]);
  const problems = [];
  const failed = [];
  preview.on("pageerror", (error) => problems.push(error.message.slice(0, 200)));
  preview.on("console", (message) => message.type() === "error" && problems.push(message.text().slice(0, 200)));
  preview.on("response", (response) => response.status() >= 400 && failed.push(`${response.status()} ${response.url().slice(-100)}`));
  let loads = 0;
  preview.on("load", () => (loads += 1));
  await preview.locator("flutter-view").waitFor({ state: "attached", timeout: 120_000 });
  // The app is a drawing. This is the button it has for screen readers, that turns it into elements too.
  await preview.locator("flt-semantics-placeholder").evaluate((button) => button.click(), null, { timeout: 60_000 });
  const said = () => preview.locator("flt-semantics-host").evaluate((host) => [host, ...host.querySelectorAll("*")].map((each) => `${each.getAttribute("aria-label") ?? ""} ${each.childElementCount ? "" : each.textContent}`).join(" | "));
  const until = async (want, ms = 30_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if ((await said().catch(() => "")).includes(want)) return true;
    return false;
  };
  check("theAppIsInThePreview", await until("Drink a glass"), `${Math.round((Date.now() - started) / 1000)}s ${await said().catch(String)}`);
  await preview.getByRole("button", { name: "Drink a glass" }).click();
  check("itCounts", await until("7 glasses to go."), await said().catch(String));
  await shot(preview, "app");

  // Typed in the editor, a letter at a time.
  loads = 0;
  const main = files.getByRole("treeitem", { name: /^main\.dart/ });
  if (!(await main.isVisible())) await files.getByRole("treeitem", { name: /^lib/ }).click();
  await main.click();
  await page.getByRole("tab", { name: /main\.dart/, selected: true }).waitFor();
  await page.locator(".monaco-editor .view-lines:visible").first().click();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("Drink a glass");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.type("Pour another", { delay: 60 });
  started = Date.now();
  check("theOpenPageFollowsTheCode", await until("Pour another"), `${((Date.now() - started) / 1000).toFixed(1)}s ${await said().catch(String)}`);
  check("andKeepsWhatWasCounted", (await until("7 glasses to go.", 2_000)) && loads === 0, `${loads} loads`);
  await shot(preview, "changed");
  // A mistake, and then not: Flutter goes on after it.
  await page.keyboard.type("' oops", { delay: 30 });
  await sleep(4_000);
  check("aMistakeLeavesTheAppUp", (await said().catch(String)).includes("Pour another"));
  for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type(" one", { delay: 60 });
  check("andItGoesOnOnceItsPutRight", await until("Pour another one"), await said().catch(String));
  check("nothingFailedInThePreview", failed.length === 0 && problems.length === 0, [...failed, ...problems].join(" | "));
  await preview.close();
  const { apps } = await page.evaluate((id) => fetch(`/api/rooms/${id}/sandbox/android`).then((r) => r.json()), room);
  check("noAppsUntilOneIsBuilt", apps.length === 0, JSON.stringify(apps));
} catch (error) {
  await shot(page, "room-failed");
  if (preview && !preview.isClosed()) await shot(preview, "preview-failed");
  check("theWholeWay", false, `${error instanceof Error ? error.message.split("\n")[0] : error} (pictures in ${process.env.SHOT_DIR ?? tmpdir()})`);
} finally {
  if (room) {
    const gone = await page.evaluate((id) => fetch(`/api/rooms/${id}`, { method: "DELETE", credentials: "same-origin" }).then((r) => r.status), room);
    if (gone >= 300) check(`deleted ${room}`, false, String(gone));
  }
}
await browser.close();
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
