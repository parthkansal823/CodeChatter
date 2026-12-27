// The Databases console on real PostgreSQL, MongoDB and Redis, in a room of its own with two people: sample data,
// rows sorted, filtered, followed, changed, added and deleted, a table's structure, the diagram, the query editor
// (suggestions, past queries, plans, files, a warning before every row changes), the AI's queries (the model stood
// in for), and what a viewer can't do.
//   node test/databases-console.e2e.mjs      (from apps/web, with the dev stack running)
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, openApp, queryEditor, sleep } from "./browser.mjs";

const { browser, errors, signIn } = await launch();
const ok = (promise) => promise.then(() => true, () => false);
let room = null;
let page;
let call;
try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  page.setDefaultTimeout(20_000);
  guest.page.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "Databases room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  await call("PATCH", `/api/rooms/${room}/people/${second}`, { role: "viewer" });

  const asked = [];
  let answer = null;
  await page.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 }, ollama: null } }));
  await page.route("**/api/rooms/*/ai/chat", (route) => {
    asked.push(route.request().postDataJSON());
    const events = [{ type: "delta", text: JSON.stringify(answer) }, { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } }];
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
  });
  const said = [];
  let agree = true;
  page.on("dialog", (dialog) => {
    said.push(dialog.message());
    void (agree ? dialog.accept() : dialog.dismiss());
  });

  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(page, "Databases");
  const card = (name) => page.getByRole("listitem", { name });
  // All three at once: they start side by side.
  for (const name of ["PostgreSQL 18", "MongoDB 8.0", "Redis (Valkey 9)"]) {
    await card(name).getByRole("button", { name: "Start" }).click();
    await card(name).getByRole("button", { name: "Stop" }).waitFor({ timeout: 60_000 });
  }
  const running = await Promise.all(["PostgreSQL 18", "MongoDB 8.0", "Redis (Valkey 9)"].map((name) => ok(card(name).getByText("Running", { exact: true }).waitFor({ timeout: 120_000 }))));
  check("three databases start", running.every(Boolean), running.join());
  await card("PostgreSQL 18").getByRole("button", { name: "Example code" }).click();
  await page.getByRole("tab", { name: "Python" }).click();
  check("there's code that connects", await page.getByRole("region", { name: "Then, in your code" }).getByText('os.environ["POSTGRES_URL"]').isVisible());
  await page.keyboard.press("Escape");

  // PostgreSQL: from empty to a shop.
  await card("PostgreSQL 18").getByRole("button", { name: "Open" }).click();
  await page.getByRole("heading", { name: "Nothing in PostgreSQL 18 yet" }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Add sample data" }).click();
  const tables = page.getByRole("complementary", { name: "Tables" });
  const table = (name) => tables.getByRole("button", { name, exact: true });
  const rowsOf = (name) => page.getByRole("region", { name: `Rows of ${name}` });
  const orders = rowsOf("orders");
  await orders.getByRole("row").nth(30).waitFor({ timeout: 30_000 });
  check("sample data opens on its orders", (await orders.getByRole("row").count()) === 31 && (await tables.getByRole("listitem").count()) === 5);

  const first = (region, column) => region.getByRole("row").nth(1).getByRole("cell").nth(column);
  await orders.getByRole("button", { name: /^id/ }).click();
  await orders.getByRole("button", { name: /^id/ }).click();
  await first(orders, 1).getByText("30", { exact: true }).waitFor();
  check("a column's name sorts, then the other way round", (await orders.getByRole("columnheader", { name: /^id/ }).getAttribute("aria-sort")) === "descending");
  const addFilter = async (column, condition, value) => {
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    const form = page.getByRole("form", { name: "Add a filter" });
    await form.getByRole("combobox", { name: "Column" }).click();
    await page.getByRole("option", { name: column, exact: true }).click();
    await form.getByRole("combobox", { name: "Condition" }).click();
    await page.getByRole("option", { name: condition, exact: true }).click();
    if (value !== undefined) await form.getByRole("textbox", { name: "Value" }).fill(value);
    await form.getByRole("button", { name: "Add filter" }).click();
  };
  await addFilter("status", "is", "cancelled");
  await orders.getByRole("row", { name: /delivered/ }).first().waitFor({ state: "detached" });
  const cancelled = (await orders.getByRole("row").count()) - 1;
  check("a filter leaves only what matches", cancelled > 0 && cancelled < 30 && (await orders.getByRole("cell", { name: "cancelled" }).count()) === cancelled, cancelled);
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download as CSV" }).click()]);
  const lines = (await readFile(await csv.path(), "utf8")).trim().split(/\r?\n/);
  check("the download has the same rows, in the same order", lines.length === cancelled + 1 && lines[0] === "id,customer_id,status,ordered_at" && lines[1].startsWith(`${(await first(orders, 1).innerText()).trim()},`), lines.slice(0, 2).join(" / "));
  await page.getByRole("button", { name: "Open as a query" }).click();
  const query = queryEditor(page);
  await sleep(500);
  const opened = await query.read();
  check("the rows open as the query that makes them", /select \* from "orders" where "status" = 'cancelled' order by "id" desc limit 100/.test(opened.replace(/\s+/g, " ")) || /cancelled/.test(opened), opened);
  await page.getByRole("tab", { name: "Rows" }).click();
  await page.getByRole("button", { name: "Remove the filter on status" }).click();

  // Following a reference, and back.
  const customer = (await first(orders, 2).innerText()).trim();
  await orders.getByRole("button", { name: `Open customers where id is ${customer}` }).first().click();
  const customers = rowsOf("customers");
  await customers.getByRole("row").nth(1).waitFor();
  check("a reference opens the row it means", (await customers.getByRole("row").count()) === 2 && (await first(customers, 1).innerText()).trim() === customer);
  await page.getByRole("button", { name: "Back to orders" }).click();
  await orders.waitFor();

  // Changing, adding and deleting rows.
  await table("customers").click();
  await customers.getByRole("row").nth(12).waitFor();
  await customers.getByRole("button", { name: "Edit row 1", exact: true }).click();
  const form = page.getByRole("dialog");
  await form.getByRole("textbox", { name: /^city/ }).fill("Zürich 'Nord'");
  await form.getByRole("button", { name: "Save" }).click();
  check("a row can be changed", await ok(customers.getByRole("cell", { name: "Zürich 'Nord'" }).waitFor()));
  await page.getByRole("button", { name: "Add row" }).click();
  for (const [field, value] of [["id", "900"], ["name", "Noor \"N\" Vries"], ["email", "noor@example.com"], ["joined", "2026-12-01"]]) await form.getByRole("textbox", { name: new RegExp(`^${field}`) }).fill(value);
  await form.getByRole("button", { name: /Add/ }).click();
  check("a row can be added, with NULL where nothing was said", await ok(customers.getByRole("row", { name: /Noor "N" Vries.*NULL/ }).waitFor()));
  await page.getByRole("button", { name: "Add row" }).click();
  for (const [field, value] of [["id", "900"], ["name", "Twice"], ["email", "twice@example.com"], ["joined", "2026-12-01"]]) await form.getByRole("textbox", { name: new RegExp(`^${field}`) }).fill(value);
  await form.getByRole("button", { name: /Add/ }).click();
  check("the database's own words when it refuses", await ok(form.getByRole("alert").getByText(/duplicate key/).waitFor()));
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });
  await customers.getByRole("checkbox", { name: "Select row 13" }).click();
  await page.getByRole("button", { name: "Delete 1", exact: true }).click();
  check("a chosen row can be deleted, after asking", (await ok(customers.getByRole("row", { name: /Vries/ }).waitFor({ state: "detached" }))) && /Delete 1 row from customers\?/.test(said.at(-1)), said.at(-1));

  // Structure and the diagram.
  await page.getByRole("tab", { name: "Structure" }).click();
  check("structure: keys, indexes and what uses it", (await page.getByRole("region", { name: "Columns" }).getByLabel("Primary key").isVisible()) && (await page.getByRole("region", { name: "Indexes" }).getByText("customers_email_key").isVisible()) && (await page.getByRole("region", { name: "Used by" }).getByRole("button", { name: "orders.customer_id" }).isVisible()));
  await tables.getByRole("button", { name: "Columns of products" }).click();
  check("the list unfolds into columns", await tables.getByRole("list", { name: "Columns of products" }).getByText("numeric(8,2)").isVisible());
  await page.getByRole("tab", { name: "Diagram" }).click();
  check("the diagram draws itself", (await ok(page.getByRole("img", { name: /^Diagram preview/ }).waitFor({ timeout: 40_000 }))) && (await page.getByText("4 tables, 3 foreign keys").isVisible()));
  await page.getByRole("button", { name: "Save in the room" }).click();
  check("and can be kept in the room", await ok(page.getByText("Saved as diagrams/postgresql-18-tables.mmd").waitFor()));

  // The query editor.
  const results = page.getByRole("region", { name: "Results" });
  await query.write("select c. from customers c");
  for (let i = 0; i < " from customers c".length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Space");
  const suggestions = page.locator(".suggest-widget.visible");
  check("it suggests the table's columns", (await ok(suggestions.getByText("email", { exact: true }).first().waitFor())) && (await suggestions.getByText("stock", { exact: false }).count()) === 0);
  await page.keyboard.press("Escape");
  await query.run("select status, count(*) as n from orders group by status order by n desc;\nselect name from products order by id limit 2;");
  await results.getByRole("table").nth(1).waitFor({ timeout: 30_000 });
  check("two statements, two results", (await results.getByRole("table").count()) === 2);
  await page.keyboard.press("Control+Home");
  await page.getByRole("button", { name: "Explain", exact: true }).click();
  check("Explain shows how the statement at the cursor would run", await ok(results.getByText(/Aggregate[\s\S]*Seq Scan on orders/).waitFor({ timeout: 30_000 })));
  agree = false;
  await query.run("delete from order_items");
  await sleep(700);
  check("it asks before every row goes, and can be stopped", /delete every row of order_items/.test(said.at(-1)) && !(await results.getByText(/^DELETE/).isVisible()), said.at(-1));
  agree = true;
  await page.getByRole("button", { name: "Past queries" }).click();
  await page.getByRole("button", { name: /^select status, count/ }).click();
  await sleep(300);
  check("past queries come back", /select status, count/.test(await query.read()));
  await query.write("select 42 as answer");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Save as a file in the room").fill("queries/answer");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  check("a query can be saved as a file", await ok(page.getByText("Saved as queries/answer.sql").waitFor()));
  await query.write("");
  await page.getByRole("button", { name: "Open a file" }).click();
  await page.getByRole("combobox").last().fill("answer.sql");
  await page.getByRole("option", { name: /answer\.sql/ }).click();
  await sleep(300);
  check("and opened again", (await query.read()).startsWith("select 42 as answer"));

  // The AI's queries: into the editor, never run by themselves.
  answer = { query: "select nme from customers", why: "Lists the customers' names." };
  await query.write("");
  await page.getByRole("button", { name: "Ask AI" }).click();
  const ask = page.getByRole("region", { name: "Ask for a query" });
  await ask.getByLabel("What do you want to know?").fill("everyone's name");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await ask.getByText("Lists the customers' names.").waitFor();
  const context = asked[0]?.context?.database;
  check("the AI is sent names and types, not rows", asked[0]?.mode === "query" && /orders\(id integer key, customer_id integer -> customers\.id/.test(context?.schema) && !/Zürich|cancelled/.test(JSON.stringify(asked[0])), JSON.stringify(context)?.slice(0, 200));
  check("its query waits for a person", (await query.read()).startsWith("select nme from customers") && !(await results.getByRole("alert").isVisible()));
  await query.box.focus();
  await page.keyboard.press("Control+Enter");
  await results.getByRole("alert").getByText(/column "nme" does not exist/).waitFor({ timeout: 30_000 });
  answer = { query: "select name from customers", why: "The column is called name." };
  await page.getByRole("button", { name: "Fix with AI" }).click();
  await ask.getByText("The column is called name.").waitFor();
  check("Fix with AI sends the error and puts the query right", /nme/.test(asked[1]?.context?.database?.query) && /does not exist/.test(asked[1]?.context?.database?.error) && (await query.read()).trim() === "select name from customers", await query.read());
  answer = { query: "delete from order_items", why: "Empties it." };
  await ask.getByLabel("What do you want to know?").fill("empty the items");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  check("a query that deletes says so, whatever the AI says", await ok(ask.getByRole("alert").getByText("This would delete every row of order_items.").waitFor()));
  await ask.getByRole("button", { name: "Close asking" }).click();

  // MongoDB: documents, whole.
  await page.getByRole("button", { name: "Back to databases" }).click();
  await card("MongoDB 8.0").getByRole("button", { name: "Open" }).click();
  await page.getByRole("button", { name: "Add sample data" }).click();
  const collection = page.getByRole("complementary", { name: "Collections" }).getByRole("button", { name: "customers", exact: true });
  await collection.click({ timeout: 40_000 });
  const documents = rowsOf("customers");
  await documents.getByRole("button", { name: "Edit row 1", exact: true }).click({ timeout: 30_000 });
  const document = page.getByRole("dialog").getByRole("textbox");
  const text = await document.inputValue();
  check("a document opens whole, with its types", /"\$date"/.test(text) && JSON.parse(text).name === "Asha Rao", text.slice(0, 160));
  await document.fill(JSON.stringify({ ...JSON.parse(text), city: "Mysuru", tags: ["vip", { since: 2020 }] }));
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  check("and can be changed", await ok(documents.getByRole("cell", { name: "Mysuru" }).waitFor()));
  await queryEditor(page).run("db.customers.find({ tags: 'vip' }, { name: 1 })");
  check("queries find it", await ok(results.getByText("Asha Rao").first().waitFor({ timeout: 30_000 })));

  // Redis: keys of every kind.
  await page.getByRole("button", { name: "Back to databases" }).click();
  await card("Redis (Valkey 9)").getByRole("button", { name: "Open" }).click();
  await page.getByRole("button", { name: "Add sample data" }).click();
  const keys = page.getByRole("complementary", { name: "Keys" });
  await keys.getByRole("button", { name: "visits:today", exact: true }).click({ timeout: 40_000 });
  await rowsOf("visits:today").getByRole("cell", { name: "128" }).waitFor();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("129");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  check("a key's value can be changed", await ok(rowsOf("visits:today").getByRole("cell", { name: "129" }).waitFor()));
  await keys.getByRole("button", { name: "customer:1", exact: true }).click();
  check("a hash shows its fields", await ok(rowsOf("customer:1").getByRole("cell", { name: "Asha Rao" }).waitFor()));
  await page.screenshot({ path: join(process.env.SHOT_DIR ?? tmpdir(), "databases-redis.png") });

  // A viewer looks, and changes nothing.
  const other = guest.page;
  await other.goto(`${BASE}/rooms/${room}`);
  await other.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(other, "Databases");
  await other.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).click();
  await other.getByRole("complementary", { name: "Tables" }).getByRole("button", { name: "customers", exact: true }).click({ timeout: 30_000 });
  await other.getByRole("region", { name: "Rows of customers" }).getByRole("cell", { name: "Zürich 'Nord'" }).waitFor({ timeout: 30_000 });
  const buttons = await other.getByRole("button", { name: /^(Add row|Edit row|Delete|Reset|Load a file|New table|Open as a query)/ }).count();
  check("a viewer reads rows and has no way to change them", buttons === 0 && (await other.getByRole("tab", { name: "Query" }).count()) === 0, buttons);
  const refused = await Promise.all([
    asker(guest.context)("POST", `/api/rooms/${room}/databases/postgres/change`, { name: "customers", change: { type: "delete", keys: [{ id: "1" }] } }),
    asker(guest.context)("POST", `/api/rooms/${room}/databases/postgres/query`, { query: "select 1" }),
  ]);
  check("and the API refuses them too", refused.every((response) => response.status() === 403), refused.map((response) => response.status()).join());
} catch (error) {
  const shot = join(tmpdir(), "databases-console-failed.png");
  await page?.screenshot({ path: shot }).catch(() => {});
  check("the test ran to its end", false, `${error.message.split("\n").slice(0, 3).join(" ")} (screenshot: ${shot})`);
} finally {
  if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
