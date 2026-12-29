// A page published to the web from Docs, in an organisation and a room of its own: its owner turns the switch on, someone who isn't signed in reads it (light and dark, on a
// phone, with the keyboard's outline of headings), sees what's written later, and finds nothing once it's taken back. An address of the page's own is chosen,
// opened and closed the same way. What a link gives, and to whom, is tested at the API (apps/api/test/published.e2e.mjs).
//   node test/published.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";

import { createBinaryFileAtPath, createFileAtPath } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import * as Y from "yjs";

import { BASE, check, finish, launch, openApp, sleep, still } from "./browser.mjs";

const WebSocket = createRequire(new URL("../../collab/package.json", import.meta.url))("ws");
const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const KEY = ["sk", "proj", "4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a"].join("-");

const { browser, errors, signIn } = await launch();
const peers = [];
const barriers = [];
let orgId;
let room;
let second;
let owner;
let call;
const shot = async (who, name) => {
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
  await still(who);
  await who.evaluate(axe);
  const found = await who.evaluate(async () => {
    // A popover that's still fading in has fainter text than it will have.
    await Promise.all(document.getAnimations().filter((each) => each.effect?.getComputedTiming().endTime !== Infinity).map((each) => each.finished.catch(() => {})));
    const popover = document.querySelector("[data-radix-popper-content-wrapper]");
    const { violations } = await window.axe.run(popover ?? document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
const until = async (what, most = 15_000) => {
  for (const stop = Date.now() + most; Date.now() < stop; await sleep(250)) if (await what()) return true;
  return false;
};
/** Blocks as the editor keeps them: a string, [text, marks], or { node, attrs, of }. All at once: an open editor takes out a list that has nothing in it yet. */
const write = (parent, nodes) => parent.doc.transact(() => put(parent, nodes));
function put(parent, nodes) {
  for (const node of nodes) {
    if (typeof node === "string" || Array.isArray(node)) {
      const text = new Y.XmlText();
      parent.push([text]);
      typeof node === "string" ? text.insert(0, node) : text.insert(0, node[0], node[1]);
      continue;
    }
    const element = new Y.XmlElement(node.node);
    parent.push([element]);
    for (const [key, value] of Object.entries(node.attrs ?? {})) element.setAttribute(key, value);
    put(element, node.of ?? []);
  }
}
const say = (...of) => ({ node: "paragraph", of });
const row = (kind, ...cells) => ({ node: "tableRow", of: cells.map((cell) => ({ node: kind, of: [say(cell)] })) });

try {
  owner = await signIn("test1@codechatter.local");
  const { page } = owner;
  page.setDefaultTimeout(20_000);
  call = (method, path, data) => owner.context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  const slug = `e2e-published-${Date.now().toString(36)}`;
  orgId = (await (await call("POST", "/api/auth/organization/create", { name: "Published pages", slug })).json()).id;
  await call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  room = (await (await call("POST", "/api/rooms", { name: "Published page", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json()).id;
  const connect = async (kind) => {
    const cookie = (await owner.context.cookies(BASE)).map((entry) => `${entry.name}=${entry.value}`).join("; ");
    class CookieSocket extends WebSocket {
      constructor(url, protocols) {
        super(url, protocols, { headers: { cookie, origin: new URL(BASE).origin } });
      }
    }
    const doc = new Y.Doc();
    const socket = new HocuspocusProviderWebsocket({ url: `${BASE.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket });
    const provider = new HocuspocusProvider({ websocketProvider: socket, name: `room:${room}:${kind}`, document: doc, token: "session" });
    peers.push({ close: () => (provider.destroy(), socket.destroy()) });
    await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error(`${kind} didn't open`)), 20_000).unref();
      provider.on("synced", resolve);
      provider.attach();
    });
    return doc;
  };
  const blob = await (await owner.context.request.post(`${BASE}/api/rooms/${room}/blobs?name=dot.png&type=image%2Fpng`, { headers: { origin: BASE, "content-type": "application/octet-stream" }, data: DOT })).json();
  const files = await connect("files");
  const picture = createBinaryFileAtPath(files, "dot.png", blob);
  const drawing = createFileAtPath(files, "plan.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="30"><!-- ${KEY} --><text x="4" y="20" data-key="${KEY}">Key: ${KEY}</text></svg>`);

  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(page, "Docs");
  await page.getByRole("button", { name: "New page" }).first().click();
  await page.getByRole("menuitem", { name: /Empty page/ }).click();
  const title = page.getByRole("textbox", { name: "Page title", exact: true });
  await title.fill("Setting up the project");
  await title.press("Enter");
  await page.keyboard.type("Everything you need on the first day.");
  const index = await connect("pages");
  let id;
  await until(() => (id = [...index.getMap("pages")].find(([, entry]) => entry.get("title") === "Setting up the project")?.[0]));
  const content = (await connect(`page:${id}`)).getXmlFragment("content");
  await until(() => content.toString().includes("first day"));
  write(content, [
    { node: "heading", attrs: { level: 1 }, of: ["Install"] },
    say("Read ", ["the guide", { link: { href: "https://example.com/guide" } }], " first, then ", ["everything", { bold: {} }], ` else. The key is ${KEY}.`),
    { node: "callout", attrs: { kind: "warning" }, of: [say("Ask before changing the database.")] },
    { node: "codeBlock", attrs: { language: "bash" }, of: [`npm install\nnpm run dev -- --a-very-long-option-${"x".repeat(90)}`] },
    { node: "codeBlock", attrs: { language: "mermaid" }, of: ["flowchart LR\n  A[Clone] --> B[Install] --> C[Run]"] },
    { node: "codeBlock", attrs: { language: "math" }, of: ["\\frac{a}{b}"] },
    { node: "paragraph", of: ["The area is ", { node: "inlineMath", attrs: { tex: "\\pi r^2" } }, "."] },
    { node: "taskList", of: [{ node: "taskItem", attrs: { checked: true }, of: [say("Clone it")] }, { node: "taskItem", attrs: { checked: false }, of: [say("Run it")] }] },
    { node: "toggle", of: [{ node: "toggleSummary", of: ["If it doesn't start"] }, { node: "toggleBody", of: [say("Look at the log.")] }] },
    { node: "table", of: [row("tableHeader", "Command", "What it does"), row("tableCell", "dev", "Starts it")] },
    { node: "roomImage", attrs: { fileId: picture, sha256: blob.sha256, alt: "A green dot", width: 20 } },
    { node: "roomImage", attrs: { fileId: drawing, sha256: "", alt: "The plan", width: 60 } },
  ]);

  // The room's title bar has a Share too; the page's follows it.
  const share = () => page.getByRole("button", { name: /^(Share|Published)$/ }).last();
  await share().click();
  await page.getByRole("switch", { name: "Publish to the web" }).click();
  const field = page.getByRole("textbox", { name: "Public link" });
  await field.waitFor();
  const link = await field.inputValue();
  check("publishing gives a link", new RegExp(`^${BASE}/p/${room}/[\\w-]+/[0-9a-f]{32}$`).test(link), link);
  check("which opens from there too", (await page.getByRole("link", { name: "Open" }).getAttribute("href")) === link);
  await shot(page, "share");

  // An address of its own.
  await page.getByRole("button", { name: "Choose an address of its own" }).click();
  const chosen = page.getByRole("textbox", { name: "Its own address" });
  check("one is suggested from the page's title", (await chosen.inputValue()) === "setting-up-the-project", await chosen.inputValue());
  await chosen.fill("first day!");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  check("what can't be an address is refused, in words", await page.getByRole("alert").getByText(/Use letters, digits and single hyphens/).waitFor().then(() => true, () => false));
  await shot(page, "address-wrong");
  await chosen.fill("first-day");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const own = `${BASE}/p/${slug}/first-day`;
  check("saved, it's the page's link", await until(async () => (await field.inputValue()) === own), await field.inputValue());
  await shot(page, "address");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await shot(page, "address-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  const other = (await call("POST", `/api/rooms`, { name: "Another room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" }));
  second = (await other.json()).id;
  check("another room of the organisation can't take it", (await call("PUT", `/api/rooms/${second}/pages/anything/address`, { name: "first-day" })).status() === 409);

  const stranger = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  const reader = await stranger.newPage();
  reader.setDefaultTimeout(20_000);
  reader.on("pageerror", (error) => errors.push(`reader: ${error.message.split("\n")[0]}`));
  const asked = [];
  reader.on("request", (request) => asked.push(new URL(request.url()).pathname));
  const answer = await reader.goto(link);
  const heading = reader.getByRole("heading", { level: 1, name: "Setting up the project" });
  await heading.waitFor();
  check("someone who isn't signed in reads it, at its own link", (await reader.getByText("Everything you need on the first day.").isVisible()) && reader.url() === link, reader.url());
  check("with the page's title on the tab", await until(async () => (await reader.title()).startsWith("Setting up the project")), await reader.title());
  check("its headings, link, list, table and note are there", (await reader.getByRole("heading", { level: 2, name: "Install" }).count()) === 1 && (await reader.getByRole("link", { name: "the guide" }).getAttribute("rel")).includes("noopener") && (await reader.getByRole("checkbox", { name: "Done", exact: true }).isChecked()) && (await reader.getByRole("columnheader", { name: "Command" }).isVisible()) && (await reader.getByRole("note").getByText("Ask before changing").isVisible()));
  check("its diagram is drawn", await until(() => reader.locator(".cc-doc-content svg").filter({ hasText: "Install" }).or(reader.locator(".cc-doc-content img[src^='data:image/svg'], .cc-doc-content img[src^='blob:']")).first().isVisible()));
  check("its formulas too, on their own and in a line", await until(async () => (await reader.locator(".cc-doc-content .katex-html .mfrac").count()) === 1 && (await reader.locator(".cc-doc-content p .katex-html").count()) === 1));
  const image = reader.getByRole("img", { name: "A green dot" });
  await image.scrollIntoViewIfNeeded();
  check("and its picture", await until(() => image.evaluate((img) => img.complete && img.naturalWidth > 0)));
  await reader.getByText("If it doesn't start").click();
  check("what's folded opens", await reader.getByText("Look at the log.").isVisible());
  const plan = reader.getByRole("img", { name: "The plan" });
  check("and its drawing, without the key that was in it", (await until(() => plan.evaluate((img) => img.complete && img.naturalWidth > 0))) && !decodeURIComponent(await plan.getAttribute("src")).includes(KEY.slice(8)), await plan.getAttribute("src"));
  check("the key in it is hidden", !(await reader.locator("body").innerText()).includes(KEY.slice(8)));
  check("nothing on it can be written in, and no editor or room is loaded", (await reader.locator("[contenteditable=true], textarea").count()) === 0 && !asked.some((path) => path.startsWith("/collab") || /^\/api\/(rooms|me)/.test(path)), asked.filter((path) => path.startsWith("/api")).join(" "));
  const robots = await reader.locator("meta[name=robots]").getAttribute("content");
  check("search engines are asked to leave it, and other sites aren't told its address", /noindex/.test(robots) && (await reader.locator("meta[name=referrer]").getAttribute("content")) === "no-referrer" && answer.ok(), robots);
  await shot(reader, "page-light");
  await reader.goto(own);
  await heading.waitFor();
  const green = reader.getByRole("img", { name: "A green dot" });
  await green.scrollIntoViewIfNeeded();
  check("they read the same at its own address, picture and all", (await until(() => green.evaluate((img) => img.complete && img.naturalWidth > 0))) && reader.url() === own && (await reader.locator("meta[name=referrer]").getAttribute("content")) === "no-referrer", reader.url());
  await reader.goto(`${BASE}/p/${slug}/another`);
  check("an address nobody chose has nothing", await reader.getByRole("heading", { level: 1, name: "This page isn't published" }).waitFor().then(() => true, () => false));
  await reader.goto(link);
  await heading.waitFor();
  await reader.emulateMedia({ colorScheme: "dark" });
  await reader.evaluate(() => document.documentElement.classList.contains("dark") || localStorage.setItem("theme", "dark"));
  await reader.reload();
  await heading.waitFor();
  await until(() => reader.evaluate(() => document.documentElement.classList.contains("dark")), 5_000);
  await sleep(500);
  await shot(reader, "page-dark");
  await reader.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  const wide = await reader.evaluate(() => document.documentElement.scrollWidth);
  check("on a phone nothing scrolls sideways", wide <= 390, wide);
  await shot(reader, "page-phone");

  await page.keyboard.press("Escape");
  write(content, [say("Written after it was published.")]);
  check("the next time it's opened, it's as it is by then", await until(async () => {
    await reader.reload();
    await heading.waitFor();
    return reader.getByText("Written after it was published.").isVisible();
  }, 30_000));

  await share().click();
  await page.getByRole("switch", { name: "Publish to the web" }).click();
  await field.waitFor({ state: "detached" });
  check("taken back, its link says so", await until(async () => {
    await reader.reload();
    return reader.getByRole("heading", { level: 1, name: "This page isn't published" }).waitFor({ timeout: 4_000 }).then(() => true, () => false);
  }, 30_000));
  await shot(reader, "page-gone");
  await reader.goto(own);
  check("and so does its own address", await reader.getByRole("heading", { level: 1, name: "This page isn't published" }).waitFor().then(() => true, () => false));
  await page.getByRole("switch", { name: "Publish to the web" }).click();
  await until(async () => (await field.count()) > 0 && (await field.inputValue()) === own);
  check("published again, it has the address it had", (await field.inputValue()) === own, await field.inputValue());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Change the address" }).click();
  check("choosing one fits a phone", await chosen.evaluate((box) => document.documentElement.scrollWidth <= innerWidth && box.getBoundingClientRect().right <= innerWidth && box.getBoundingClientRect().width > 80));
  await shot(page, "address-phone");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Remove it" }).click();
  check("taken away, the long link is the page's again", await until(async () => /\/[0-9a-f]{32}$/.test(await field.inputValue())), await field.inputValue());
  await page.keyboard.press("Escape");
  asked.length = 0;
  await reader.goto(`${BASE}/p/..%2F..%2Fme/x/y`);
  check("an address that isn't a link asks the API for nothing", (await reader.getByRole("heading", { level: 1, name: "This page isn't published" }).waitFor().then(() => true, () => false)) && !asked.some((path) => path.startsWith("/api/")), asked.filter((path) => path.startsWith("/api")).join(" "));

  const { policy } = await (await call("GET", `/api/orgs/${orgId}/policy`)).json();
  check("its organisation turns public rooms off", (await call("PUT", `/api/orgs/${orgId}/policy`, { ...policy, publicRooms: false })).ok());
  await page.reload();
  // The room's own Share is there before Docs is.
  if (!(await title.waitFor({ timeout: 30_000 }).then(() => true, () => false))) await openApp(page, "Docs");
  await title.waitFor();
  await share().click();
  const publishing = page.getByRole("switch", { name: "Publish to the web" });
  check("a page that was published can still be taken back, and has no link or address to choose", (await publishing.isEnabled()) && (await publishing.isChecked()) && (await page.getByLabel("Public link", { exact: true }).count()) === 0 && (await page.getByRole("button", { name: "Choose an address of its own" }).count()) === 0);
  await publishing.click();
  check("where the organisation doesn't allow it, the switch is off and says why", (await until(() => publishing.isDisabled())) && !(await publishing.isChecked()) && (await page.getByText("The room's organisation doesn't allow public pages.").isVisible()));
  await shot(page, "share-off");
  check("nothing on these screens is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 900));
  await owner?.page.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/published-failed.png` }).catch(() => {});
} finally {
  for (const peer of peers) peer.close();
  if (second) await call("DELETE", `/api/rooms/${second}`);
  if (room) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  if (orgId) check("and its organisation", (await call("POST", "/api/auth/organization/delete", { organizationId: orgId })).ok());
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
