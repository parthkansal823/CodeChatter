/**
 * A person's status, in two browsers: Busy with a message and an end, seen at once on the title
 * bar's avatar and in People, ending by itself; Do not disturb stopping pop-ups while the bell
 * still counts; Away after fifteen minutes without a key or the pointer; Do not disturb on a
 * schedule, beginning and ending by itself. Both people are back to Available, with no
 * schedule, at the end, whatever happens. Run from apps/web with the dev stack up:
 *
 *   node test/status.e2e.mjs
 */
import { BASE, check, finish, launch } from "./browser.mjs";

const { browser, errors, signIn } = await launch();
const people = [];
const ok = (promise) => promise.then(() => true, () => false);
const set = ({ context }, data) => context.request.put(`${BASE}/api/me/status`, { data, headers: { origin: BASE } });
const clear = async (who) => {
  await who.context.request.put(`${BASE}/api/me/quiet-hours`, { data: { times: [], zone: "UTC" }, headers: { origin: BASE } });
  await set(who, { kind: "available" });
};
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

  await set(one, { kind: "available" });
  await gone(two.page, one, "away");

  // One has the chat open instead, and two's page was opened anew.
  for (const { page } of people) {
    if (await page.getByRole("button", { name: "Set your status" }).isVisible()) continue;
    await page.getByTitle("Who's here").click();
    await page.getByRole("button", { name: "Set your status" }).waitFor({ timeout: 10_000 });
  }

  // On a schedule, set by one person and seen by another whose clock is moved on. Each browser's time is that of this computer.
  const theirNow = () => two.page.evaluate(() => Date.now());
  const clock = (ms) => { const at = new Date(ms); return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`; };
  const schedule = one.page.getByRole("dialog", { name: "Do not disturb on a schedule" });
  const setTimes = async (from, to) => {
    await one.page.getByRole("button", { name: "Set your status" }).click();
    await chooser(one.page).getByRole("button", { name: /^(Set times|Change)$/ }).click();
    await schedule.getByLabel("From", { exact: true }).fill(clock(from));
    await schedule.getByLabel("to", { exact: true }).fill(clock(to));
    if (process.env.SHOT_DIR) await one.page.screenshot({ path: `${process.env.SHOT_DIR}/status-schedule.png` });
    await schedule.getByRole("button", { name: "Save schedule" }).click();
    await chooser(one.page).waitFor();
  };
  const start = await theirNow();
  await setTimes(start + 30 * 60_000, start + 90 * 60_000);
  check("the schedule is under the status, in words", await ok(chooser(one.page).getByText(/^Every day, \d+:\d\d [AP]M to \d+:\d\d [AP]M$/).waitFor({ timeout: 10_000 })));
  await one.page.keyboard.press("Escape");
  await two.page.waitForTimeout(1000);
  check("before its time nobody sees anything", (await mark(two.page, one, "dnd").count()) === 0);
  await two.page.clock.fastForward("31:00");
  check("it begins by itself, with nobody doing anything", await seen(two.page, one, "dnd"));
  check("and says until when", await ok(two.page.getByTitle(/^Do not disturb, until \S.+/).first().waitFor({ timeout: 5000 })));
  await two.page.clock.fastForward("01:01:00");
  check("and ends by itself", await gone(two.page, one, "dnd"));

  const real = Date.now();
  await setTimes(real - 60 * 60_000, real + 60 * 60_000);
  await one.page.keyboard.press("Escape");
  check("at a quiet time their own is Do not disturb too", await seen(one.page, one, "dnd"));
  await one.page.getByRole("button", { name: "Set your status" }).click();
  check("and the dialog says it's the schedule", await ok(chooser(one.page).getByText(/one of the times in your schedule/).waitFor({ timeout: 5000 })) && (await chooser(one.page).getByRole("radio", { name: "Do not disturb" }).isChecked()));
  if (process.env.SHOT_DIR) {
    await one.page.waitForTimeout(400);
    await one.page.screenshot({ path: `${process.env.SHOT_DIR}/status-quiet.png` });
    await one.page.evaluate(() => document.documentElement.classList.add("dark"));
    await one.page.waitForTimeout(600);
    await one.page.screenshot({ path: `${process.env.SHOT_DIR}/status-quiet-dark.png` });
    await one.page.evaluate(() => document.documentElement.classList.remove("dark"));
  }
  await chooser(one.page).getByRole("button", { name: "Clear status" }).click();
  await chooser(one.page).waitFor({ state: "hidden" });
  check("clearing it makes them reachable until the next one", await gone(one.page, one, "dnd"));

  await one.page.getByRole("button", { name: "Set your status" }).click();
  await chooser(one.page).getByRole("button", { name: "Change", exact: true }).click();
  await schedule.getByRole("toolbar", { name: "Days it begins on" }).getByRole("button", { name: "Monday" }).click();
  await schedule.getByRole("button", { name: "Add other times" }).click();
  const second = schedule.getByRole("group", { name: "Times 2", exact: true });
  check("other times start as a whole weekend", (await second.getByRole("checkbox", { name: "All day" }).isChecked()) && (await second.getByRole("button", { name: "Sunday" }).getAttribute("aria-pressed")) === "true");
  for (const day of ["Saturday", "Sunday"]) await second.getByRole("button", { name: day }).click();
  await schedule.getByRole("button", { name: "Save schedule" }).click();
  check("times without a day aren't saved, and it says why", await ok(schedule.getByRole("alert").getByText("Choose at least one day.").waitFor({ timeout: 5000 })));
  await schedule.getByRole("button", { name: "Turn off" }).click();
  check("and it can be turned off", await ok(chooser(one.page).getByText(/^Off\./).waitFor({ timeout: 10_000 })));
  await one.page.keyboard.press("Escape");

  await one.page.goto(`${BASE}/dashboard`);
  await one.page.getByRole("button", { name: new RegExp(one.name) }).last().click();
  await one.page.getByRole("menuitem", { name: "Set your status" }).click();
  check("it's in the menu outside a room too", await ok(chooser(one.page).waitFor({ timeout: 10_000 })));
  await one.page.setViewportSize({ width: 390, height: 844 });
  check("and fits a phone", await one.page.evaluate(() => document.documentElement.scrollWidth <= 390));
  await chooser(one.page).getByRole("button", { name: "Set times" }).click();
  await schedule.getByRole("button", { name: "Add other times" }).click();
  check("the schedule fits one too", await schedule.evaluate((box) => box.scrollWidth <= box.clientWidth && box.getBoundingClientRect().width <= innerWidth && document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOT_DIR) {
    await one.page.waitForTimeout(400);
    await one.page.screenshot({ path: `${process.env.SHOT_DIR}/status-schedule-phone.png` });
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("ran to the end", false, error.message);
  for (const { email, page } of people) if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/status-${email.slice(0, 5)}.png` }).catch(() => {});
} finally {
  for (const each of people) await clear(each).catch(() => {});
  await browser.close();
}
finish();
