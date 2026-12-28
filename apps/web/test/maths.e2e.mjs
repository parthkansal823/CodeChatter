// Formulas in a README's preview, drawn with KaTeX: in a line, on their own and in a ```math block; money and code left alone; mistakes said in
// plain words with the source kept; nothing in a formula able to add a link, a picture or a script, or to reach over the page; and on a phone.
// Docs, published pages and notebooks draw them with the same code, checked in docs-live-blocks, published and notebook.
//   node test/maths.e2e.mjs        (from apps/web, with the dev stack running)
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROOM, check, finish, launch, sleep } from "./browser.mjs";

if (ROOM !== "E2ETST") throw new Error("This suite only changes seeded E2ETST files");
const name = `maths_${Date.now().toString(36)}.md`;
const source = String.raw`# Maths

The area is $\pi r^2$ and it costs $5 or 10$ here, with \$1 off.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

~~~math
\sum_{i=1}^{n} i
~~~

Code stays: ${"`$HOME/$USER`"}.

$$
\frac{a
$$

$$
\href{javascript:window.top.__maths=1}{press}
$$

A line with $\kern-90em \text{reaching out}$ in it.

$$
${"a_{1} + ".repeat(80)}z
$$
`;

const { browser, errors, signIn } = await launch();
const ok = (promise) => promise.then(() => true, () => false);
const row = (page) => page.getByRole("tree", { name: "Files", exact: true }).getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
let page;
let owner;
let created = false;

try {
  owner = await signIn("test1@codechatter.local");
  page = owner.page;
  page.setDefaultTimeout(20_000);
  const fonts = [];
  page.on("response", (response) => /KaTeX.*\.woff2/.test(response.url()) && fonts.push(response.status()));
  const drawers = () => page.evaluate(() => document.querySelectorAll(".katex").length);
  await owner.context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByPlaceholder("name.ext").fill(name);
  await page.getByPlaceholder("name.ext").press("Enter");
  created = true;
  await page.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }).waitFor();
  const code = page.locator(".monaco-editor .view-lines:visible").first();
  await page.evaluate((value) => navigator.clipboard.writeText(value), source);
  // The new file's editor takes a moment to replace the one before it.
  for (let tries = 0; tries < 10 && !(await code.innerText()).includes("Maths"); tries += 1) {
    await sleep(400);
    if ((await code.innerText()).trim()) continue;
    await code.click();
    await page.keyboard.press("Control+v");
  }
  check("nothing is drawn before there's a preview", (await drawers()) === 0);
  await page.keyboard.press("Control+k");
  await page.keyboard.press("v");

  const preview = page.getByRole("region", { name: `Preview of ${name}`, exact: true });
  const formulas = preview.getByRole("group", { name: "Formula" });
  await preview.locator(".katex-display").first().waitFor();
  check("a formula in a line is drawn in it", (await preview.locator("p", { hasText: "The area is" }).locator(".katex").count()) === 1);
  check("money and an escaped dollar stay as they are", /costs \$5 or 10\$ here, with \$1 off/.test(await preview.locator("p", { hasText: "The area is" }).innerText()));
  check("formulas on their own are drawn, the ```math one too", (await formulas.nth(0).locator("mfrac").count()) === 1 && (await formulas.nth(1).locator("munderover").count()) === 1);
  check("screen readers get MathML, not the drawing", (await formulas.nth(0).locator("math").count()) === 1 && (await formulas.nth(0).locator(".katex-html").getAttribute("aria-hidden")) === "true");
  check("KaTeX's fonts load", await ok(page.evaluate(() => document.fonts.ready.then(() => { if (![...document.fonts].some((font) => /KaTeX/.test(font.family) && font.status === "loaded")) throw new Error(); }))) && fonts.every((status) => status < 400), fonts.join());
  check("dollars in code stay code", (await preview.locator("code", { hasText: "$HOME/$USER" }).count()) === 1);
  check("a mistake says what it is, with what was written", (await preview.getByText("It ends too early: a } is missing.").isVisible()) && (await preview.getByText("\\frac{a", { exact: true }).isVisible()));
  check("a formula can't add a link", (await preview.getByText("\\href isn't a command that can be drawn here.").isVisible()) && (await preview.locator("a").count()) === 0);
  const reaching = preview.locator("p", { hasText: "A line with" }).locator("span").first();
  check("one that moves its text away doesn't draw over the page", (await reaching.evaluate((span) => getComputedStyle(span).clipPath)).startsWith("inset("));
  const wide = formulas.last();
  check("a wide one scrolls by itself", await wide.evaluate((box) => box.scrollWidth > box.clientWidth && box.closest("article").scrollWidth <= box.closest("article").clientWidth + 1));
  await wide.focus();
  await page.keyboard.press("ArrowRight");
  check("with the keyboard too", await ok(page.waitForFunction((box) => box.scrollLeft > 0, await wide.elementHandle(), { timeout: 5_000 })));

  await code.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n\nLast: $e^{i\\pi}$");
  check("what's typed is drawn as it's typed", await ok(preview.locator("p", { hasText: "Last:" }).locator(".katex").waitFor()));
  await page.screenshot({ path: join(tmpdir(), "maths-preview.png") });
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), "maths-failed.png") }).catch(() => {});
  check("the suite ran to the end", false, String(error.stack).slice(0, 700));
} finally {
  if (created) {
    await row(page).focus().catch(() => {});
    await row(page).press("Delete").catch(() => {});
    check("its file is removed", await ok(row(page).waitFor({ state: "detached", timeout: 10_000 })));
  }
  await owner?.context.close().catch(() => {});
  await browser.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
finish();
