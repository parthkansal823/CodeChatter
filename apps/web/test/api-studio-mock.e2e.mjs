// API Studio's mock server, in an organisation and a room of its own: an example written by two people at once, the server turned on, a page on another site
// reading it, a file imported with its examples, what a viewer and a stricter organisation may do, and turning it off. What it sends, and to whom, is tested at
// the API (apps/api/test/mock-server.e2e.mjs).
//   node test/api-studio-mock.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

import { BASE, check, finish, launch, openApp, sleep, still } from "./browser.mjs";

const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const ok = (promise) => promise.then(() => true, () => false);
/** Somebody's frontend, on a site of its own. */
const shop = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><html lang=en><title>Shop</title><h1>Shop</h1>"));
await new Promise((resolve) => shop.listen(0, "127.0.0.1", resolve));

const SPEC = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Orders", version: "1" },
  servers: [{ url: "https://api.example.com/v1" }],
  paths: {
    "/orders/{orderId}": { get: { summary: "One order", parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }], responses: { 404: { description: "No such order", content: { "application/json": { example: { error: "gone" } } } }, 200: { content: { "application/json": { schema: { type: "object", properties: { state: { type: "string", enum: ["sent", "back"] }, total: { type: "number", example: 12.5 } } } } } } } } },
    "/orders": { post: { summary: "New order", responses: { 201: { content: { "application/json": { example: { id: 9 } } } } } } },
  },
});

