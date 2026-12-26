/** Files' and folders' icons, as VS Code shows them: the explorer, tabs, breadcrumbs, Go to file and Search, a name being typed, and light and dark. A disposable room. */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, sleep } from "./browser.mjs";

const browser = await launch();
let room = null;
let call;
try {
  const { page } = await browser.signIn("test1@codechatter.local");
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  const missing = [];
  const asked = [];
  page.on("response", (response) => {
    if (!response.url().includes("/file-icons/")) return;
    asked.push(response);
    if (!response.ok()) missing.push(`${response.status()} ${response.url()}`);
  });
  call = (method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  room = (await (await call("POST", "/api/rooms", { name: "Icons room", description: "", templateId: "react", visibility: "private", joinPolicy: "invite" })).json()).id;

  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${BASE}/rooms/${room}`);
  const tree = page.getByRole("tree").first();
  await tree.getByRole("treeitem", { name: "package.json" }).waitFor({ timeout: 90_000 });
  /** The drawing a row shows, once it's really there. */
  const icon = (scope) =>
    scope.locator("img[src^='/file-icons/']:visible").first().evaluate(async (image) => {
      await image.decode().catch(() => {});
      return image.naturalWidth > 0 ? image.getAttribute("src").slice("/file-icons/".length, -".svg".length) : `broken: ${image.src}`;
    });
  const row = (name) => tree.getByRole("treeitem", { name, exact: true });

  const src = row("src");
  if ((await src.getAttribute("aria-expanded")) === "true") await src.click();
  const closed = await icon(src);
  await src.click();
  check("a folder has its own icon, closed and open", closed === "folder-src" && (await icon(src)) === "folder-src-open", closed);
  const names = await tree.getByRole("treeitem").evaluateAll((rows) => rows.map((each) => each.textContent.trim()));
  const shown = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await icon(row(name))])));
  check("each file has its language's or its tool's", shown["package.json"] === "nodejs" && shown["index.html"] === "html" && Object.entries(shown).some(([name, is]) => /\.jsx$/.test(name) && is === "react") && !Object.values(shown).some((is) => is.startsWith("broken")), JSON.stringify(shown));

  const script = names.find((name) => /\.jsx$/.test(name));
  await row(script).click();
  const tab = page.getByRole("tab", { name: new RegExp(script.replace(".", "\\.")) }).first();
  await tab.waitFor();
  check("the tab and the breadcrumbs have the same one", (await icon(tab)) === "react" && (await icon(page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("button", { name: `Outline of ${script}` }))) === "react");

  await page.getByRole("button", { name: "New file" }).first().click();
  const name = page.getByPlaceholder("name.ext");
  const draft = name.locator("xpath=..");
  const before = await icon(draft);
  await name.fill("Dockerfile");
  await draft.locator("img[src='/file-icons/docker.svg']").waitFor();
  await name.fill("deploy.py");
  await draft.locator("img[src='/file-icons/python.svg']").waitFor();
  check("a new file's icon follows its name as it's typed", before === "file");
  await name.press("Enter");
  await row("deploy.py").waitFor();

  await page.keyboard.press("Control+p");
  const picker = page.getByRole("dialog");
  await picker.getByRole("option", { name: /package\.json/ }).first().waitFor();
  check("Go to file has them", (await icon(picker.getByRole("option", { name: /package\.json/ }).first())) === "nodejs");
  await page.keyboard.press("Escape");

  // Some have another drawing for a light background, and only the one that shows is fetched.
  await page.getByRole("button", { name: "New file" }).first().click();
  await page.getByPlaceholder("name.ext").fill("settings.toml");
  await page.getByPlaceholder("name.ext").press("Enter");
  await row("settings.toml").waitFor();
  check("a pale icon has a darker drawing in the light theme", (await icon(row("settings.toml"))) === "toml_light" && !asked.some((response) => response.url().endsWith("/toml.svg")));
  await page.screenshot({ path: join(tmpdir(), "file-icons-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await row("settings.toml").waitFor({ timeout: 60_000 });
  check("and its usual one in the dark", (await icon(row("settings.toml"))) === "toml");
  await sleep(1500);
  await page.screenshot({ path: join(tmpdir(), "file-icons-dark.png") });

  check("every drawing was found, and is kept for the next visit", missing.length === 0 && asked.length > 0 && asked.every((response) => (response.headers()["cache-control"] ?? "").includes("max-age=604800")), missing[0] ?? asked[0]?.headers()["cache-control"]);
  check("they say nothing to a screen reader, as the name does", (await row("package.json").locator("img:not([aria-hidden='true'])").count()) === 0);
  check("no page errors", errors.length === 0, errors[0]);
} catch (error) {
  check("the test ran to its end", false, error.message.split("\n").slice(0, 4).join(" "));
} finally {
  if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  await browser.browser.close();
  finish();
}
