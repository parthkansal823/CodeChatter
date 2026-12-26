/** Exercise shared design styles through two real users, rendering, handoff and exports; always remove the suite's own design. */
// From apps/web with the existing dev stack: node test/canvas-styles.e2e.mjs
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { randomId } from "@codechatter/workspace-model";
import * as Y from "yjs";
import { BASE, ROOM, check, finish, launch, openApp } from "./browser.mjs";

const WebSocket = createRequire(new URL("../../collab/package.json", import.meta.url))("ws");
const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, label, timeout = 20_000) {
  const end = Date.now() + timeout;
  do { if (await probe()) return; await pause(70); } while (Date.now() < end);
  throw new Error(`Timed out: ${label}`);
}

/** Authenticated same-origin peers inspect shared data and clean only the preallocated fixture id. */
async function connect(context, kind) {
  const cookie = (await context.cookies(BASE)).map((entry) => `${entry.name}=${entry.value}`).join("; ");
  class CookieSocket extends WebSocket {
    constructor(url, protocols) { super(url, protocols, { headers: { cookie, origin: new URL(BASE).origin } }); }
  }
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: `${BASE.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket, maxAttempts: 2 });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name: `room:${ROOM}:${kind}`, document: doc, token: "session" });
  const close = () => { provider.destroy(); socket.destroy(); doc.destroy(); };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Style fixture peer did not sync")), 20_000);
      provider.on("synced", () => { clearTimeout(timer); resolve(); });
      provider.on("authenticationFailed", () => { clearTimeout(timer); reject(new Error("Style fixture peer refused")); });
      provider.attach();
    });
  } catch (error) { close(); throw error; }
  return { doc, provider, close };
}

if (ROOM !== "E2ETST") throw new Error("This suite only changes the seeded E2ETST room");
const title = `Styles ${Date.now().toString(36)}`;
const { browser, errors, signIn } = await launch();
const peers = [];
let first, second, list, canvas, designId;
let stage = "sign in";
const surface = (page) => page.locator("[data-canvas]:visible").first();
const shape = (page, id) => surface(page).locator(`[data-shape-id="${id}"]`);
const snapshot = () => canvas.doc.getMap("shapes").toJSON();
const catalog = () => canvas.doc.getMap("styles").toJSON();
const row = (page, id) => page.getByRole("complementary", { name: "Styles", exact: true }).locator(`[data-style-id="${id}"]`);
async function select(page, id) {
  await page.getByRole("button", { name: /^Select/ }).first().click();
  const box = await shape(page, id).boundingBox();
  if (!box) throw new Error("Expected a visible fixture shape");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function paintIs(page, id, token) {
  return shape(page, id).locator("rect").first().evaluate((rect, value) => {
    const probe = document.createElement("span");
    probe.style.color = value; document.body.append(probe);
    const expected = getComputedStyle(probe).color; probe.remove();
    return getComputedStyle(rect).fill === expected;
  }, token);
}
async function colour(page, id, name, swatch) {
  await row(page, id).getByRole("button", { name: new RegExp(`^Style colour ${name}:`) }).click();
  await page.getByRole("group", { name: `Style colour ${name} colours`, exact: true }).getByRole("button", { name: swatch, exact: true }).click();
  await page.keyboard.press("Escape");
}
async function exportAs(page, format) {
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: format, exact: true }).or(dialog.getByRole("button", { name: format, exact: true })).first().click();
  await dialog.getByRole("radio", { name: "Everything", exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
  return readFileSync(await download.path());
}
async function audit(page, name) {
  await page.evaluate(axe);
  const rules = await page.evaluate(async () => {
    const found = await window.axe.run({ include: [["aside[aria-label='Styles']"], ["aside[aria-label='Properties']"]] }, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"],
    });
    return found.violations.map((rule) => rule.id);
  });
  check(name, rules.length === 0, rules.join(", "));
}

try {
  first = await signIn("test1@codechatter.local", { width: 1680, height: 1050 });
  second = await signIn("test2@codechatter.local", { width: 1680, height: 1050 });
  list = await connect(first.context, "designs"); peers.push(list);
  for (const user of [first, second]) await openApp(user.page, "Design");
  stage = "create disposable design";
  designId = randomId();
  list.doc.getMap("items").set(designId, new Y.Map(Object.entries({ name: title, createdAt: Date.now(), createdBy: null, trashedAt: null })));
  await first.page.getByText(title, { exact: true }).first().click();
  await surface(first.page).waitFor({ timeout: 30_000 });
  canvas = await connect(first.context, `design:${designId}`); peers.push(canvas);
  await second.page.getByText(title, { exact: true }).first().click();
  await surface(second.page).waitFor({ timeout: 30_000 });
  stage = "draw two rectangles";
  for (const [index, x] of [70, 230].entries()) {
    await first.page.getByRole("button", { name: /^Rectangle/ }).first().click();
    const box = await surface(first.page).boundingBox();
    await first.page.mouse.move(box.x + x, box.y + 100); await first.page.mouse.down();
    await first.page.mouse.move(box.x + x + 100, box.y + 180, { steps: 8 }); await first.page.mouse.up();
    await until(() => Object.keys(snapshot()).length === index + 1, "draw synchronizes");
  }
  const ids = Object.keys(snapshot());
  check("one user draws two shared rectangles", ids.length === 2);
  stage = "make and apply fill style";
  await select(first.page, ids[0]);
  await first.page.getByRole("button", { name: "Fill styles", exact: true }).click();
  await first.page.getByLabel("Fill style name", { exact: true }).fill("Brand blue");
  await first.page.getByRole("button", { name: "Make a style", exact: true }).click();
  await until(() => !!snapshot()[ids[0]].fillStyle, "new style linked");
  const styleId = snapshot()[ids[0]].fillStyle;
  await select(first.page, ids[1]);
  await first.page.getByRole("button", { name: "Fill styles", exact: true }).click();
  await first.page.getByRole("button", { name: "Apply fill style Brand blue", exact: true }).click();
  await until(() => snapshot()[ids[1]].fillStyle === styleId, "second shape linked");
  check("both shapes refer to one shared colour style", catalog()[styleId].kind === "colour");
  await until(async () => (await row(second.page, styleId).textContent()).includes("2 shapes"), "peer usage count");
  check("peer sees the named style and two-shape usage", true);
  const rawBefore = ids.map((id) => JSON.stringify(snapshot()[id]));
  stage = "peer changes shared colour";
  await colour(second.page, styleId, "Brand blue", "Sky");
  await until(() => catalog()[styleId].value === "var(--p-3)", "peer changes style");
  await until(async () => (await Promise.all([first, second].flatMap((user) => ids.map((id) => paintIs(user.page, id, "var(--p-3)"))))).every(Boolean), "both rectangles update for both users");
  check("both users see both rectangles use the new theme colour", true);
  check("changing a style never rewrites its shapes", ids.every((id, index) => JSON.stringify(snapshot()[id]) === rawBefore[index]));
  check("properties show the style name instead of its raw fill", await first.page.getByText("Fill style: Brand blue", { exact: true }).isVisible() && !(await first.page.getByRole("button", { name: /^Fill:/ }).count()));
  stage = "detach and edit again";
  await select(first.page, ids[0]);
  await first.page.getByRole("button", { name: "Fill styles", exact: true }).click();
  await first.page.getByRole("button", { name: "Detach fill style", exact: true }).click();
  await until(() => !snapshot()[ids[0]].fillStyle && snapshot()[ids[0]].fill === "var(--p-3)", "detach materializes fill");
  check("detaching keeps the current colour and removes only the link", snapshot()[ids[1]].fillStyle === styleId);
  await colour(second.page, styleId, "Brand blue", "Iris");
  await until(async () => (await Promise.all([first, second].map(async (user) => await paintIs(user.page, ids[0], "var(--p-3)") && await paintIs(user.page, ids[1], "var(--p-2)")))).every(Boolean), "only linked rectangle changes");
  check("detached shapes stay fixed while linked shapes keep following", true);
  stage = "undo one local style edit";
  await surface(second.page).focus(); await second.page.keyboard.press("Control+z");
  await until(() => catalog()[styleId].value === "var(--p-3)", "undo restores prior style value");
  await until(async () => (await Promise.all([first, second].map((user) => paintIs(user.page, ids[1], "var(--p-3)")))).every(Boolean), "undo visible for both");
  check("one undo restores style value without undoing the other person's detach", !snapshot()[ids[0]].fillStyle && snapshot()[ids[1]].fillStyle === styleId);
  stage = "rename, CSS handoff and exports";
  const rename = row(second.page, styleId).getByLabel("Style name Brand blue", { exact: true });
  await rename.fill("Brand sky"); await rename.press("Enter");
  await until(() => catalog()[styleId].name === "Brand sky", "rename synchronizes");
  await select(first.page, ids[1]);
  await first.page.getByText("Fill style: Brand sky", { exact: true }).waitFor();
  check("renaming updates linked style names for the peer", true);
  await first.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE).origin });
  await first.page.getByRole("button", { name: "Copy CSS", exact: true }).click();
  let css = "";
  await until(async () => { css = await first.page.evaluate(() => navigator.clipboard.readText()); return css.includes("--brand-sky:"); }, "CSS clipboard write");
  check("Copy CSS includes the named variable and its value", /--brand-sky:/.test(css) && /background: var\(--brand-sky\)/.test(css));
  const svg = (await exportAs(first.page, "SVG")).toString();
  const tokenColour = await shape(first.page, ids[1]).locator("rect").first().evaluate((rect) => getComputedStyle(rect).fill);
  // Normalize through pixels: CSS may retain oklch while export writes the same colour as hex.
  check("SVG export uses each styled rectangle's resolved fill", await first.page.evaluate(({ svg, expected }) => {
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (value) => { context.clearRect(0, 0, 1, 1); context.fillStyle = value; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
    const target = rgba(expected);
    return [...parsed.querySelectorAll("rect[fill]")].filter((rect) => rgba(rect.getAttribute("fill")).every((value, index) => Math.abs(value - target[index]) <= 1)).length >= 2;
  }, { svg, expected: tokenColour }));
  check("styled PNG export is a real image", (await exportAs(first.page, "PNG")).subarray(1, 4).toString() === "PNG");
  check("styled PDF export is a real document", (await exportAs(first.page, "PDF")).subarray(0, 5).toString() === "%PDF-");
  await audit(first.page, "shared colour style controls pass accessibility");
  stage = "text style controls";
  const textId = `styles-text-${designId}`;
  canvas.doc.getMap("shapes").set(textId, new Y.Map(Object.entries({ type: "text", x: 70, y: 260, text: "Shared\ntext", name: "Shared text", fontSize: 16, fontWeight: 400, lineHeight: 21, fill: "var(--foreground)" })));
  await shape(first.page, textId).waitFor();
  await select(first.page, textId);
  await first.page.getByRole("button", { name: "Text styles", exact: true }).click();
  await first.page.getByLabel("Text style name", { exact: true }).fill("Body");
  await first.page.getByRole("button", { name: "Make a style", exact: true }).click();
  await until(() => !!snapshot()[textId].textStyle, "text style linked");
  const textStyleId = snapshot()[textId].textStyle;
  for (const [label, value] of [["Style size Body", "28"], ["Style weight Body", "700"], ["Style line height Body", "40"]]) {
    const input = row(second.page, textStyleId).getByLabel(label, { exact: true });
    await input.fill(value); await input.press("Enter");
  }
  await until(async () => (await Promise.all([first, second].map(async (user) => {
    const text = shape(user.page, textId).locator("text").first();
    const spans = text.locator("tspan");
    return await text.getAttribute("font-size") === "28" && await text.getAttribute("font-weight") === "700" && Number(await spans.nth(1).getAttribute("y")) - Number(await spans.nth(0).getAttribute("y")) === 40;
  }))).every(Boolean), "text settings render for both users");
  check("peer text style size, weight and line height render for both users", snapshot()[textId].fontSize === 16 && snapshot()[textId].lineHeight === 21);
  await audit(first.page, "shared text style controls pass accessibility");
  stage = "delete while used";
  await row(second.page, styleId).getByRole("button", { name: "Delete style Brand sky", exact: true }).click();
  await until(() => !snapshot()[ids[1]].fillStyle && snapshot()[ids[1]].fill === "var(--p-3)", "delete preserves last fill");
  await until(async () => await row(first.page, styleId).count() === 0, "deleted style hidden on peer");
  check("deleting a used style keeps the last appearance and clears links", await paintIs(first.page, ids[1], "var(--p-3)"));
} catch (error) {
  check(`styles browser flow: ${stage}`, false, error.message);
} finally {
  try {
    try {
      if (designId && !canvas) { canvas = await connect(first.context, `design:${designId}`); peers.push(canvas); }
      if (canvas) canvas.doc.transact(() => { canvas.doc.getMap("shapes").clear(); canvas.doc.getMap("styles").clear(); });
    } finally {
      if (list && designId) {
        list.doc.getMap("items").delete(designId);
        await until(() => !list.provider.hasUnsyncedChanges, "owned design deletion acknowledged");
      }
    }
    await until(() => peers.every((peer) => !peer.provider.hasUnsyncedChanges), "fixture cleanup acknowledged");
    check("owned styles, shapes and design removed even after failure", (!canvas || canvas.doc.getMap("shapes").size === 0 && canvas.doc.getMap("styles").size === 0) && (!list || !designId || !list.doc.getMap("items").has(designId)));
  } catch (error) { check("owned style fixture cleanup", false, error.message); }
  for (const peer of peers.reverse()) peer.close();
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
