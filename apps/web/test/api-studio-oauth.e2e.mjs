// OAuth 2.0 in API Studio: a program's token (asked for when sending, kept, renewed, refused) and people signing in, each for themselves, in a window that comes
// back to the app. Tokens stay in each person's tab: never in the shared request, a snippet or the history. The token address, the API and a WebSocket are a
// server in the sandbox of a room of its own; the sign-in page is a small server here, as it's the browser that opens it.
//   node test/api-studio-oauth.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

import { BASE, check, finish, launch, openApp, sleep, still } from "./browser.mjs";

const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const ok = (promise) => promise.then(() => true, () => false);
const PORT = 3000;
const SECRET = `s3cret-${Date.now().toString(36)}`;

/** Gives tokens as RFC 6749 says, and has an API and a WebSocket that want one. A code is "<who>.<PKCE's challenge>", made by the sign-in page below. */
const SERVER = String.raw`const http = require("http"), crypto = require("crypto");
const seen = { asked: [], tokens: 0 };
let good = new Map();
const give = (who, seconds) => { const token = "tok-" + who + "-" + ++seen.tokens; good.set(token, who); return { access_token: token, token_type: "bearer", expires_in: seconds, ...(who !== "app" && { refresh_token: "ref-" + who }) }; };
const server = http.createServer(async (req, res) => {
  const say = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
  if (req.url === "/") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<h1>Shop</h1>"); }
  if (req.url === "/state") return say(200, seen);
  if (req.url === "/forget") { good = new Map(); return say(200, {}); }
  if (req.url === "/me") { const who = good.get((req.headers.authorization || "").replace(/^Bearer /, "")); return who ? say(200, { signedInAs: who }) : say(401, { error: "who are you" }); }
  if (req.url !== "/token") return say(404, {});
  let body = "";
  for await (const chunk of req) body += chunk;
  const form = Object.fromEntries(new URLSearchParams(body));
  seen.asked.push(form.grant_type);
  if (form.grant_type === "client_credentials") {
    const basic = Buffer.from((req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString();
    if (basic !== "app:${SECRET}") return say(401, { error: "invalid_client", error_description: "No such app" });
    return say(200, give("app", form.scope === "short" ? 20 : 3600));
  }
  if (form.client_id !== "phone-app") return say(401, { error: "invalid_client" });
  if (form.grant_type === "refresh_token") return say(200, give(form.refresh_token.slice(4), 3600));
  const [who, challenge] = form.code.split(".");
  if (crypto.createHash("sha256").update(form.code_verifier).digest("base64url") !== challenge) return say(400, { error: "invalid_grant" });
  say(200, give(who, 3600));
});
server.on("upgrade", (req, socket) => {
  const who = good.get((req.headers.authorization || "").replace(/^Bearer /, ""));
  if (!who) return socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
  const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  const text = Buffer.from("hello " + who);
  socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
  socket.on("error", () => {});
});
server.listen(${PORT}, () => console.log("listening on ${PORT}"));
`;

/** The provider's page. It cuts itself off from who opened it, as big ones do. */
const asks = [];
const provider = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname !== "/authorize") return void res.writeHead(404).end();
  asks.push(Object.fromEntries(url.searchParams));
  const back = (extra) => `${url.searchParams.get("redirect_uri")}?${new URLSearchParams({ state: url.searchParams.get("state"), ...extra })}`.replaceAll("&", "&amp;");
  const code = (who) => back({ code: `${who}.${url.searchParams.get("code_challenge")}` });
  res.writeHead(200, { "content-type": "text/html", "cross-origin-opener-policy": "same-origin", "referrer-policy": "no-referrer" });
  res.end(`<!doctype html><html lang="en"><title>Example ID</title><h1>Sign in to Example</h1><a href="${code("ada")}">I'm Ada</a> <a href="${code("grace")}">I'm Grace</a> <a href="${back({ error: "access_denied", error_description: "Changed their mind" })}">No</a>`);
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
const SIGN_IN = `http://127.0.0.1:${provider.address().port}/authorize`;

