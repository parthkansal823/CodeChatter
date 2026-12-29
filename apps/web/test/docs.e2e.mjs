// Docs, two people: a page made by one shows up live for the other, #tags
// filter the page list, a comment on selected text reaches everyone, version
// history opens, the calendar opens today's note, and the search puts the page
// you came from first.
//   node test/docs.e2e.mjs        (from apps/web, with the dev stack running)
import { check, finish, launch, openApp, sleep } from "./browser.mjs";

const stamp = Date.now().toString(36);
const title = `Release plan ${stamp}`;
const tag = `launch${stamp}`;
const { browser, errors, signIn } = await launch();
const a = (await signIn("test1@codechatter.local")).page;
const b = (await signIn("test2@codechatter.local")).page;
for (const page of [a, b]) {
  await openApp(page, "Docs");
  await page.getByRole("complementary", { name: "Pages" }).waitFor({ timeout: 30_000 });
}

/** A page to the trash and then deleted forever, from the page list. */
async function removePage(page, name) {
  try {
    const row = page.getByRole("navigation", { name: "Page list" }).getByRole("treeitem").filter({ hasText: name }).first();
    await row.hover();
    await page.getByRole("button", { name: `More actions for ${name}`, exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    const trash = page.getByRole("list", { name: "Trash" });
    if (!(await trash.isVisible().catch(() => false))) await page.getByRole("button", { name: /^Trash/ }).click();
    await trash.getByRole("button", { name: `Delete ${name} forever`, exact: true }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete forever" }).click();
    await trash.getByRole("button", { name: `Delete ${name} forever`, exact: true }).first().waitFor({ state: "detached", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

// test1 makes a page.
await a.getByRole("button", { name: "New page" }).first().click();
await a.getByRole("menuitem", { name: /Empty page/ }).click();
const titleBox = a.getByRole("textbox", { name: "Page title" });
await titleBox.waitFor();
await titleBox.fill(title);
await titleBox.press("Enter");
await a.keyboard.type(`Ship it on Friday. #${tag} `);
await sleep(1500);

// test2 sees it appear and opens it.
const listed = b.getByRole("navigation", { name: "Page list" }).getByText(title, { exact: true });
const appeared = await listed.waitFor({ timeout: 15_000 }).then(() => true, () => false);
check("pageAppearsForOthers", appeared);
if (appeared) await listed.click();
const content = b.locator(".cc-doc-content");
const synced = await content.getByText("Ship it on Friday.").waitFor({ timeout: 15_000 }).then(() => true, () => false);
check("contentSyncsLive", synced);

// Ctrl+clicking the #tag (a plain click places the caret) filters the page list.
await a.locator(".cc-doc-content").getByText(`#${tag}`).click({ modifiers: ["Control"] });
const tagged = a.getByRole("region", { name: `Tagged #${tag}` });
check("tagFiltersPageList", await tagged.getByText(title).waitFor({ timeout: 5_000 }).then(() => true, () => false));

// A comment on selected text: test1 writes it, test2 sees the count.
await a.locator(".cc-doc-content p").first().click({ position: { x: 4, y: 8 } });
await a.keyboard.press("Home");
for (let i = 0; i < "Ship it".length; i++) await a.keyboard.press("Shift+ArrowRight");
await a.getByRole("toolbar", { name: "Text formatting" }).getByRole("button", { name: "Comment", exact: true }).click();
const box = a.getByRole("textbox", { name: "Add a comment" });
await box.fill("Friday is tight, maybe Monday?");
await box.press("Enter");
const counted = await b.getByRole("button", { name: "Comments, 1 open" }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
check("commentReachesOthers", counted);

// Version history opens beside the page.
await a.getByRole("button", { name: "Version history" }).click();
check("historyOpens", await a.getByRole("complementary", { name: "Version history" }).waitFor({ timeout: 5_000 }).then(() => true, () => false));
await a.getByRole("button", { name: "Close version history" }).click();

// The calendar opens (or starts) today's note.
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
await a.getByRole("button", { name: "Pick a day" }).click();
await a.getByRole("button", { name: new RegExp(`^${today}`) }).click();
check("calendarOpensTodaysNote", (await titleBox.inputValue().catch(() => "")) === today, await titleBox.inputValue().catch(() => "no title"));

// The search has the page you came from first, before anything's typed: Enter goes back to it. Typed, it's one list again.
await a.getByRole("button", { name: /^Search pages/ }).click();
const search = a.getByRole("dialog", { name: "Search pages" });
const recent = search.getByRole("group", { name: "Recent" });
check("theSearchHasThePageYouCameFromFirst", (await recent.waitFor({ timeout: 5_000 }).then(() => true, () => false)) && (await recent.getByRole("option").first().innerText()).startsWith(title), await search.innerText());
check("andNotTheOneYouAreOn", !(await recent.innerText()).includes(today) && (await search.getByRole("option", { name: today }).count()) === 1);
if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/recent-pages.png` });
await a.keyboard.type(title.slice(0, 7));
check("typedItsOneList", (await recent.waitFor({ state: "detached", timeout: 5_000 }).then(() => true, () => false)) && (await search.getByRole("option", { name: title }).count()) === 1);
for (let i = 0; i < 7; i++) await a.keyboard.press("Backspace");
await recent.waitFor({ timeout: 5_000 }).catch(() => {});
await a.keyboard.press("Enter");
check("enterGoesBackToIt", await a.waitForFunction((wanted) => document.querySelector('[aria-label="Page title"]')?.value === wanted, title, { timeout: 5_000 }).then(() => true, () => false));

// The graph shows the pages as nodes you can open.
await a.getByRole("button", { name: "Graph", exact: true }).click();
const graph = a.getByRole("img", { name: "Graph of pages and the files they link to" }).or(a.locator('svg[aria-label="Graph of pages and the files they link to"]'));
const shown = await graph.first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
check("graphShowsPages", shown && (await a.getByRole("button", { name: `Open page ${title}` }).count()) === 1);

await a.screenshot({ path: process.env.SHOT ?? `${process.env.TEMP ?? "/tmp"}/docs.png` });

// The page it made goes: to the trash, then deleted forever, so E2ETST doesn't fill with them.
check("itsPageIsRemoved", await removePage(a, title));
await browser.close();
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
