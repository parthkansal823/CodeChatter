/**
 * A person's status, in two browsers: Busy with a message and an end, seen at once on the title
 * bar's avatar and in People, ending by itself; Do not disturb stopping pop-ups while the bell
 * still counts; Away after fifteen minutes without a key or the pointer. Both people are back
 * to Available at the end, whatever happens. Run from apps/web with the dev stack up:
 *
 *   node test/status.e2e.mjs
 */
import { BASE, check, finish, launch } from "./browser.mjs";

const { browser, errors, signIn } = await launch();
const people = [];
const ok = (promise) => promise.then(() => true, () => false);
const set = ({ context }, data) => context.request.put(`${BASE}/api/me/status`, { data, headers: { origin: BASE } });
const clear = (who) => set(who, { kind: "available" });
async function person(email) {
  const { context, page } = await signIn(email);
  const me = { email, context, page, name: (await (await context.request.get(`${BASE}/api/me`)).json()).user.name };
  people.push(me);
  await clear(me);
  return me;
}

const chooser = (page) => page.getByRole("dialog", { name: "Your status" });
async function choose(page, kind, { message, end } = {}) {
  await page.getByRole("button", { name: "Set your status" }).click();
  const dialog = chooser(page);
  await dialog.getByRole("radio", { name: kind }).click();
  if (message !== undefined) await dialog.getByLabel("Message (optional)").fill(message);
  if (end) {
    await dialog.getByRole("combobox", { name: "For how long" }).click();
    await page.getByRole("option", { name: end, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.waitFor({ state: "hidden" });
}
/** A status's mark on someone's avatar in the title bar. */
const mark = (page, { name }, kind) => page.locator("header").locator(`span[title^="${name}"]`).locator(`[data-status="${kind}"]`).first();
const seen = (page, who, kind) => ok(mark(page, who, kind).waitFor({ timeout: 15_000 }));
const gone = (page, who, kind) => ok(mark(page, who, kind).waitFor({ state: "detached", timeout: 15_000 }));

try {
  const one = await person("test1@codechatter.local");
  const two = await person("test2@codechatter.local");
  // Two's clock can be moved on. It has to be there before the page's own code is.
  await two.page.clock.install();
  await two.page.reload();
  await two.page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await two.page.locator("header").locator(`span[title^="${one.name}"]`).first().waitFor({ timeout: 30_000 });
  check("someone who's available has no mark", (await two.page.locator("header [data-status]").count()) === 0);
  for (const { page } of people) {
    await page.getByTitle("Who's here").click();
    await page.getByText("People here").waitFor();
  }

  await choose(one.page, "Busy", { message: "In a review 🔍", end: "1 hour" });
  check("Busy is on their avatar at once", await seen(two.page, one, "busy"));
  check("and in words in People, with its end", await ok(two.page.getByTitle(/^Busy: In a review 🔍, until \S.+/).first().waitFor({ timeout: 5000 })));
  check("they see it on their own", await seen(one.page, one, "busy"));

  await two.page.clock.fastForward("01:01:00");
  check("it ends by itself an hour later", await gone(two.page, one, "busy"));
  check("and hasn't for someone whose hour isn't up", (await mark(one.page, one, "busy").count()) === 1);
  check("an hour without a key or the pointer is Away", await seen(one.page, two, "away"));
  await two.page.mouse.move(300, 300);
  await two.page.mouse.move(340, 320);
  check("and moving the pointer ends that", await gone(one.page, two, "away"));

  await one.page.getByRole("button", { name: "Set your status" }).click();
  const dialog = chooser(one.page);
  check("the dialog opens with what's set", (await dialog.getByLabel("Message (optional)").inputValue()) === "In a review 🔍" && (await dialog.getByRole("radio", { name: "Busy" }).isChecked()));
  await dialog.getByLabel("Message (optional)").fill("🔍".repeat(80));
  check("eighty emoji are eighty characters", await dialog.getByRole("button", { name: "Save" }).isEnabled());
  await dialog.getByLabel("Message (optional)").fill("x".repeat(81));
  check("one too many can't be saved", await dialog.getByRole("button", { name: "Save" }).isDisabled());
  await dialog.getByRole("button", { name: "Clear status" }).click();
  await dialog.waitFor({ state: "hidden" });
  check("cleared", await gone(one.page, one, "busy"));

  await choose(two.page, "Do not disturb");
  check("Do not disturb is seen", await seen(one.page, two, "dnd"));
  const unread = () => two.page.getByRole("button", { name: /^Notifications/ }).first().getAttribute("aria-label").then((label) => Number(/(\d+) unread/.exec(label)?.[1] ?? 0));
  const popUp = two.page.locator("[data-sonner-toast]").filter({ hasText: "mentioned you" });
  await one.page.locator("header").getByRole("group", { name: "Side panel", exact: true }).getByRole("button", { name: /^Chat(?:,|$)/ }).click();
  const mention = async (text) => {
    const box = one.page.getByRole("textbox", { name: "Message", exact: true });
    await box.fill(`@${two.name} ${text}`);
    await box.press("Enter");
  };
  const before = await unread();
  await mention("quiet, please");
  let after = before;
  for (let tries = 0; tries < 60 && after <= before; tries++) {
    await one.page.waitForTimeout(250);
    after = await unread();
  }
  check("a mention still counts on the bell", after > before, `${before} -> ${after}`);
  check("with nothing popping up", (await popUp.count()) === 0);
  await choose(two.page, "Available");
  await mention("now it's fine");
  check("and it pops up again afterwards", await ok(popUp.first().waitFor({ timeout: 15_000 })));
  await two.context.request.post(`${BASE}/api/me/notifications/read`, { data: { all: true }, headers: { origin: BASE } });

  // A page being opened reads the list, and a change overtakes the answer on its way.
  let hold;
  const held = new Promise((resolve) => { hold = resolve; });
  let read;
  const wasRead = new Promise((resolve) => { read = resolve; });
  await two.page.route("**/api/me/statuses", async (route) => {
    const response = await route.fetch();
    read();
    await held;
    await route.fulfill({ response }).catch(() => {});
  }, { times: 1 });
  await two.page.reload();
  await wasRead;
  await two.page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await set(one, { kind: "away", message: "Lunch" });
  await two.page.waitForTimeout(500);
  hold();
  await two.page.waitForTimeout(1000);
  check("a change isn't lost while a page is opening", await seen(two.page, one, "away"));

  await one.page.goto(`${BASE}/dashboard`);
  await one.page.getByRole("button", { name: new RegExp(one.name) }).last().click();
  await one.page.getByRole("menuitem", { name: "Set your status" }).click();
  check("it's in the menu outside a room too", await ok(chooser(one.page).waitFor({ timeout: 10_000 })));
  await one.page.setViewportSize({ width: 390, height: 844 });
  check("and fits a phone", await one.page.evaluate(() => document.documentElement.scrollWidth <= 390));
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("ran to the end", false, error.message);
  for (const { email, page } of people) if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/status-${email.slice(0, 5)}.png` }).catch(() => {});
} finally {
  for (const each of people) await clear(each).catch(() => {});
  await browser.close();
}
finish();