const { browser, errors, signIn } = await launch();
let room = null;
let page;
let call;
const barriers = [];
const shot = async (who, name) => {
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await still(who);
  await who.evaluate(axe);
  const found = await who.evaluate(async () => {
    const { violations } = await window.axe.run({ include: [["section[aria-label=Request]"]] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  }).catch((error) => [String(error).slice(0, 200)]);
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  const b = guest.page;
  for (const who of [page, b]) who.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "API Studio OAuth", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  const role = (name) => call("PATCH", `/api/rooms/${room}/people/${second}`, { role: name });
  await role("editor");
  for (const who of [page, b]) {
    await who.goto(`${BASE}/rooms/${room}`);
    await who.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  }
  await page.getByRole("button", { name: "New file" }).click();
  await page.getByPlaceholder("name.ext").fill("server.js");
  await page.getByPlaceholder("name.ext").press("Enter");
  await page.getByRole("tab", { name: "server.js" }).waitFor();
  await page.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.insertText(SERVER);
  await sleep(500);
  await page.keyboard.press("Control+Enter");
  check("the server starts in the sandbox", await ok(page.locator(".xterm-rows").getByText(`listening on ${PORT}`).first().waitFor({ timeout: 90_000 })));

  for (const who of [page, b]) await openApp(who, "API");
  const pane = (who) => who.getByRole("region", { name: "Request", exact: true });
  const answer = (who) => who.getByRole("region", { name: "Response", exact: true });
  const mine = (who) => pane(who).getByRole("region", { name: "Your token" });
  const box = (who, name) => pane(who).getByRole("textbox", { name, exact: true });
  const send = (who) => who.getByRole("button", { name: "Send", exact: true }).click();
  const says = (where, text) => ok(where.getByText(text).first().waitFor({ timeout: 15_000 }));
  const pick = async (who, label, option) => {
    await who.getByRole("combobox", { name: label, exact: true }).click();
    await who.getByRole("option", { name: option, exact: true }).click();
  };
  const fetched = async (path) => JSON.parse((await (await call("POST", `/api/rooms/${room}/http/send`, { method: "GET", url: `http://localhost:${PORT}${path}`, headers: [], body: null })).json()).body);

  // A secret variable, whose value only test1 has.
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("Program");
  await page.getByRole("button", { name: "Manage environments" }).click();
  const envs = page.getByRole("dialog", { name: /environments/i });
  await envs.getByRole("button", { name: "Create one" }).click();
  await envs.getByRole("button", { name: "Add variable" }).click();
  await envs.getByRole("textbox", { name: "Variable name" }).last().fill("clientSecret");
  await envs.getByRole("switch", { name: "clientSecret is secret" }).click();
  await envs.getByLabel("Your value of clientSecret").fill("not it");
  await page.keyboard.press("Escape");
  await pick(page, "Environment", "Local");

  // A program: it signs in as itself.
  await page.getByRole("textbox", { name: "Request URL" }).fill("{{baseUrl}}/me");
  await pane(page).getByRole("tab", { name: /^Auth/ }).click();
  await pick(page, "Auth type", "OAuth 2.0");
  await send(page);
  check("what's missing is said when sending", (await says(answer(page), /Add the token address in the Auth tab/)) && (await says(answer(page), /Add the client ID/)));
  await box(page, "Token address").fill("{{baseUrl}}/token");
  await box(page, "Client ID").fill("app");
  await box(page, "Client secret").fill("typed-here");
  check("a secret typed into the shared request is warned about", await says(pane(page), /visible to everyone in the room/));
  await box(page, "Client secret").fill("{{clientSecret}}");
  await mine(page).getByRole("button", { name: "Get a token" }).click();
  check("a refusal is said in words, with the server's own", await says(mine(page).getByRole("alert"), /client secret is wrong\. No such app\./));
  await page.getByRole("button", { name: "Manage environments" }).click();
  await envs.getByLabel("Your value of clientSecret").fill(SECRET);
  await page.keyboard.press("Escape");
  const before = (await fetched("/state")).asked.length;
  await send(page);
  check("sending gets a token by itself, and uses it", await says(answer(page), "signedInAs"));
  check("which the Auth tab says", await says(mine(page), /You have a token\. It runs out at .+ gets a new one/));
  await send(page);
  await sleep(1500);
  check("it's asked for once", (await fetched("/state")).asked.length === before + 1);
  await shot(page, "oauth-program");

  await fetched("/forget");
  await send(page);
  check("one the server won't take any more is pointed out", await says(answer(page), /didn't take the token \(401\)/));
  await mine(page).getByRole("button", { name: "Get a new token" }).click();
  await mine(page).getByRole("status").filter({ hasText: "You have a token" }).waitFor();
  await send(page);
  check("and a new one is a click away", await says(answer(page), "signedInAs"));

  await box(page, "Scopes, with spaces between them (optional)").fill("short");
  check("another scope is another token", await says(mine(page), /You don't have a token yet/));
  const early = (await fetched("/state")).asked.length;
  await send(page);
  await says(mine(page), /Your token has run out/);
  await send(page);
  await sleep(1500);
  check("one about to run out is asked for again", (await fetched("/state")).asked.length === early + 2, JSON.stringify((await fetched("/state")).asked));
  await box(page, "Scopes, with spaces between them (optional)").fill("");

  // The other person has the request, and nothing of test1's.
  await b.getByRole("treeitem", { name: /Program/ }).first().click();
  await pane(b).getByRole("tab", { name: /^Auth/ }).click();
  await pick(b, "Environment", "Local");
  check("someone else sees how, and no token", (await box(b, "Client secret").inputValue()) === "{{clientSecret}}" && (await says(mine(b), /You don't have a token yet/)));
  await send(b);
  check("and can't send without their own secret", await says(answer(b), /No value for \{\{clientSecret\}\}/));

  // People: each signs in.
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("Person");
  await page.getByRole("textbox", { name: "Request URL" }).fill("{{baseUrl}}/me");
  await pane(page).getByRole("tab", { name: /^Auth/ }).click();
  await pick(page, "Auth type", "OAuth 2.0");
  await pick(page, "How it gets a token", "Authorization code");
  await box(page, "Sign-in address").fill("javascript:alert(1)");
  await box(page, "Token address").fill("{{baseUrl}}/token");
  await box(page, "Client ID").fill("phone-app");
  await mine(page).getByRole("button", { name: "Sign in", exact: true }).click();
  check("only a web address is opened", await says(mine(page).getByRole("alert"), /has to be a web address/));
  await box(page, "Sign-in address").fill(SIGN_IN);
  await box(page, "Scopes, with spaces between them (optional)").fill("read  write");
  check("whose page opens is said first", await says(mine(page), `Signing in opens 127.0.0.1:${provider.address().port}`));
  check("and the address to come back to", await says(pane(page), `${BASE}/frames/oauth`));
  await send(page);
  check("sending says to sign in first", await says(answer(page), /Sign in first, in the Auth tab/));

  const signInAs = async (who, link, button = "Sign in") => {
    const [popup] = await Promise.all([who.waitForEvent("popup"), mine(who).getByRole("button", { name: button, exact: true }).click()]);
    await popup.getByRole("link", { name: link }).click();
    return popup;
  };
  const no = await signInAs(page, "No");
  check("refusing there is said here", await says(mine(page).getByRole("alert"), /The sign-in was refused\. Changed their mind\./));
  await no.close().catch(() => {});
  const popup = await signInAs(page, "I'm Ada");
  check("signing in gets a token", await says(mine(page), /You have a token/));
  const asked = asks.at(-1);
  check("asked for as it should be", asked.response_type === "code" && asked.client_id === "phone-app" && asked.scope === "read write" && asked.code_challenge_method === "S256" && asked.redirect_uri === `${BASE}/frames/oauth` && asked.state.length > 15, JSON.stringify(asked));
  const left = popup.isClosed() ? "" : popup.url();
  check("the window has closed, or has no code left in its address", !left.includes("code="), left);
  await popup.close().catch(() => {});
  await send(page);
  check("the request goes as them", await says(answer(page), '"ada"'));
  await shot(page, "oauth-person");

  await b.getByRole("treeitem", { name: /Person/ }).first().click();
  await pane(b).getByRole("tab", { name: /^Auth/ }).click();
  check("the other person isn't signed in by it", await says(mine(b), /You aren't signed in/));
  await (await signInAs(b, "I'm Grace")).close().catch(() => {});
  await says(mine(b), /You have a token/);
  await send(b);
  check("they go as themselves", await says(answer(b), '"grace"'));
  await send(page);
  check("and the first still as theirs", await says(answer(page), '"ada"'));

  const [waiting] = await Promise.all([page.waitForEvent("popup"), mine(page).getByRole("button", { name: "Sign in again" }).click()]);
  await mine(page).getByRole("button", { name: "Cancel" }).click();
  check("cancelling keeps the token there was", (await says(mine(page), /You have a token/)) && !(await mine(page).getByRole("alert").count()));
  await waiting.close().catch(() => {});

  // Where a token could get out.
  const kept = await page.evaluate(() => ({ local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
  check("tokens are in this tab and nothing that lasts", kept.session.includes("tok-ada") && !kept.local.includes("tok-") && !kept.local.includes("ref-"));
  await pane(page).getByRole("button", { name: "Code", exact: true }).click();
  const code = page.getByRole("dialog");
  const snippet = await code.innerText();
  check("code to copy has a place for the token", snippet.includes("YOUR_ACCESS_TOKEN") && !snippet.includes("tok-"), snippet.slice(0, 300));
  await page.keyboard.press("Escape");

  // A WebSocket with the same sign-in.
  await pick(page, "Method", "WebSocket");
  await page.getByRole("textbox", { name: "Request URL" }).fill(`ws://localhost:${PORT}/socket`);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  check("a WebSocket connects as them", await says(page.getByRole("region", { name: "Conversation" }), "hello ada"));
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();

  // And a page in the preview signs in to its own server the same way.
  const { url: opened } = await (await call("POST", `/api/rooms/${room}/preview`, { port: PORT })).json();
  const shop = await owner.context.newPage();
  await shop.goto(opened);
  await shop.getByText("Shop").waitFor();
  const token = Object.values(JSON.parse(Object.entries(JSON.parse(kept.session)).find(([key, value]) => key.includes(":oauth:") && value.includes("tok-ada"))[1])).find((one) => one.access.startsWith("tok-ada")).access;
  const asThem = (headers) => shop.evaluate(async (sent) => (await fetch("/me", { headers: sent })).text(), headers);
  check("a page in the preview can sign in to its own server", (await asThem({ authorization: `Bearer ${token}` })).includes('"ada"') && (await asThem({})).includes("who are you"));
  await shop.close();

  // Alone, the callback page does nothing.
  const alone = await owner.context.newPage();
  const response = await alone.goto(`${BASE}/frames/oauth`);
  check("the callback page says what it is", await says(alone.locator("main"), /nothing to do here/));
  check("and may load nothing", /default-src 'none'/.test(response.headers()["content-security-policy"] ?? "") && response.headers()["referrer-policy"] === "no-referrer");
  await alone.close();

  await mine(page).getByRole("button", { name: "Forget it" }).click();
  check("forgetting it signs them out here", await says(mine(page), /You aren't signed in/));
  await role("viewer");
  check("someone who may only look can't sign in for it", await ok(b.waitForFunction(() => [...document.querySelectorAll("[aria-label='Your token'] button")].some((button) => button.disabled), null, { timeout: 15_000 })));

  await pane(page).getByRole("combobox", { name: "Auth type", exact: true }).scrollIntoViewIfNeeded();
  await shot(page, "oauth-form");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(800);
  await page.getByRole("button", { name: "Hide panel", exact: true }).click().catch(() => {});
  await pane(page).getByRole("tab", { name: /^Auth/ }).click();
  await shot(page, "oauth-phone-dark");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check("it fits a phone", wide <= 390, wide);
  check("nothing here is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 700));
  await page?.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/api-studio-oauth-failed.png` }).catch(() => {});
} finally {
  if (room && !process.env.KEEP) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  await browser.close();
  provider.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
