// Deleted files, two people in a room of its own: Undo, the list of what was deleted, putting a file back where it was with what was in it, and taking files
// away for good. That a month-old one goes by itself is in apps/collab/test/collab.e2e.mjs.
//   node test/deleted-files.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { readdirSync, readFileSync } from "node:fs";

import { BASE, check, finish, launch, still } from "./browser.mjs";

const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const ok = (promise) => promise.then(() => true, () => false);
const { browser, errors, signIn } = await launch();
let room = null;
let page;
let call;
const barriers = [];
const look = async (who, name) => {
  await still(who);
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await who.evaluate(axe);
  const found = await who.evaluate(async () => {
    const { violations } = await window.axe.run({ include: [["[role=dialog]"]] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  }).catch((error) => [String(error).slice(0, 200)]);
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
try {
  const owner = await signIn("test1@codechatter.local");
  const guest = await signIn("test2@codechatter.local");
  page = owner.page;
  const b = guest.page;
  for (const who of [page, b]) who.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "Deleted files", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  await call("PATCH", `/api/rooms/${room}/people/${second}`, { role: "editor" });
  const tree = (who) => who.getByRole("tree", { name: "Files" });
  const row = (who, name) => tree(who).getByRole("treeitem", { name, exact: true });
  for (const who of [page, b]) {
    await who.goto(`${BASE}/rooms/${room}`);
    await tree(who).waitFor({ timeout: 60_000 });
  }
  const gone = (who, name) => ok(row(who, name).waitFor({ state: "hidden" }));
  const there = (who, name) => ok(row(who, name).waitFor());
  const bin = (who) => who.getByRole("dialog", { name: "Deleted files" });
  const openBin = async (who) => {
    await who.getByRole("button", { name: "More file actions" }).click();
    await who.getByRole("menuitem", { name: "Deleted files…" }).click();
    await bin(who).waitFor();
  };
  const newFile = async (name, text) => {
    await page.getByRole("button", { name: "New file" }).first().click();
    await page.getByPlaceholder("name.ext").fill(name);
    await page.getByPlaceholder("name.ext").press("Enter");
    await row(page, name).waitFor();
    await page.locator(".monaco-editor textarea, .monaco-editor .native-edit-context").first().focus();
    await page.keyboard.insertText(text);
    await page.locator(".monaco-editor .view-lines").getByText(text.slice(0, 20)).first().waitFor();
  };

  await openBin(page);
  check("with nothing deleted, it says what it's for", await ok(bin(page).getByText("Nothing deleted").waitFor()));
  await page.keyboard.press("Escape");

  await newFile("notes.txt", "kept while deleted");
  await newFile("scratch.txt", "not needed");
  check("both see the files", (await there(b, "notes.txt")) && (await there(b, "scratch.txt")));

  await row(page, "notes.txt").press("Delete");
  check("a deleted file goes for everyone", (await gone(page, "notes.txt")) && (await gone(b, "notes.txt")));
  await page.getByRole("button", { name: "Undo" }).click();
  check("and Undo brings it back", (await there(page, "notes.txt")) && (await there(b, "notes.txt")));

  await row(page, "notes.txt").press("Delete");
  await row(page, "scratch.txt").press("Delete");
  await gone(b, "scratch.txt");
  await openBin(b);
  const rows = bin(b).getByRole("listitem");
  check("someone else finds both, the latest first", (await ok(rows.nth(1).waitFor())) && /scratch\.txt/.test(await rows.first().innerText()) && /notes\.txt/.test(await rows.nth(1).innerText()), (await rows.allInnerTexts()).join(" | "));
  await look(b, "deleted-files");
  await bin(b).getByRole("button", { name: "Put back notes.txt" }).click();
  check("and puts one back", (await there(page, "notes.txt")) && (await rows.count()) === 1);
  await row(page, "notes.txt").click();
  check("with what was in it", await ok(page.locator(".monaco-editor .view-lines").getByText("kept while deleted").first().waitFor()));

  await bin(b).getByRole("button", { name: "Delete scratch.txt for good" }).click();
  const sure = b.getByRole("alertdialog", { name: "Delete scratch.txt for good?" });
  await sure.getByRole("button", { name: "Cancel" }).click();
  check("for good is asked first", (await ok(sure.waitFor({ state: "hidden" }))) && (await ok(rows.first().waitFor())));
  await bin(b).getByRole("button", { name: "Delete scratch.txt for good" }).click();
  await sure.getByRole("button", { name: "Delete for good" }).click();
  check("then it's gone from the list", await ok(bin(b).getByText("Nothing deleted").waitFor()));
  await b.keyboard.press("Escape");
  await openBin(page);
  check("for everyone", await ok(bin(page).getByText("Nothing deleted").waitFor()));
  await page.keyboard.press("Escape");

  // A folder comes back with its files.
  await page.getByRole("button", { name: "New folder" }).first().click();
  await page.getByPlaceholder("folder").fill("old");
  await page.getByPlaceholder("folder").press("Enter");
  await row(page, "notes.txt").dragTo(row(page, "old"));
  await row(page, "old").press("Delete");
  await gone(b, "old");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  if (!(await page.getByRole("button", { name: "More file actions" }).isVisible())) await page.getByRole("button", { name: "Files", exact: true }).first().click();
  await openBin(page);
  check("a folder is listed with how much is in it", /1 file/.test(await bin(page).getByRole("listitem").first().innerText()), await bin(page).getByRole("listitem").first().innerText());
  await look(page, "deleted-files-phone-dark");
  check("it fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("[role=dialog] button")].every((one) => one.getBoundingClientRect().height >= 24)));
  await bin(page).getByRole("button", { name: "Put back old" }).click();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  check("and comes back with it", await there(b, "old"));

  await call("PATCH", `/api/rooms/${room}/people/${second}`, { role: "viewer" });
  await b.reload();
  await tree(b).waitFor({ timeout: 60_000 });
  await b.getByRole("button", { name: "More file actions" }).click();
  await b.getByRole("menuitem", { name: "Download as zip" }).waitFor();
  check("a viewer isn't offered it", (await b.getByRole("menuitem", { name: "Deleted files…" }).count()) === 0);
  check("nothing here is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 700));
  await page?.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/deleted-files-failed.png` }).catch(() => {});
} finally {
  if (room) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
