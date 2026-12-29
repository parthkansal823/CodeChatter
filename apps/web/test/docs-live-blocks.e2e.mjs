// Docs' blocks that are more than text, with two people on one page in a room of their own: Mermaid diagrams, formulas, pictures (the room's and from a
// device) and code that runs in the sandbox. What a viewer may do, what the server refuses, saved versions, Markdown out and in again, and pictures copied
// into another room.
//   node test/docs-live-blocks.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots, KEEP=1 the room)
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

import { createBinaryFileAtPath, createFileAtPath, findByPath, flatten, listTree, pathOf, textOf } from "@codechatter/workspace-model";
import { docNodes } from "@codechatter/workspace-model/docs/fragment";
import { toMarkdown } from "@codechatter/workspace-model/docs/markdown";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { io } from "socket.io-client";
import * as Y from "yjs";

import { BASE, check, finish, launch, openApp, sleep, still } from "./browser.mjs";

const WebSocket = createRequire(new URL("../../collab/package.json", import.meta.url))("ws");
const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const ok = (promise) => promise.then(() => true, () => false);

/** A real picture of one colour, so the browser has something to decode. */
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.from([0, ...Array.from({ length: width }, () => [r, g, b]).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="teal"/><script>window.top.stolen = 1</script></svg>';

const { browser, errors, signIn } = await launch();
let room = null;
let elsewhere = null;
let page;
let call;
const peers = [];
const barriers = [];
/** Looks at what's on the screen now: axe's rules, and a screenshot when they're asked for. */
const shot = async (who, name) => {
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await still(who);
  await who.evaluate(axe);
  const found = await who.evaluate(async () => {
    const include = document.querySelector("[role=dialog]") ? "[role=dialog]" : "main[aria-label=Docs]";
    const { violations } = await window.axe.run({ include: [[include]] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
const until = async (what, most = 15_000) => {
  for (const stop = Date.now() + most; Date.now() < stop; await sleep(200)) if (await what()) return true;
  return false;
};

try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  const b = guest.page;
  for (const who of [page, b]) who.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "Docs live blocks", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  const role = (name) => call("PATCH", `/api/rooms/${room}/people/${second}`, { role: name });
  await role("editor");

  const cookieOf = async (context) => (await context.cookies(BASE)).map((entry) => `${entry.name}=${entry.value}`).join("; ");
  /** One of the room's documents, as test1's own connection. */
  const connect = async (kind, id = room) => {
    const cookie = await cookieOf(owner.context);
    class CookieSocket extends WebSocket {
      constructor(url, protocols) {
        super(url, protocols, { headers: { cookie, origin: new URL(BASE).origin } });
      }
    }
    const doc = new Y.Doc();
    const socket = new HocuspocusProviderWebsocket({ url: `${BASE.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket });
    const provider = new HocuspocusProvider({ websocketProvider: socket, name: `room:${id}:${kind}`, document: doc, token: "session" });
    peers.push({ close: () => (provider.destroy(), socket.destroy()) });
    await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error(`${kind} didn't open`)), 20_000).unref();
      provider.on("synced", resolve);
      provider.attach();
    });
    return doc;
  };

  for (const who of [page, b]) {
    await who.goto(`${BASE}/rooms/${room}`);
    await who.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  }
  // The room's files: a module that a page's code uses, and a picture.
  const files = await connect("files");
  createFileAtPath(files, "helper.py", 'NAME = "from the room"\n');
  const orange = png(240, 120, [255, 140, 0]);
  const blob = await (await owner.context.request.post(`${BASE}/api/rooms/${room}/blobs?name=orange.png&type=image%2Fpng`, { headers: { origin: BASE, "content-type": "application/octet-stream" }, data: orange })).json();
  createBinaryFileAtPath(files, "art/orange.png", blob);

  for (const who of [page, b]) await openApp(who, "Docs");
  await page.getByRole("button", { name: "New page" }).first().click();
  await page.getByRole("menuitem", { name: /Empty page/ }).click();
  const title = page.getByRole("textbox", { name: "Page title" });
  await title.fill("Live blocks");
  await title.press("Enter");
  await b.getByRole("complementary", { name: "Pages" }).getByText("Live blocks").first().click();
  const text = (who) => who.locator(".cc-doc-content[contenteditable]");
  const block = (who, kind) => text(who).locator(`.cc-code[data-kind=${kind}]`);
  await text(b).waitFor();
  const pages = await connect("pages");
  const pageId = [...pages.getMap("pages")].find(([, entry]) => entry.get("title") === "Live blocks")[0];
  const live = await connect(`page:${pageId}`);
  const names = { pageTitle: () => null, filePath: (id) => pathOf(files, id) };
  const written = (doc = live) => toMarkdown("T", { content: docNodes(doc.getXmlFragment("content")) }, names);
  const slash = async (who, name) => {
    await who.keyboard.type(`/${name}`);
    await who.getByRole("listbox", { name: "Insert a block" }).getByRole("option").first().waitFor();
    await who.keyboard.press("Enter");
  };
  /** The caret in an empty line at the page's end. */
  const atEnd = async (who) => {
    await text(who).locator(":scope > p").last().click();
    await who.keyboard.press("Control+End");
  };

  // Diagrams.
  await slash(page, "diagram");
  const drawing = (who) => block(who, "diagram").first().getByRole("img", { name: /^Diagram/ });
  check("a diagram is drawn under its text", await ok(drawing(page).waitFor()));
  check("and for the other person, who sees only the drawing", (await ok(drawing(b).waitFor())) && !(await block(b, "diagram").locator("pre").isVisible()));
  const src = (who) => drawing(who).getAttribute("src");
  const before = await src(b);
  await page.keyboard.type("\n  B --> C[Third]");
  check("an edit draws it again for both", (await until(async () => (await src(b)) !== before && (await src(b)).includes("Third"))) && (await until(async () => (await src(page)).includes("Third"))));
  await page.keyboard.type("\n  B --> ((");
  check("a mistake says which line, and keeps the last drawing", (await ok(block(b, "diagram").getByRole("alert").getByText(/^Line \d/).waitFor())) && (await drawing(b).isVisible()));
  await shot(page, "diagram-mistake");
  for (let i = 0; i < "\n  B --> ((".length; i += 1) await page.keyboard.press("Backspace");
  check("which goes with it", await ok(block(b, "diagram").getByRole("alert").waitFor({ state: "detached" })));
  await block(page, "diagram").getByRole("button", { name: "Hide text" }).click();
  check("its text hides, for whoever hid it", (await until(async () => !(await block(page, "diagram").locator("pre").isVisible()))));
  await block(b, "diagram").getByRole("button", { name: "Edit text" }).click();
  await block(b, "diagram").locator("pre").click();
  await b.keyboard.press("Control+End");
  check("both can write it", await block(b, "diagram").locator("pre").isVisible());

  // Formulas.
  await atEnd(page);
  await slash(page, "formula");
  await page.keyboard.type("\\frac{a_1}{b^2}");
  check("a formula is there for both", await ok(block(b, "formula").getByText("\\frac{a_1}{b^2}").first().waitFor({ state: "attached" })));
  check("and drawn, not only written", await ok(block(b, "formula").locator(".katex-html .mfrac").first().waitFor()));
  await atEnd(page);
  await page.keyboard.type("So $a_1 \\times b$ costs $5 and 10$ here.");
  const formula = (who) => text(who).getByRole("button", { name: /^Formula/ });
  check("dollars make one in a line, but money stays money", (await ok(formula(b).first().waitFor())) && (await formula(b).count()) === 1 && (await text(b).getByText("costs $5 and 10$ here.").isVisible()));
  await formula(b).click();
  await b.getByRole("textbox", { name: "Formula in LaTeX" }).fill("a_1 \\cdot b");
  await b.getByRole("button", { name: "Save" }).click();
  check("the other person changes it", await ok(text(page).getByRole("button", { name: "Formula a_1 \\cdot b" }).waitFor()));
  check("the one in the line is drawn too", await ok(text(page).getByRole("button", { name: "Formula a_1 \\cdot b" }).locator(".katex-html").first().waitFor()));
  await page.keyboard.press("Enter");

  // Code that runs.
  await page.keyboard.type("```python ");
  await page.keyboard.insertText('import helper\nprint("hello", helper.NAME)');
  const code = (who, n = 0) => block(who, "code").nth(n);
  const output = (who, n = 0) => code(who, n).getByRole("region", { name: "Output", exact: true });
  // Lines that come without a press of Enter, as a phone's keyboard sends them: what's on the screen has to be what the page has, as that is what runs.
  const phone = await owner.context.newCDPSession(page);
  await phone.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r" });
  await page.keyboard.type("# end");
  const lines = 'import helper\nprint("hello", helper.NAME)\n# end';
  check("lines a phone's keyboard adds are the page's too", (await until(() => docNodes(live.getXmlFragment("content")).some(({ type, content }) => type === "codeBlock" && content?.[0]?.text === lines))) && (await code(page).locator("pre").count()) === 1);
  await code(page).getByRole("button", { name: "Run" }).press("Enter");
  check("code runs in the sandbox, with the room's own modules", await ok(output(page).getByText("hello from the room").waitFor({ timeout: 120_000 })), await page.locator("[data-sonner-toast]").allInnerTexts().then((said) => said.join(" ")));
  check("everyone sees what it printed, who ran it and how it ended", (await ok(output(b).getByText("hello from the room").waitFor())) && (await output(b).getByText(/^Run by /).isVisible()) && (await ok(output(b).getByText(/^Finished in/).waitFor())));
  check("the keyboard stays on Run", await code(page).getByRole("button", { name: "Run" }).evaluate((button) => button === document.activeElement));
  check("the page doesn't keep it", !written().includes("hello from the room"));
  check("nor do the room's files", !flatten(listTree(files)).some((file) => /snippet/.test(file.path)));
  await shot(page, "code-output");

  await atEnd(page);
  await page.keyboard.type("```bash ");
  await page.keyboard.insertText("echo started; pwd; sleep 60");
  await code(b, 1).getByRole("button", { name: "Run" }).click();
  check("the other person runs one, and it's in the room's folder", await ok(output(page, 1).getByText("/workspace").waitFor({ timeout: 60_000 })));
  await code(page, 1).getByRole("button", { name: "Stop" }).click();
  check("anyone who may run can stop it", await ok(output(b, 1).getByText(/^Stopped after/).waitFor()));
  await code(b, 1).locator("pre").first().click();
  await sleep(300); // the editor hears about the caret a moment after a click
  await b.keyboard.press("Control+a");
  await b.keyboard.insertText("exit 3");
  check("Ctrl+A in code takes the code, not the page", (await ok(code(page, 1).getByText("exit 3").waitFor())) && (await drawing(page).isVisible()));
  await code(b, 1).getByRole("button", { name: "Run" }).click();
  check("a newest edit is what runs, and an error says so", await ok(output(page, 1).getByText("Exited with code 3", { exact: false }).waitFor({ timeout: 60_000 })));
  await output(b, 1).getByRole("button", { name: "Hide output" }).click();
  check("output is hidden for whoever hides it", (await ok(output(b, 1).waitFor({ state: "detached" }))) && (await output(page, 1).isVisible()));

  // Pictures, and nothing from anywhere else.
  const outside = [];
  for (const who of [page, b]) who.on("request", (request) => !request.url().startsWith(BASE) && /^https?:/.test(request.url()) && outside.push(request.url()));
  await atEnd(page);
  await slash(page, "picture");
  const dialog = page.getByRole("dialog", { name: "Add a picture" });
  await dialog.getByRole("option", { name: /art\/orange\.png/ }).waitFor();
  await shot(page, "picture-dialog");
  await dialog.getByRole("option", { name: /art\/orange\.png/ }).click();
  await page.getByRole("textbox", { name: "What the picture shows" }).fill("An orange box");
  await page.getByRole("group", { name: "Width" }).getByRole("button", { name: "50%" }).click();
  const picture = (who, name) => text(who).getByRole("img", { name, exact: true });
  const drawn = (who, name) => until(async () => (await picture(who, name).count()) > 0 && (await picture(who, name).first().evaluate((image) => image.complete && image.naturalWidth > 0)));
  check("a picture of the room is on both pages, with what it shows", (await drawn(page, "An orange box")) && (await drawn(b, "An orange box")));
  check("at the width chosen", await until(async () => {
    const [image, line] = await Promise.all([picture(b, "An orange box").boundingBox(), text(b).boundingBox()]);
    return Math.abs(image.width / line.width - 0.5) < 0.02;
  }));
  await sleep(500);
  check("with its own controls, not the ones for text", (await page.getByRole("toolbar", { name: "Text formatting" }).count()) === 0);
  await page.getByRole("group", { name: "Picture" }).scrollIntoViewIfNeeded();
  await shot(page, "picture-selected");

  await atEnd(b);
  await slash(b, "picture");
  const theirs = b.getByRole("dialog", { name: "Add a picture" });
  await b.getByLabel("Picture from your device").setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  check("a file that isn't a picture is refused, in words", await ok(theirs.getByRole("alert").getByText(/can't be opened as a picture/).waitFor()));
  await b.getByLabel("Picture from your device").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png(80, 80, [0, 90, 200]) });
  await b.getByRole("textbox", { name: "What the picture shows" }).fill("A blue square");
  check("one from a device is there for both", (await drawn(b, "A blue square")) && (await drawn(page, "A blue square")));
  check("as one of the room's files", Boolean(findByPath(files, "docs/images/photo.png")?.blob));
  const drop = (who, list, kind) =>
    text(who).evaluate(
      (target, [entries, type]) => {
        const data = new DataTransfer();
        for (const [name, mime, bytes] of entries) {
          if (name) data.items.add(new File([new Uint8Array(bytes)], name, { type: mime }));
          else data.setData(mime, bytes);
        }
        const last = target.lastElementChild.getBoundingClientRect();
        target.dispatchEvent(type === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: last.x + 5, clientY: last.y + 5 }));
      },
      [list, kind],
    );
  await atEnd(b);
  await drop(b, [["photo.png", "image/png", [...png(80, 80, [0, 90, 200])]], ["logo.svg", "image/svg+xml", [...Buffer.from(SVG)]]], "paste");
  check("pasted pictures go in too", (await drawn(page, "logo.svg")) && (await drawn(page, "photo.png")));
  check("the same picture twice is one file", flatten(listTree(files)).filter((file) => file.path.startsWith("docs/images/")).map((file) => file.name).sort().join() === "logo.svg,photo.png");
  check("an SVG's script doesn't run", (await page.evaluate(() => window.stolen)) === undefined && textOf(files, findByPath(files, "docs/images/logo.svg").id).toString() === SVG);
  await atEnd(b);
  await drop(b, [["", "text/html", '<p>See <img src="https://spy.example/pixel.png" alt="the chart"> now</p>']], "paste");
  check("a pasted page's picture from elsewhere is a link", await ok(text(page).getByRole("link", { name: "the chart" }).waitFor()));
  check("and no one's browser asked for it", outside.length === 0, outside.join(" "));

  // Everything as Markdown.
  const markdown = await (async () => {
    await sleep(500);
    return written();
  })();
  for (const [what, expected] of [
    ["the diagram", "```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n  B --> C[Third]\n```"],
    ["the formula", "$$\n\\frac{a_1}{b^2}\n$$"],
    ["the one in a line, beside plain dollars", "So $a_1 \\cdot b$ costs \\$5 and 10\\$ here."],
    ["the code", "```python\n" + lines + "\n```"],
    ["the picture and its width", '<img src="art/orange.png" alt="An orange box" width="50%">'],
    ["the one from a device", "![A blue square](docs/images/photo.png)"],
  ])
    check(`Markdown has ${what}`, markdown.includes(expected), markdown.includes(expected) ? "" : markdown.slice(0, 900));

  await page.getByRole("button", { name: "More page actions" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Download as Markdown" }).click()]);
  const saved = readFileSync(await download.path(), "utf8");
  check("a page downloads as Markdown", download.suggestedFilename() === "Live blocks.md" && saved.replace("# Live blocks", "# T") === markdown);
  await page.getByRole("button", { name: "New page" }).first().click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: /Import Markdown/ }).click()]);
  await chooser.setFiles({ name: "again.md", mimeType: "text/markdown", buffer: Buffer.from(saved.replace("# Live blocks", "# Imported")) });
  const imported = () => [...pages.getMap("pages")].find(([, entry]) => entry.get("title") === "Imported")?.[0];
  check("and comes in again as a page, with its title", (await until(() => Boolean(imported()))) && (await ok(page.getByRole("textbox", { name: "Page title" }).getByText("Imported").waitFor())));
  const copy = await connect(`page:${imported()}`);
  check("with every block as it was", written(copy) === markdown, written(copy).slice(0, 600));
  check("drawn like the first", (await ok(drawing(page).waitFor())) && (await drawn(page, "An orange box")));
  await page.getByRole("complementary", { name: "Pages" }).getByText("Live blocks").first().click();
  await drawing(page).waitFor();

  // What the page itself keeps: enough to draw each block for someone who has only the page, and nothing about anyone.
  const nodes = (parent) => parent.toArray().flatMap((each) => (each instanceof Y.XmlElement ? [{ name: each.nodeName, attrs: each.getAttributes() }, ...nodes(each)] : []));
  const kept = nodes(live.getXmlFragment("content"));
  const pictures = kept.filter(({ name }) => name === "roomImage").map(({ attrs }) => attrs);
  check("a picture keeps its file, its bytes' hash, its words and its width", pictures.length === 4 && pictures.every((attrs) => /^[0-9a-f]{64}$/.test(attrs.sha256) && flatten(listTree(files)).some((file) => file.id === attrs.fileId)), JSON.stringify(pictures));
  const known = ["fileId", "path", "sha256", "type", "alt", "width", "blockId", "blockMoveToken", "language", "tex", "level"];
  const me = (await (await call("GET", "/api/me")).json()).user.id;
  check("and no block keeps who made or ran it, or what it printed", kept.every(({ attrs }) => Object.keys(attrs).every((key) => known.includes(key))) && ![me, second, "hello from the room"].some((word) => JSON.stringify(kept).includes(word)), [...new Set(kept.flatMap(({ attrs }) => Object.keys(attrs)))].join(" "));

  // Saved versions.
  await page.getByRole("button", { name: "Version history" }).click();
  await page.getByRole("button", { name: /Save a version|Save version/ }).first().click();
  const versions = page.getByRole("list", { name: "Versions" }).getByRole("button");
  await versions.first().waitFor();
  await sleep(500);
  await picture(b, "A blue square").click();
  await b.getByRole("button", { name: "Remove picture" }).click();
  check("a picture can be removed", await ok(picture(page, "A blue square").waitFor({ state: "detached" })));
  await versions.first().click();
  const version = page.locator(".cc-doc-content[aria-label='Saved version']");
  check("a saved version shows its diagram, code and pictures", (await ok(version.getByRole("img", { name: /^Diagram/ }).waitFor())) && (await ok(version.getByRole("img", { name: "A blue square" }).waitFor())));
  check("but runs and changes nothing", (await version.getByRole("button", { name: "Run" }).count()) === 0 && (await version.getByRole("combobox").count()) === 0);
  await shot(page, "saved-version");
  await page.getByRole("button", { name: "Restore this version" }).click();
  check("restoring brings them back for both", (await drawn(b, "A blue square")) && (await until(() => written() === markdown)));
  await page.getByRole("button", { name: "Close version history" }).click();

  // Who may do what. The server decides: a socket of test2's own says what the page wouldn't let them.
  const blockId = () => live.getXmlFragment("content").toArray().find((each) => each.nodeName === "codeBlock" && each.getAttribute("language") === "python").getAttribute("blockId");
  const socket = io(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { cookie: await cookieOf(guest.context), origin: new URL(BASE).origin } });
  await new Promise((resolve, reject) => (socket.on("connect", resolve), socket.on("connect_error", reject)));
  await socket.emitWithAck("room:join", room);
  const asked = (what) => socket.timeout(60_000).emitWithAck("run:start", { roomId: room, stateVector: "", ...what });
  const gone = await asked({ block: { page: pageId, id: "nothing" } });
  check("a block that isn't on the page can't run", gone.ok === false && /isn't on the page/.test(gone.error), gone.error);
  const sneaky = await asked({ block: { page: pageId, id: blockId(), code: "print('mine')", language: "bash" } });
  check("code sent with a run is ignored: only the page's runs", sneaky.ok === true && sneaky.data.command === "python3 snippet.py" && (await ok(output(page).getByText("hello from the room").waitFor({ timeout: 60_000 }))));
  const both = await asked({ path: "helper.py", block: { page: pageId, id: blockId() } });
  check("nor is a run of two things one", both.ok === false, both.error);

  await role("viewer");
  check("a viewer sees the page without a way to change it", (await until(async () => (await text(b).getAttribute("contenteditable")) === "false")) && (await until(async () => (await text(b).getByRole("combobox").count()) === 0)) && (await drawing(b).isVisible()));
  check("without Run", (await text(b).getByRole("button", { name: "Run" }).count()) === 0);
  await picture(b, "An orange box").click();
  check("without the picture's controls", (await b.getByRole("group", { name: "Picture" }).count()) === 0);
  if ((await block(b, "diagram").getByRole("button", { name: "Show text" }).count()) > 0) await block(b, "diagram").getByRole("button", { name: "Show text" }).click();
  check("but may read a diagram's text", await block(b, "diagram").locator("pre").isVisible());
  await sleep(500);
  const refused = await asked({ block: { page: pageId, id: blockId() } });
  check("and the server refuses their run", refused.ok === false && /can't run code/.test(refused.error), refused.error);
  const upload = await guest.context.request.post(`${BASE}/api/rooms/${room}/blobs?name=x.png&type=image%2Fpng`, { headers: { origin: BASE, "content-type": "application/octet-stream" }, data: orange });
  check("and their picture", upload.status() === 403, upload.status());
  await shot(b, "viewer");
  socket.disconnect();

  // Dark, and a phone.
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(1200);
  await text(page).evaluate((element) => element.closest(".overflow-y-auto").scrollTo(0, 0));
  await shot(page, "dark-top");
  await text(page).evaluate((element) => element.closest(".overflow-y-auto").scrollTo(0, 900));
  await sleep(500);
  await shot(page, "dark-below");
  await b.setViewportSize({ width: 390, height: 844 });
  await role("editor");
  await until(async () => (await text(b).getAttribute("contenteditable")) === "true");
  await sleep(800);
  const list = b.getByRole("complementary", { name: "Pages" });
  check("on a phone the page has the width, not its list", !(await list.isVisible()) && (await text(b).boundingBox()).width > 280, JSON.stringify(await text(b).boundingBox()));
  await b.getByRole("button", { name: "Show page list" }).click();
  await list.getByText("Live blocks").first().click();
  check("the list goes once a page is picked", (await ok(list.waitFor({ state: "detached" }))) && (await ok(text(b).waitFor())));
  const wide = () => b.evaluate(() => document.documentElement.scrollWidth);
  check("on a phone nothing scrolls sideways", (await wide()) <= 390, await wide());
  await shot(b, "phone-top");
  await picture(b, "An orange box").scrollIntoViewIfNeeded();
  await picture(b, "An orange box").click();
  await b.getByRole("textbox", { name: "What the picture shows" }).waitFor();
  check("a picture's controls fit there", (await wide()) <= 390 && (await b.getByRole("button", { name: "Remove picture" }).boundingBox()).x + 24 <= 390);
  // The page's selection lies over the box: words in the colour of selected text would be white on white there.
  check("what it shows can be read there", await b.getByRole("textbox", { name: "What the picture shows" }).evaluate((box) => box.value === "An orange box" && getComputedStyle(box, "::selection").color === getComputedStyle(box).color));
  await shot(b, "phone-picture");
  await code(b).scrollIntoViewIfNeeded();
  await shot(b, "phone-code");

  // Into another room: the files are the first room's, so they come along.
  const purple = SVG.replaceAll("teal", "purple");
  const logo = textOf(files, findByPath(files, "docs/images/logo.svg").id);
  files.transact(() => (logo.delete(0, logo.length), logo.insert(0, purple)));
  const other = await (await call("POST", "/api/rooms", { name: "Docs pictures", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  elsewhere = other.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: elsewhere, inviteToken: other.inviteToken });
  await call("PATCH", `/api/rooms/${elsewhere}/people/${second}`, { role: "editor" });
  const [away, beside] = [await owner.context.newPage(), await guest.context.newPage()];
  for (const who of [away, beside]) {
    who.setDefaultTimeout(20_000);
    await who.goto(`${BASE}/rooms/${elsewhere}`);
    await who.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
    await openApp(who, "Docs");
  }
  await away.getByRole("button", { name: "New page" }).first().click();
  await away.getByRole("menuitem", { name: /Empty page/ }).click();
  await away.getByRole("textbox", { name: "Page title" }).fill("Copied");
  await away.getByRole("textbox", { name: "Page title" }).press("Enter");
  await beside.getByRole("complementary", { name: "Pages" }).getByText("Copied").first().click();
  await text(beside).waitFor();
  const theirFiles = await connect("files", elsewhere);
  const [copied] = [...(await connect("pages", elsewhere)).getMap("pages").keys()];
  const there = await connect(`page:${copied}`, elsewhere);
  const picturesThere = () => nodes(there.getXmlFragment("content")).filter(({ name }) => name === "roomImage").map(({ attrs }) => attrs);
  await page.emulateMedia({ colorScheme: "light" });
  await page.bringToFront();
  await atEnd(page);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await away.bringToFront();
  await text(away).click();
  await away.keyboard.press("Control+v");
  check("pictures pasted in another room are drawn there", (await drawn(away, "An orange box")) && (await drawn(away, "A blue square")) && (await drawn(away, "logo.svg")));
  check("for the other people on that page too, without opening it again", (await drawn(beside, "An orange box")) && (await drawn(beside, "logo.svg")));
  const names2 = () => flatten(listTree(theirFiles)).filter((file) => file.path.startsWith("docs/images/")).map((file) => file.name).sort().join();
  check("as files of that room, each once", (await until(() => names2() === "logo.svg,orange.png,photo.png")) && picturesThere().length === 4 && picturesThere().every((attrs) => flatten(listTree(theirFiles)).some((file) => file.id === attrs.fileId)), [names2(), JSON.stringify(picturesThere())].join(" "));
  check("with their words and width", picturesThere().some((attrs) => attrs.alt === "An orange box" && Number(attrs.width) === 50));
  check("a drawing that was changed since comes as it is now", textOf(theirFiles, findByPath(theirFiles, "docs/images/logo.svg").id).toString() === purple);
  await shot(away, "pictures-in-another-room");
  await away.keyboard.press("Control+z");
  check("one Undo takes the paste back, pictures and all", await until(() => picturesThere().length === 0), JSON.stringify(picturesThere()));
  await away.keyboard.press("Control+Shift+z");
  check("and Redo brings them back, still this room's", (await until(() => picturesThere().length === 4)) && (await drawn(away, "An orange box")) && picturesThere().every((attrs) => flatten(listTree(theirFiles)).some((file) => file.id === attrs.fileId)), JSON.stringify(picturesThere()));

  // Someone who can't see the first room any more.
  await b.setViewportSize({ width: 1280, height: 800 });
  await b.bringToFront();
  await atEnd(b);
  await drop(b, [["late.png", "image/png", [...png(60, 60, [180, 0, 60])]]], "paste");
  await drawn(b, "late.png");
  await picture(b, "late.png").click();
  await b.keyboard.press("Control+c");
  const left = await call("DELETE", `/api/rooms/${room}/people/${second}`);
  // Their browser may keep what it has shown them.
  await (await guest.context.newCDPSession(beside)).send("Network.clearBrowserCache");
  await beside.bringToFront();
  await atEnd(beside);
  await beside.keyboard.press("Control+v");
  check("a picture doesn't come from a room that whoever pastes it can't see, and they're told", left.ok() && (await ok(beside.getByText(/late\.png couldn't come along/).waitFor())) && (await ok(text(beside).getByText("This picture isn't in the room any more.").waitFor())) && names2() === "logo.svg,orange.png,photo.png", [left.status(), names2()].join(" "));
  await shot(beside, "picture-left-behind");
  check("nothing on these screens is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 900));
  await page?.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/docs-live-blocks-failed.png` }).catch(() => {});
} finally {
  for (const peer of peers) peer.close();
  if (elsewhere && !process.env.KEEP) await call("DELETE", `/api/rooms/${elsewhere}`);
  if (room && !process.env.KEEP) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  else console.log("kept", room);
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
