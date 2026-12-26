/** The Usage page: a real Run counted and shown, then the charts, the table, the CSV and the month's AI budget and sandbox hours with a busy month stood in for the API's answer. A disposable organisation and room. */
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, PASSWORD, check, finish, launch, sleep } from "./browser.mjs";

const stamp = Date.now().toString(36);
let browser;
let errors = [];
let orgId = null;
let room = null;
let page;
let call;

/** A month with a quiet day, a busy one, and the budget nearly gone. */
function busy() {
  const days = Array.from({ length: 30 }, (_, i) => {
    const runs = i === 4 ? 0 : 5 + ((i * 7) % 23);
    return { day: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), people: runs ? 1 + (i % 6) : 0, runs, runSeconds: runs * 3, sandboxSeconds: runs * 600, aiRequests: runs * 2, aiTokens: i === 20 ? 84_000 : runs * 1_300 };
  });
  const sum = (key) => days.reduce((total, day) => total + day[key], 0);
  const of = (id, name, share) => ({ id, name, runs: Math.round(sum("runs") * share), runSeconds: 10, sandboxSeconds: 5400, aiRequests: 40, aiTokens: Math.round(sum("aiTokens") * share) });
  return {
    days,
    totals: { runs: sum("runs"), runSeconds: sum("runSeconds"), sandboxSeconds: sum("sandboxSeconds"), aiRequests: sum("aiRequests"), aiTokens: sum("aiTokens"), people: 9, rooms: 4 },
    rooms: [of("AAAAAA", "Payments service with a rather long name that has to be cut", 0.6), of("BBBBBB", null, 0.4)],
    people: [of("u1", "Asha", 0.7), of(null, null, 0.3)],
    estimated: true,
    month: { aiTokens: 1_700_000, budget: 2_000_000, sandboxSeconds: 203 * 3600 + 900, sandboxHours: 200, resetsAt: "2026-12-01T00:00:00.000Z" },
  };
}

