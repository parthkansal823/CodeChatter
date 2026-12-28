/** "Search by meaning" on a PostgreSQL table, in a room of its own: choosing the text to read, how far it is, stopping it and waiting out the room's
 *  AI limit, the closest rows first with a filter, text that changed since, another model's numbers, and what someone who can't change the table, or
 *  can't run code, may do. The real database and API; the model on Ollama's port is a stand-in that knows a few words' meanings.
 *    node test/meaning-search.e2e.mjs        (from apps/web, with the dev stack running, AI_PROVIDER=ollama and Ollama itself not running) */
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { BASE, check, finish, launch, openApp, queryEditor, sleep } from "./browser.mjs";

const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const ok = (promise) => promise.then(() => true, () => false);
const until = async (test, ms = 20_000, every = 150) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) if (await test()) return true;
  return false;
};

const TOPICS = [/late|delay|waiting|parcel|days/gi, /broken|cracked|smash|pieces/gi, /love|great|perfect|happy/gi];
let hold = null;
const read = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", async () => {
    res.setHeader("content-type", "application/json");
    if (!req.url.endsWith("/embeddings")) return res.end(JSON.stringify({ models: [{ name: "nomic-embed-text:latest", model: "nomic-embed-text:latest" }, { name: "stand-in:latest", model: "stand-in:latest" }] }));
    const texts = [JSON.parse(body).input].flat();
    if (hold) await hold;
    read.push(...texts);
    res.end(JSON.stringify({ object: "list", data: texts.map((text, index) => ({ index, embedding: [...TOPICS.map((topic) => (text.match(topic) ?? []).length), 0.1] })), usage: { prompt_tokens: 1, total_tokens: 1 } }));
  });
});
await new Promise((resolve, reject) => {
  model.once("error", () => reject(new Error("Something is on port 11434 (Ollama?). This test puts its own model there: stop it first.")));
  model.listen(11434, resolve);
});
const holding = () => {
  let go;
  hold = new Promise((resolve) => (go = resolve));
  return () => ((hold = null), go());
};

