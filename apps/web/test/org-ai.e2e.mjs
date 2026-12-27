/**
 * Settings, AI account: an owner tries and saves their organisation's own provider and key, never sees the key again, and goes back to the server's
 * AI; a member can't; and a room says which AI it has. The provider's answer to a test is stood in for; saving and the rest are real, in a
 * disposable organisation and room. (apps/api/test/org-ai.e2e.mjs is the server's side, with providers that answer.)
 */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, PASSWORD, check, finish, launch, openApp } from "./browser.mjs";

const stamp = Date.now().toString(36);
const name = `AI team ${stamp}`;
const KEY = `sk-ant-e2e-${stamp}-wxyz`;
let browser;
let errors = [];
let orgId = null;
let owner = null;

async function person(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const signedIn = await context.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email, password: PASSWORD } });
  if (!signedIn.ok()) throw new Error(`sign-in ${email}: ${signedIn.status()}`);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined && { data }) });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  return { context, page, api };
}

try {
  ({ browser, errors } = await launch());
  owner = await person("test1@codechatter.local");
  const member = await person("test2@codechatter.local");
  const a = owner.page;
  const b = member.page;

  orgId = (await owner.api("POST", "/api/auth/organization/create", { name, slug: `e2e-ai-${stamp}` })).body.id;
  await owner.api("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const room = (await owner.api("POST", "/api/rooms", { name: "AI room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body;
  await member.api("POST", "/api/rooms/join", { code: room.id, inviteToken: room.inviteToken });
  const saved = async () => (await owner.api("GET", `/api/orgs/${orgId}/ai`)).body.own;

  check("someone who isn't its admin can't read it", (await member.api("GET", `/api/orgs/${orgId}/ai`)).status === 403);
  await a.goto(`${BASE}/settings`);
  await a.getByRole("link", { name: "Open the AI account" }).click();
  await a.getByRole("heading", { level: 1, name: "AI account" }).waitFor();
  const whose = (label) => a.getByRole("radio", { name: label, exact: true });
  await whose("This server's AI").waitFor();
  const save = a.getByRole("button", { name: "Save", exact: true });
  check("it starts on the server's AI, with nothing to do", (await whose("This server's AI").isChecked()) && (await a.getByRole("button", { name: "Use this server's AI" }).isDisabled()) && !(await a.getByLabel("API key").count()));

  await whose("Your own account").click();
  await save.click();
  await a.getByText("Enter the provider's API key.").waitFor();
  check("what's missing is said beside its field, and nothing is saved", (await a.getByLabel("Model", { exact: true }).getAttribute("aria-invalid")) === "true" && (await a.getByText("Say which model to use.").isVisible()) && (await saved()) === null);

  await a.getByLabel("API key").fill(KEY);
  await a.getByLabel("Model", { exact: true }).fill("claude-e2e");
  let tried = null;
  let answer = { ok: false, message: "The AI provider rejected your organisation's API key. An owner or admin can change it in Settings, AI account.", ms: 120 };
  await a.route("**/api/orgs/*/ai/test", (route) => ((tried = route.request().postDataJSON()), route.fulfill({ json: answer })));
  await a.getByRole("button", { name: "Test it" }).click();
  await a.getByRole("status").getByText("rejected your organisation's API key", { exact: false }).waitFor();
  check("a test sends what's in the form, and says what went wrong", tried.key === KEY && tried.model === "claude-e2e" && tried.provider === "anthropic" && tried.baseUrl === null && (await saved()) === null, JSON.stringify(tried));
  answer = { ok: true, message: "claude-e2e answered.", ms: 1234 };
  await a.getByRole("button", { name: "Test it" }).click();
  await a.getByText("claude-e2e answered. It took 1.2 s.").waitFor();
  for (const [width, scheme] of [[1440, "light"], [390, "dark"]]) {
    await a.setViewportSize({ width, height: 1100 });
    await a.emulateMedia({ colorScheme: scheme });
    check(`the page fits ${width}px`, !(await a.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    await a.screenshot({ path: join(tmpdir(), `org-ai-${width}-${scheme}.png`), fullPage: true });
  }
  await a.setViewportSize({ width: 1440, height: 1000 });
  await a.emulateMedia({ colorScheme: "light" });

  await save.click();
  await a.getByText("AI account saved").waitFor();
  await a.getByText("A key is saved, ending in wxyz. Leave this empty to keep it.").waitFor();
  check("once it's saved, only the key's end is shown", (await a.getByLabel("API key").inputValue()) === "" && !(await a.content()).includes(KEY) && (await saved()).keyHint === "wxyz" && (await save.isDisabled()));

  await a.getByLabel("Model for suggestions").fill("claude-e2e-quick");
  await save.click();
  await a.waitForFunction(() => document.querySelector('button[type="submit"]')?.disabled);
  const changed = await saved();
  check("another model is saved with the same key", changed.completeModel === "claude-e2e-quick" && changed.keyHint === "wxyz", JSON.stringify(changed));

  await a.getByRole("combobox", { name: "Provider" }).click();
  await a.getByRole("option", { name: "Another provider" }).click();
  await a.getByLabel("Address").fill("https://10.0.0.5/v1");
  await save.click();
  await a.getByText("Enter the key for this provider: the saved one is for another.").waitFor();
  check("a saved key isn't sent to another provider", (await saved()).provider === "anthropic");
  await a.getByLabel("API key").fill("another-key");
  await save.click();
  const refusal = a.getByRole("alert").filter({ hasText: "10.0.0.5" });
  await refusal.waitFor();
  check("an address inside the server's network is refused", (await saved()).provider === "anthropic", await refusal.textContent());

  // The room, for the member: it's told which AI it has, and nothing about the key.
  const status = await member.api("GET", `/api/ai/status?room=${room.id}`);
  check("the room uses the organisation's account", status.body.own === true && status.body.configured && status.body.model === "claude-e2e" && !JSON.stringify(status.body).includes("wxyz"), JSON.stringify(status.body));
  await b.goto(`${BASE}/rooms/${room.id}`);
  await b.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(b, "AI");
  await b.getByTitle("Model: claude-e2e, on your organisation's own account").waitFor();
  check("and its AI panel names the model", true);

  await a.reload();
  await whose("This server's AI").click();
  await a.getByText("Saving deletes your key from this server.").waitFor();
  await a.getByRole("button", { name: "Use this server's AI" }).click();
  await a.getByText("Your key is deleted. Rooms use this server's AI.").waitFor();
  check("going back to the server's AI deletes the key", (await saved()) === null && (await member.api("GET", `/api/ai/status?room=${room.id}`)).body.own === false);

  await a.goto(`${BASE}/settings/audit`);
  await a.getByText("Changed the organisation's AI account", { exact: false }).first().waitFor();
  check("each change is in the audit log", (await a.getByText("Changed the organisation's AI account", { exact: false }).count()) >= 3);

  await b.goto(`${BASE}/settings/ai`);
  await b.getByRole("heading", { level: 1, name: "AI account" }).waitFor();
  check("nobody's page broke", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the test ran to the end", false, error.stack ?? String(error));
} finally {
  if (orgId) check("the organisation is gone again", (await owner.api("POST", "/api/auth/organization/delete", { organizationId: orgId })).status === 200);
  await browser?.close();
  finish();
}