try {
  ({ browser, errors } = await launch());
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  await context.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email: "test1@codechatter.local", password: PASSWORD } });
  call = async (method, path, data) => {
    const response = await context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined && { data }) });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  orgId = (await call("POST", "/api/auth/organization/create", { name: `Usage team ${stamp}`, slug: `e2e-usage-${stamp}` })).body.id;
  await call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  room = (await call("POST", "/api/rooms", { name: "Usage room", description: "", templateId: "python", visibility: "private", joinPolicy: "invite" })).body.id;
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));

  await page.goto(`${BASE}/settings/usage`);
  await page.getByText("Nothing was run and the AI wasn't used in these days.", { exact: false }).waitFor();
  check("a new organisation has nothing to show, and says so", await page.getByText("0 AI tokens so far this month, with no monthly budget.", { exact: false }).isVisible());
  check("nor its sandboxes, which have no limit either", await page.getByText("0 s of sandboxes so far this month, with no monthly limit.", { exact: false }).isVisible());

  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("button", { name: /^Run/ }).first().waitFor({ timeout: 60_000 });
  await page.locator(".monaco-editor").first().waitFor({ timeout: 60_000 });
  await page.getByRole("treeitem", { name: /\.py$/ }).first().click();
  await sleep(500);
  await page.getByRole("button", { name: /^Run/ }).first().click();
  let used = null;
  for (let i = 0; i < 40; i++) {
    used = (await call("GET", `/api/orgs/${orgId}/usage?days=7`)).body;
    if (used?.totals.runs > 0) break;
    await sleep(1000);
  }
  check("a Run is counted, to its room and the person", used?.totals.runs === 1 && used.rooms[0]?.id === room && used.people[0]?.name === "test1", JSON.stringify(used?.totals));
  await page.goto(`${BASE}/settings/usage`);
  await page.getByRole("table", { name: "Rooms using the most" }).getByRole("link", { name: "Usage room" }).waitFor();
  check("and shown on the page", true);

  const answer = busy();
  await page.route("**/usage?days=*", (route) => route.fulfill({ json: answer }));
  await page.reload();
  const runs = page.getByRole("group", { name: /^Runs a day/ });
  await runs.waitFor();
  check("the busiest day's column is the tallest, and a quiet day has none", await runs.evaluate((chart) => {
    const heights = [...chart.querySelectorAll("[data-day]")].map((band) => band.firstElementChild?.getBoundingClientRect().height ?? 0);
    return heights.length === 30 && heights[4] === 0 && Math.max(...heights) <= chart.getBoundingClientRect().height;
  }));
  await runs.locator("[data-day]").nth(1).hover();
  check("a day is read out under the pointer", await page.getByText("12 runs on", { exact: false }).isVisible());
  await runs.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  const said = `${answer.days[28].runs} runs`;
  check("and with the arrow keys", await page.getByText(`${said} on`, { exact: false }).isVisible(), said);
  await page.getByRole("button", { name: "Show the days as a table" }).click();
  check("the days are in a table too, without the quiet one", (await page.getByRole("table", { name: "Usage by day" }).getByRole("row").count()) === 30);
  check("how long sandboxes were up: in all, by day and by room, and not by person", (await page.getByText("Sandboxes up").count()) === 2 && (await page.getByRole("table", { name: "Rooms using the most" }).getByText("1.5 h").count()) === 2 && (await page.getByRole("table", { name: "People using the most" }).getByText("Sandbox up").count()) === 0);
  check("the budget says it's nearly used up", (await page.getByRole("meter", { name: "AI tokens used of the month's budget" }).getAttribute("aria-valuenow")) === "1700000" && (await page.getByText("Nearly used up.", { exact: false }).isVisible()));
  check("and the sandbox hours that they're all used", (await page.getByRole("meter", { name: "Sandbox hours used of the month's limit" }).getAttribute("aria-valuenow")) === "200" && (await page.getByText("203.3 h of 200 h").isVisible()) && (await page.getByText("The hours are used up, so sandboxes that have stopped can't start until", { exact: false }).isVisible()));
  check("code's calls and a deleted room have names", (await page.getByText("Code and automations").isVisible()) && (await page.getByText("BBBBBB (deleted)").isVisible()));
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download as CSV" }).click()]);
  const csv = (await readFile(await download.path(), "utf8")).split("\r\n");
  check("the CSV has every day", csv.length === 31 && csv[0].startsWith("day_utc,people,runs") && csv[0].endsWith(",sandbox_seconds") && csv[1].startsWith("2026-11-01,"), download.suggestedFilename());
  await page.getByRole("button", { name: "Hide the days as a table" }).click();
  for (const [width, scheme] of [[1440, "light"], [390, "dark"]]) {
    await page.setViewportSize({ width, height: 1100 });
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(300);
    check(`the page fits ${width}px`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    await page.screenshot({ path: join(tmpdir(), `usage-${width}-${scheme}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1100 });

  await page.goto(`${BASE}/settings/policies`);
  const budget = page.getByLabel("AI tokens a month");
  await budget.fill("lots");
  check("the budget has to be a number", await page.getByText("Write a whole number, such as 2,000,000.").isVisible());
  await budget.fill("2,000,000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Policies saved").waitFor();
  check("and is saved", (await call("GET", `/api/orgs/${orgId}/policy`)).body.policy.aiMonthlyTokens === 2_000_000 && (await budget.inputValue()) === "2,000,000");
  const hours = page.getByLabel("Sandbox hours a month");
  await hours.fill("0");
  await page.getByRole("button", { name: "Save changes" }).click();
  check("sandbox hours have to be at least one", await page.getByText("Set at least 1 hour of sandboxes, or leave it empty for no limit.").isVisible());
  await hours.fill("a lot");
  check("and a number", (await page.getByText("Write a whole number, such as 200.").isVisible()) && (await page.getByRole("button", { name: "Save changes" }).isDisabled()));
  await hours.fill("1,500");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "Save changes" && button.disabled));
  const both = (await call("GET", `/api/orgs/${orgId}/policy`)).body.policy;
  check("and are saved, beside the AI's budget", both.sandboxMonthlyHours === 1_500 && both.aiMonthlyTokens === 2_000_000 && (await hours.inputValue()) === "1,500", JSON.stringify(both));
  for (const [width, scheme] of [[1440, "light"], [390, "dark"]]) {
    await page.setViewportSize({ width, height: 1100 });
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(300);
    check(`the policies fit ${width}px`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    await page.screenshot({ path: join(tmpdir(), `policies-${width}-${scheme}.png`), fullPage: true });
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("ran to the end", false, error.message);
  await page?.screenshot({ path: join(tmpdir(), "usage-failure.png") }).catch(() => {});
} finally {
  // The room first, so its sandbox goes with it.
  if (room) await call("DELETE", `/api/rooms/${room}`);
  if (orgId) check("the organisation is removed", (await call("POST", "/api/auth/organization/delete", { organizationId: orgId })).status === 200);
  await browser?.close();
}
finish();