const { browser, errors, signIn } = await launch();
let room = null;
let page;
let call;
const shot = async (name) => process.env.SHOT_DIR && (await sleep(300), page.screenshot({ path: join(process.env.SHOT_DIR, `meaning-${name}.png`) }));
const problems = async (on) => {
  await on.evaluate(AXE);
  const found = await on.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }).then(({ violations }) => violations.map(({ id, nodes }) => `${id}: ${nodes[0].html.slice(0, 160)}`)));
  return found.join(" | ");
};
try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  page.setDefaultTimeout(20_000);
  guest.page.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "Meaning room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  const asRole = (role) => call("PATCH", `/api/rooms/${room}/people/${second}`, { role });
  await asRole("viewer");
  const sql = async (query) => {
    const answer = await (await call("POST", `/api/rooms/${room}/databases/postgres/query`, { query })).json();
    if (answer.error !== null) throw new Error(`${query.slice(0, 60)}: ${JSON.stringify(answer).slice(0, 300)}`);
    return answer.results;
  };
  await call("POST", `/api/rooms/${room}/databases/postgres`);
  if (!(await until(async () => (await (await call("GET", `/api/rooms/${room}/databases`)).json()).find?.(({ kind }) => kind === "postgres")?.state === "running", 120_000, 1_000))) throw new Error("PostgreSQL didn't start.");
  await sql(`create table reviews (id int primary key, customer text, body text, product text);
    insert into reviews values (1, 'Mina', 'My parcel is late and I am still waiting', 'Lamp'), (2, 'Otis', 'It arrived broken, in pieces', 'Vase'), (3, 'Ren', 'I love it, a perfect lamp', 'Lamp'), (4, 'Sol', 'Ten days late, then smashed', 'Vase');
    insert into reviews select n, 'Customer ' || n, 'Nothing to add, number ' || n, 'Lamp' from generate_series(5, 260) n;
    create table prices (id int primary key, amount numeric); insert into prices values (1, 2)`);

  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(page, "Databases");
  await page.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).click();
  const tables = page.getByRole("complementary", { name: "Tables" });
  const open = (name) => tables.getByRole("button", { name, exact: true }).click();
  const reviews = page.getByRole("region", { name: "Rows of reviews" });
  const button = page.getByRole("button", { name: /^(Search by meaning|Reading)/ });
  const names = async () => (await reviews.getByRole("row").allInnerTexts()).slice(1).map((row) => /Mina|Otis|Ren|Sol|Customer \d+/.exec(row)?.[0]);

  // No model that makes embeddings.
  await page.route("**/api/rooms/*/ai/models", async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), embedding: null } }));
  await open("reviews");
  await reviews.getByRole("row").nth(3).waitFor();
  await button.click();
  check("without a model for it, it says what the server needs", await ok(page.getByText("AI_EMBEDDING_MODEL").waitFor()));
  await page.unroute("**/api/rooms/*/ai/models");
  await page.reload();
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  if (!(await ok(reviews.waitFor({ timeout: 5_000 })))) {
    if (!(await ok(page.getByRole("listitem", { name: "PostgreSQL 18" }).waitFor({ timeout: 2_000 })))) await openApp(page, "Databases");
    await page.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).click();
  }
  await open("prices");
  await page.getByRole("region", { name: "Rows of prices" }).getByRole("row").nth(1).waitFor();
  await button.click();
  check("a table without text says so", await ok(page.getByText("This table has no text to read.").waitFor()));
  await page.keyboard.press("Escape");

  // Making it searchable.
  await open("reviews");
  await reviews.getByRole("row").nth(3).waitFor();
  await button.click();
  const prepare = page.getByRole("form", { name: "Make this table searchable by meaning" });
  await prepare.waitFor();
  check("it offers the text that says the most, and names the model", (await prepare.getByRole("combobox", { name: "The text to read" }).innerText()) === "body" && (await prepare.innerText()).includes("nomic-embed-text"));
  await shot("prepare");
  check("choosing it is accessible", (await problems(page)) === "", await problems(page));
  let go = holding();
  await prepare.getByRole("button", { name: "Make it searchable" }).click();
  check("it says that it's reading", await ok(page.getByText("Reading the first rows…").waitFor()));
  go();
  const waited = await ok(page.getByText(/of 260 rows read/).waitFor());
  check("and how far it is, or that it's done", waited || (await ok(page.getByText("Read 260 rows. Search them by meaning.").waitFor())));
  check("every row was read", await ok(page.getByText("Read 260 rows. Search them by meaning.").waitFor()), read.length);

  // Searching.
  const search = page.getByRole("form", { name: "Search by meaning" });
  check("then what to look for can be typed at once", await ok(search.waitFor({ timeout: 5_000 })));
  await search.getByRole("textbox", { name: "What to look for" }).fill("delayed for days");
  await shot("search");
  check("searching is accessible", (await problems(page)) === "", await problems(page));
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("search-dark");
  check("in the dark too", (await problems(page)) === "", await problems(page));
  await page.emulateMedia({ colorScheme: "light" });
  await page.keyboard.press("Enter");
  await reviews.getByRole("columnheader", { name: "closeness" }).waitFor();
  check("the closest rows come first, in other words than were asked", (await names()).slice(0, 2).sort().join() === "Mina,Sol", (await names()).slice(0, 4).join());
  check("and say how close they are", /^\s*(0\.\d+|1\.000)/.test((await reviews.getByRole("row").nth(1).getByRole("cell").nth(1).innerText()).trim()));
  check("their order is how close they are, so there's no sorting, nor a download of all of it", (await reviews.getByRole("columnheader").getByRole("button").count()) === 0 && !(await page.getByRole("link", { name: "Download as CSV" }).isVisible()));
  check("a vector is shown short", (await reviews.getByText(/^\[\d\.\d\d, \d\.\d\d, …\]$/).count()) > 50);
  await shot("found");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("combobox", { name: "Column" }).click();
  await page.getByRole("option", { name: "product" }).click();
  await page.getByRole("combobox", { name: "Condition" }).click();
  await page.getByRole("option", { name: "is", exact: true }).click();
  await page.getByRole("textbox", { name: "Value" }).fill("Vase");
  await page.getByRole("button", { name: "Add filter" }).click();
  check("a filter goes with it", await until(async () => (await names()).join() === "Sol,Otis"), (await names()).slice(0, 5).join());
  await page.getByRole("button", { name: "Open as a query" }).click();
  await sleep(500);
  check("the search opens as SQL", /<=>[\s\S]*"product" = 'Vase'/.test(await queryEditor(page).read()));
  await page.getByRole("tab", { name: "Rows" }).click();
  await page.getByRole("button", { name: "Remove the filter on product" }).click();
  await until(async () => (await names()).length > 50);

  // A row that changes.
  const mina = (await names()).indexOf("Mina") + 1;
  await reviews.getByRole("button", { name: `Edit row ${mina}`, exact: true }).click();
  const form = page.getByRole("dialog");
  const fields = await form.getByRole("textbox").evaluateAll((all) => all.map((one) => one.labels[0].textContent));
  check("a row is edited without what isn't its own", fields.join() === "id,customer,body,product", fields.join());
  await form.getByRole("textbox", { name: /^body/ }).fill("Cracked, broken, smashed to pieces");
  await form.getByRole("button", { name: "Save" }).click();
  check("changed text waits to be read, and isn't found by what it said", (await ok(page.getByText("1 row not read yet.").waitFor())) && !(await names()).includes("Mina"));
  await page.getByRole("button", { name: "Read it", exact: true }).click();
  await ok(page.getByText("1 row not read yet.").waitFor({ state: "detached" }));
  await button.click();
  await search.getByRole("textbox", { name: "What to look for" }).fill("in pieces");
  await search.getByRole("button", { name: "Search" }).click();
  check("and is found by what it says now", await until(async () => (await names()).slice(0, 2).sort().join() === "Mina,Otis"), (await names()).slice(0, 3).join());

  // Another model's numbers.
  await sql(`comment on column reviews.body_embedding is 'Meaning of "body", by old-model. Kept by CodeChatter.'`);
  await page.getByRole("button", { name: "Refresh the rows" }).click();
  check("numbers from another model aren't compared", await ok(page.getByRole("alert").getByText(/read with old-model/).waitFor()));
  read.length = 0;
  await page.getByRole("button", { name: "Read the rows again" }).click();
  check("one button reads them all again", (await until(async () => (await names()).slice(0, 2).sort().join() === "Mina,Otis", 30_000)) && read.filter((text) => text.startsWith("search_document")).length > 260, read.length);
  await page.getByRole("button", { name: "Stop searching by meaning" }).click();
  check("the X goes back to the table as it was", (await until(async () => (await names())[0] === "Mina" && (await names())[1] === "Otis" && (await names())[2] === "Ren")) && (await reviews.getByRole("columnheader", { name: "closeness" }).count()) === 0);

  // A second column: waiting out the room's limit, and stopping.
  let limited = 1;
  await page.route("**/api/rooms/*/databases/postgres/meaning", (route) => (limited-- > 0 ? route.fulfill({ json: { column: "customer_embedding", done: 0, left: null, wait: 3 } }) : route.continue()));
  await button.click();
  await search.getByRole("button", { name: "Read another column" }).click();
  await prepare.getByRole("combobox", { name: "The text to read" }).click();
  await page.getByRole("option", { name: "customer" }).click();
  go = holding();
  await prepare.getByRole("button", { name: "Make it searchable" }).click();
  check("the room's AI limit is waited out, and it says for how long", await ok(page.getByText(/used its AI requests for now\. It goes on in \d seconds/).waitFor()));
  await shot("waiting");
  await page.getByText("Reading the first rows…").waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  check("it can be stopped", await ok(button.filter({ hasText: "Search by meaning" }).waitFor()));
  go();
  await page.unroute("**/api/rooms/*/databases/postgres/meaning");
  await page.keyboard.press("Escape");

  // On a phone.
  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(400);
  await button.click();
  await search.waitFor();
  const box = await search.boundingBox();
  check("on a phone it fits", box.x >= 0 && box.x + box.width <= 390 && (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), JSON.stringify(box));
  await shot("phone");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Someone else.
  const other = guest.page;
  const theirs = other.getByRole("region", { name: "Rows of reviews" });
  const theirButton = other.getByRole("button", { name: "Search by meaning" });
  const enter = async () => {
    await other.goto(`${BASE}/rooms/${room}`);
    await other.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
    await openApp(other, "Databases");
    await other.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).click();
    await other.getByRole("complementary", { name: "Tables" }).getByRole("button", { name: "reviews", exact: true }).click();
    await theirs.getByRole("row").nth(3).waitFor();
  };
  await enter();
  check("a viewer isn't offered it, and the server agrees", (await theirButton.count()) === 0 && (await asker(guest.context)("POST", `/api/rooms/${room}/databases/postgres/nearest`, { name: "reviews", near: { column: "body_embedding", text: "late" } })).status() === 403);
  await asRole("runner");
  await enter();
  await theirButton.click();
  const theirSearch = other.getByRole("form", { name: "Search by meaning" });
  await theirSearch.getByRole("textbox", { name: "What to look for" }).fill("delayed for days");
  const offered = await other.getByRole("button", { name: "Read another column" }).count();
  await theirSearch.getByRole("button", { name: "Search" }).click();
  check("someone who may run code can search, not add a column", offered === 0 && (await ok(theirs.getByRole("columnheader", { name: "closeness" }).waitFor())) && (await asker(guest.context)("POST", `/api/rooms/${room}/databases/postgres/meaning`, { name: "reviews", column: "customer" })).status() === 403);
} catch (error) {
  if (process.env.SHOT_DIR) await page?.screenshot({ path: join(process.env.SHOT_DIR, "meaning-failed.png") }).catch(() => {});
  throw error;
} finally {
  hold = null;
  if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  await browser.close();
  model.close();
  model.closeAllConnections();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
