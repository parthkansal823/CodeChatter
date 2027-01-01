// Settings, Agents: connecting an agent for one room, the token shown once and working at the address on the page, and removing it.
import { BASE, ROOM, check, finish, launch } from "./browser.mjs";

const browser = await launch();
const name = `Nod ${Date.now().toString(36)}`;
const ask = async (token, method, params) => {
  const response = await fetch(`${BASE}/api/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return { status: response.status, body: await response.json() };
};
let page;
try {
  ({ page } = await browser.signIn("test1@codechatter.local"));
  await page.goto(`${BASE}/settings`);
  await page.getByRole("link", { name: /agents/i }).first().click();
  await page.getByRole("heading", { name: "Agents", level: 1 }).waitFor();
  check("Settings leads to Agents", page.url().endsWith("/settings/agents"));
  const get = await page.getByLabel("Get it and log in").inputValue();
  const [tool, described] = await Promise.all([page.request.get(`${BASE}/cc.mjs`), page.request.get(`${BASE}${await page.getByRole("link", { name: "The API, as OpenAPI" }).getAttribute("href")}`)]);
  check("it says where to get cc, and both that and the API's description are there", get === `curl -O ${BASE}/cc.mjs && node cc.mjs login ${BASE}` && tool.ok() && (await described.json()).openapi.startsWith("3."), get);

  await page.getByRole("button", { name: "Connect an agent" }).first().click();
  const form = page.getByRole("dialog", { name: "Connect an agent" });
  check("it only looks unless you say more", await form.getByRole("radio", { name: "Look only" }).isChecked());
  await form.getByLabel("Name").fill("");
  await form.getByRole("button", { name: "Make a token" }).click();
  check("it asks for a name", await form.getByRole("alert").textContent().then((text) => /name/i.test(text)));
  await form.getByLabel("Name").fill(name);
  await form.getByRole("radio", { name: "Edit", exact: true }).click();
  await form.getByRole("checkbox", { name: /Every room/ }).click();
  await form.getByRole("group", { name: "Rooms" }).getByRole("checkbox", { name: new RegExp(ROOM) }).click();
  await form.getByRole("button", { name: "Make a token" }).click();

  const shown = page.getByRole("dialog", { name: `Give these to ${name}` });
  const token = await shown.getByLabel("Access token").inputValue();
  const address = await shown.getByLabel("Server URL").inputValue();
  check("the token and the address are there to copy", /^ccagent_[\w-]{43}$/.test(token) && address === `${BASE}/api/mcp`, address);
  const rooms = await ask(token, "tools/call", { name: "list_rooms" });
  const text = rooms.body.result?.content[0].text ?? "";
  check("the token works there, for that room only", text.startsWith(`${ROOM}:`) && !text.includes("\n") && text.includes("edit files") && !text.includes("run commands"), text);
  await shown.getByRole("button", { name: "I've saved it" }).click();
  check("then it's gone from the page", !(await page.content()).includes(token));

  const row = page.getByRole("list", { name: "Your agents" }).getByRole("listitem").filter({ hasText: name });
  await page.reload();
  await row.waitFor();
  const words = await row.textContent();
  check("the list says what it may do, where, and that it's been used", words.includes("Edit") && words.includes(ROOM) && words.includes("Used") && !(await page.content()).includes(token), words);

  await row.getByRole("button", { name: `Remove ${name}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  // The page says so once the server has done it. The row alone isn't enough: while the question is open, roles behind it can't be found anyway.
  await page.getByText(`${name} is disconnected`).waitFor();
  await row.waitFor({ state: "detached" });
  check("removed, its token stops at once", (await ask(token, "ping")).status === 401);
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  if (page) await page.evaluate(async (prefix) => {
    for (const agent of await (await fetch("/api/me/agents")).json()) if (agent.name === prefix) await fetch(`/api/me/agents/${agent.id}`, { method: "DELETE" });
  }, name).catch(() => {});
  await browser.browser.close();
}
finish();