const { browser, errors, signIn } = await launch();
let room = null;
let orgId = null;
let page;
let call;
const barriers = [];
const shot = async (who, name, within) => {
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await still(who);
  await who.evaluate(axe);
  const found = await who.evaluate(async (inside) => {
    const { violations } = await window.axe.run({ include: [[inside]] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  }, within).catch((error) => [String(error).slice(0, 200)]);
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  const b = guest.page;
  for (const who of [page, b]) who.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  orgId = (await (await call("POST", "/api/auth/organization/create", { name: "Mock servers", slug: `e2e-mock-${Date.now().toString(36)}` })).json()).id;
  await call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const made = await (await call("POST", "/api/rooms", { name: "Mock server", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  const role = (name) => call("PATCH", `/api/rooms/${room}/people/${second}`, { role: name });
  await role("editor");
  for (const who of [page, b]) {
    await who.goto(`${BASE}/rooms/${room}`);
    await who.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
    await openApp(who, "API");
  }
  const pane = (who) => who.getByRole("region", { name: "Request", exact: true });
  const says = (where, text) => ok(where.getByText(text).first().waitFor({ timeout: 15_000 }));
  const example = (who) => pane(who).getByRole("textbox", { name: "Example body" });
  const mock = (who) => who.getByRole("dialog", { name: "Mock server" });
  const openMock = (who) => who.getByRole("button", { name: /^Mock server/ }).first().click();

  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("One pet");
  await page.getByRole("textbox", { name: "Request name" }).press("Enter");
  await page.getByRole("textbox", { name: "Request URL" }).fill("{{baseUrl}}/pets/{{petId}}");
  await pane(page).getByRole("tab", { name: /^Example/ }).click();
  check("a request says what an example is for", await says(pane(page), /a frontend can be started before its backend/));
  await pane(page).getByRole("button", { name: "Write an example" }).click();
  await example(page).fill('{ "id": {{petId}}, "name": "Rex" }');
  await b.getByRole("treeitem", { name: /One pet/ }).click();
  await pane(b).getByRole("tab", { name: /^Example/ }).click();
  check("the other person has it too", await ok(b.waitForFunction(() => document.querySelector("textarea[aria-label='Example body']")?.value.includes("Rex"))));
  await example(b).evaluate((field) => field.setSelectionRange(field.value.length - 1, field.value.length - 1));
  await Promise.all([example(b).pressSequentially(', "age": 3', { delay: 20 }), example(page).evaluate((field) => field.setSelectionRange(1, 1)).then(() => example(page).pressSequentially(' "by": "us",', { delay: 20 }))]);
  const both = await ok(page.waitForFunction(() => {
    const { value } = document.querySelector("textarea[aria-label='Example body']");
    return value.includes('"by": "us",') && value.includes(', "age": 3');
  }));
  check("both write in it at once", both, await example(page).inputValue());
  await pane(page).getByRole("combobox", { name: "Status" }).fill("999");
  await pane(page).getByRole("combobox", { name: "Status" }).press("Tab");
  const refused = await pane(page).getByRole("combobox", { name: "Status" }).inputValue();
  await pane(page).getByRole("combobox", { name: "Status" }).fill("203");
  await pane(page).getByRole("combobox", { name: "Status" }).press("Tab");
  check("its status is one that a response can have", refused === "200" && (await ok(pane(b).getByRole("tab", { name: "Example 203" }).waitFor())), refused);
  await pane(page).getByText("Other headers").click();
  await pane(page).getByRole("textbox", { name: /Example headers/ }).fill("X-Total-Count: 1\nnot a header");
  await pane(page).getByRole("textbox", { name: /Example headers/ }).press("Tab");
  check("its headers are kept", await says(pane(b), "Other headers (1)"));
  await shot(page, "mock-example", "section[aria-label=Request]");

  await openMock(page);
  const mine = mock(page);
  check("the dialog says what would answer", (await says(mine, "Every request has an example.")) && (await says(mine, "/pets/{{petId}}")));
  await mine.getByRole("switch", { name: "Answer at an address" }).click();
  const address = await mine.getByRole("textbox", { name: "Mock server address" }).inputValue();
  check("turned on, it has an address", new RegExp(`^${BASE}/api/mock/${room}/[0-9a-f]{32}$`).test(address), address);
  await shot(page, "mock-on", "[role=dialog]");
  await page.keyboard.press("Escape");
  check("which others see at once", await ok(b.getByRole("button", { name: "Mock server On" }).waitFor()));

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`http://127.0.0.1:${shop.address().port}/`);
  const get = (path, options) => stranger.evaluate(async ([url, init]) => {
    const response = await fetch(url, init).catch((error) => ({ failed: String(error) }));
    return response.failed ? response : { status: response.status, total: response.headers.get("x-total-count"), text: await response.text() };
  }, [`${address}${path}`, options]);
  const until = async (path, options, right) => {
    let answer;
    for (let i = 0; i < 40; i += 1) {
      answer = await get(path, options);
      if (right(answer)) return answer;
      await sleep(500);
    }
    return answer;
  };
  const pet = await until("/pets/7", undefined, ({ status }) => status === 203);
  check("a frontend on another site reads it, filled in", pet.status === 203 && pet.total === "1" && JSON.parse(pet.text).id === 7 && JSON.parse(pet.text).by === "us" && JSON.parse(pet.text).age === 3, pet);

  // Several examples: an error beside the good answer, one of them sent, and any of them for a call that asks.
  const group = (who) => pane(who).getByRole("group", { name: "Examples" });
  await pane(page).getByRole("button", { name: "Add another" }).click();
  await pane(page).getByRole("textbox", { name: "Example name" }).fill("No such pet");
  await pane(page).getByRole("textbox", { name: "Example name" }).press("Tab");
  check("another example starts as what goes wrong, and the other person has it by its name", (await example(page).inputValue()).includes("Not Found") && (await ok(group(b).getByRole("button", { name: "404 No such pet" }).waitFor())) && (await ok(group(b).getByRole("button", { name: /^203 .*, sent$/ }).waitFor())), await group(b).innerText().catch(String));
  check("and keeps the one they're looking at", (await example(b).inputValue()).includes("Rex"));
  check("it says which one is sent, and how a call gets this one", (await says(pane(page), /The mock server sends “203/)) && (await says(pane(page), /x-mock-response-code: 404/)));
  await shot(page, "mock-examples", "section[aria-label=Request]");
  const missing = await until("/pets/7", { headers: { "x-mock-response-code": "404" } }, ({ status, text }) => status === 404 && /Not Found/.test(text) && !/such example/.test(text));
  check("a frontend elsewhere can ask for it", missing.status === 404 && JSON.parse(missing.text).error === "Not Found" && (await get("/pets/7")).status === 203, missing);
  await pane(page).getByRole("button", { name: "Send this one" }).click();
  check("chosen, it's sent to everyone", (await until("/pets/7", undefined, ({ status }) => status === 404)).status === 404 && (await ok(pane(b).getByRole("tab", { name: "Example 404 +1" }).waitFor())) && (await says(pane(page), "The mock server sends this.")));
  await group(b).getByRole("button", { name: /^203/ }).click();
  await pane(b).getByRole("button", { name: "Send this one" }).click();
  check("and the other person puts the first one back", (await until("/pets/7", undefined, ({ status }) => status === 203)).status === 203);

  const timed = async () => {
    const from = Date.now();
    await get("/pets/7");
    return Date.now() - from;
  };
  await openMock(b);
  await mock(b).getByRole("combobox", { name: "Every answer comes" }).click();
  await b.getByRole("option", { name: "After 1 s" }).click();
  let slow = 0;
  for (let i = 0; i < 20 && slow < 950; i += 1) slow = (await sleep(400), await timed());
  check("every answer can be slow, to see a page's loading state", slow >= 950 && slow < 8_000, slow);
  await openMock(page);
  check("which everyone sees in the dialog", await ok(mine.getByRole("combobox", { name: "Every answer comes" }).filter({ hasText: "After 1 s" }).waitFor()));
  await mine.getByRole("combobox", { name: "Every answer comes" }).click();
  await page.getByRole("option", { name: "At once" }).click();
  await shot(page, "mock-dialog-several", "[role=dialog]");
  for (const who of [page, b]) await who.keyboard.press("Escape");

  // A real server's answers, one for each status. What they say is stood in for.
  let answers = 0;
  await page.route("**/http/send", (route) => {
    const status = [203, 500, 500][answers++] ?? 200;
    return route.fulfill({ json: { ok: true, target: "internet", status, statusText: "", headers: [["Content-Type", "application/json"]], body: JSON.stringify({ from: "the server", answers }), bodyEncoding: "text", size: 30, truncated: false, timing: { firstByteMs: 5, totalMs: 9 } } });
  });
  await pane(page).getByRole("textbox", { name: "Request URL" }).fill("https://api.example.com/pets/7");
  const keep = async () => {
    const came = page.waitForResponse((response) => response.url().endsWith("/http/send"));
    await pane(page).getByRole("button", { name: "Send", exact: true }).click();
    await came;
    await sleep(300);
    await page.getByRole("region", { name: "Response", exact: true }).getByRole("button", { name: "Save example" }).click();
  };
  await keep();
  await keep();
  await keep();
  const kept = await group(page).getByRole("button").allInnerTexts();
  check("a real answer is kept beside the others, one for each status", kept.filter((text) => /^\d/.test(text)).length === 3 && kept.some((text) => /^500\s+Internal Server Error/.test(text)), kept);
  check("and takes the place of the one before it", /"answers":\s*3/.test((await until("/pets/7", { headers: { "x-mock-response-code": "500" } }, ({ text }) => /answers":\s*3/.test(text))).text));
  await page.unroute("**/http/send");
  await group(page).getByRole("button", { name: /^500/ }).click();
  await pane(page).getByRole("button", { name: "Remove example" }).click();
  check("one can be removed", await ok(group(page).getByRole("button", { name: /^500/ }).waitFor({ state: "detached" })));

  await page.getByRole("button", { name: "Import" }).first().click();
  const importing = page.getByRole("dialog");
  await importing.getByRole("textbox").first().fill(SPEC);
  await importing.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("treeitem", { name: /One order/ }).waitFor();
  const order = await until("/orders/3", undefined, ({ status }) => status === 200);
  const post = await get("/orders", { method: "POST", credentials: "include", headers: { "content-type": "application/json", authorization: "Bearer x" }, body: "{}" });
  const lost = await get("/orders/3", { headers: { "x-mock-response-name": "No such order" } });
  check("its errors come along, by the names it gives them", lost.status === 404 && JSON.parse(lost.text).error === "gone", lost);
  check("an imported API's own examples answer too", JSON.parse(order.text).state === "sent" && JSON.parse(order.text).total === 12.5, order);
  check("and a call with a body, a key and cookies gets through", post.status === 201 && JSON.parse(post.text).id === 9, post);

  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request URL" }).fill("{{baseUrl}}/later");
  await openMock(b);
  check("the list has one without an example", await says(mock(b), "3 of 4 requests have an example."));
  await mock(b).getByRole("button", { name: /\/later/ }).click();
  check("and choosing it opens where to write it", await ok(pane(b).getByRole("button", { name: "Write an example" }).waitFor()));

  await role("viewer");
  check("a viewer can look but not write one", await ok(pane(b).getByRole("button", { name: "Write an example" }).waitFor({ state: "detached" })));
  await openMock(b);
  check("nor turn it off", (await mock(b).getByRole("switch", { name: "Answer at an address" }).isDisabled()) && (await mock(b).getByRole("textbox", { name: "Mock server address" }).inputValue()) === address);
  await b.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(800);
  await page.getByRole("button", { name: "Hide panel", exact: true }).click().catch(() => {});
  await openMock(page);
  await mine.getByRole("switch").waitFor();
  await shot(page, "mock-phone-dark", "[role=dialog]");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check("it fits a phone", wide <= 390, wide);
  await mine.getByRole("button", { name: /\/pets\// }).click();
  await example(page).waitFor();
  const tall = (await example(page).evaluate((field) => field.parentElement.closest(".overflow-auto").clientHeight));
  check("and there's room there to write one", tall >= 100, tall);
  await shot(page, "mock-example-phone-dark", "section[aria-label=Request]");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  const view = await (await call("GET", `/api/orgs/${orgId}/policy`)).json();
  await call("PUT", `/api/orgs/${orgId}/policy`, { ...(view.policy ?? view), publicRooms: false });
  check("an organisation that wants nothing public closes it", (await until("/pets/7", undefined, ({ status }) => status === 404)).status === 404);
  await page.reload();
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  if (!(await ok(page.getByRole("button", { name: /^Mock server/ }).first().waitFor({ timeout: 5_000 })))) await openApp(page, "API");
  await openMock(page);
  check("and the dialog says why, without an address", (await says(mine, /organisation doesn't allow anything public/)) && (await mine.getByRole("textbox", { name: "Mock server address" }).count()) === 0);
  await mine.getByRole("switch").click();
  check("one that was on can still be turned off, and then not on again", await ok(page.waitForFunction(() => document.querySelector("[role=dialog] [role=switch]")?.disabled)));
  await page.keyboard.press("Escape");

  let log = [];
  for (let i = 0; i < 20 && !log.some(({ action }) => action === "mock.off"); i += 1) {
    log = (await (await call("GET", `/api/orgs/${orgId}/audit`)).json()).items ?? [];
    await sleep(500);
  }
  check("the organisation's log has who turned it on and off", ["mock.on", "mock.off"].every((action) => log.some((entry) => entry.action === action && entry.actor?.id)), log.map(({ action }) => action));
  check("nothing here is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 700));
  await page?.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/api-studio-mock-failed.png` }).catch(() => {});
} finally {
  if (room && !process.env.KEEP) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  if (orgId) await call("POST", "/api/auth/organization/delete", { organizationId: orgId });
  await browser.close();
  shop.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
