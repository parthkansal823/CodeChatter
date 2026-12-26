// Someone's first time in a room, and a room on a phone: the "New to rooms?" card and its guide, put away for good and brought back from the
// palette; and on a phone, one thing at a time: the files, then the editor once a file's opened, then the side panel over it.
//   node test/room-welcome.e2e.mjs        (from apps/web, with the dev stack running)
import { check, finish, launch } from "./browser.mjs";

const { browser, errors, signIn } = await launch();
const ok = (promise) => promise.then(() => true, () => false);
const gone = (locator) => ok(locator.waitFor({ state: "detached", timeout: 5_000 }));

try {
  const { page, context } = await signIn("test1@codechatter.local");
  const card = page.getByRole("region", { name: "Getting started" });
  check("someone new is offered a look around", await ok(card.waitFor({ timeout: 10_000 })));
  await card.getByRole("button", { name: "Show me around" }).click();
  const guide = page.getByRole("dialog", { name: "What's where in a room" });
  await guide.waitFor({ timeout: 5_000 });
  const said = await guide.innerText();
  check("the guide says where things are", ["The code", "Run", "Share", "Apps"].every((title) => said.includes(title)), said.slice(0, 120));
  await guide.getByRole("button", { name: "Start working" }).click();
  check("and the card is put away", (await gone(guide)) && (await gone(card)));

  await page.reload();
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  check("for good", (await card.count()) === 0);
  await page.locator(".monaco-editor").first().waitFor({ timeout: 30_000 });
  await page.keyboard.press("F1");
  await page.keyboard.type("Show me around");
  await page.keyboard.press("Enter");
  check("the palette brings the guide back", await ok(guide.waitFor({ timeout: 5_000 })));
  await context.close();

  const phone = await signIn("test2@codechatter.local", { width: 390, height: 844 });
  const files = phone.page.getByRole("tree", { name: "Files" });
  const editor = phone.page.locator(".monaco-editor").first();
  check("a phone opens on the files", await files.isVisible());
  await files.getByRole("treeitem", { name: /^README\.md/ }).click();
  check("opening a file puts them away", (await gone(files)) && (await ok(editor.waitFor({ timeout: 30_000 }))));
  const box = await editor.boundingBox();
  check("and the editor has the screen", (box?.width ?? 0) > 300, `${Math.round(box?.width ?? 0)}px`);
  const wide = () => phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check("nothing runs off the side", await wide());
  await phone.page.getByRole("group", { name: "Side panel" }).getByRole("button", { name: /^Chat/ }).click();
  const chat = phone.page.getByRole("log", { name: "Room chat" });
  check("the chat goes over it", await ok(chat.waitFor({ timeout: 15_000 })));
  await phone.page.getByRole("button", { name: "Hide the side panel" }).click();
  check("and gives it back", (await gone(chat)) && (await editor.isVisible()) && (await wide()));
  await phone.context.close();
} catch (error) {
  check("ran to the end", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await browser.close();
}
check("no browser page errors", errors.length === 0, errors.join(" | "));
finish();
