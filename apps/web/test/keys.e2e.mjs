// Emmet and Vim (roadmap §14 A): in an HTML file an Emmet abbreviation expands from the completions, and in
// CSS a property abbreviation does too; with Vim key bindings on (from the palette), the editor starts in
// normal mode, `i` types, Escape goes back, `dd` deletes a line, `u` undoes, `:w` says it's saved, and turning
// them off gives the usual keys back. Emacs key bindings, from Settings: killing and yanking, the mark and
// region, M-y, undo, C-x C-s, and the mark staying put while another person types above it. The test's files have a stamp in their names and are deleted at the end.
//   node test/keys.e2e.mjs        (from apps/web, with the dev stack running)
import { tmpdir } from "node:os";
import { join } from "node:path";

import { check, finish, launch } from "./browser.mjs";

const stamp = Date.now().toString(36);
const html = `ky_${stamp}.html`;
const css = `ky_${stamp}.css`;
const txt = `ky_${stamp}.txt`;
const emacsTxt = `ky_${stamp}_emacs.txt`;
const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const { browser, errors, signIn } = await launch();
const { page: a } = await signIn("test1@codechatter.local");
const created = [];

async function newFile(name) {
  await a.getByRole("button", { name: "New file" }).click();
  await a.getByPlaceholder("name.ext").fill(name);
  await a.getByPlaceholder("name.ext").press("Enter");
  await a.getByRole("tab", { name: new RegExp(escape(name)) }).waitFor({ timeout: 15_000 });
  created.push(name);
  await a.locator(".monaco-editor .view-lines").first().click();
  await a.keyboard.press("Control+a");
  await a.keyboard.press("Delete");
}
/** The editor's text from its rendered lines, in order. */
const code = () =>
  a.evaluate(() =>
    [...(document.querySelector(".monaco-editor .view-lines")?.querySelectorAll(".view-line") ?? [])]
      .sort((x, y) => parseFloat(x.style.top) - parseFloat(y.style.top))
      .map((line) => line.textContent.replace(/ /g, " "))
      .join("\n")
      .trimEnd(),
  );
async function command(name) {
  await a.keyboard.press("F1");
  await a.getByRole("dialog", { name: "Command palette" }).waitFor({ timeout: 5_000 });
  await a.keyboard.type(name);
  await a.keyboard.press("Enter");
}
async function eventually(test, timeout = 5_000) {
  for (const until = Date.now() + timeout; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) if (await test()) return true;
  return false;
}

try {
  // Emmet in HTML: ul>li*2 from the completions.
  await newFile(html);
  await a.keyboard.type("ul>li*2");
  const emmet = a.locator(".suggest-widget .monaco-list-row", { hasText: "Emmet" }).first();
  check("emmetOffered", await ok(emmet.waitFor({ timeout: 10_000 })), await a.locator(".suggest-widget").innerText().catch(() => "no list"));
  await emmet.click();
  check("emmetExpandsHtml", await eventually(async () => (await code()).replace(/\s+/g, "") === "<ul><li></li><li></li></ul>"), JSON.stringify(await code()));

  // Emmet in CSS: a property abbreviation.
  await newFile(css);
  await a.keyboard.type("p { m10");
  const cssEmmet = a.locator(".suggest-widget .monaco-list-row", { hasText: /margin/ }).first();
  await ok(cssEmmet.waitFor({ timeout: 10_000 }));
  await a.keyboard.press("Enter");
  check("emmetExpandsCss", await eventually(async () => (await code()).includes("margin: 10px")), JSON.stringify(await code()));

  // Vim key bindings, turned on from the palette.
  await newFile(txt);
  await a.keyboard.insertText("one\ntwo\nthree");
  await command("Turn Vim key bindings on");
  const status = a.getByLabel("Vim", { exact: true });
  check("vimStatusBar", await ok(status.waitFor({ timeout: 10_000 })));
  await a.locator(".monaco-editor .view-lines").first().click();
  await a.keyboard.press("Escape");
  await a.keyboard.press("g");
  await a.keyboard.press("g");
  await a.keyboard.type("dd");
  check("vimDeletesLine", await eventually(async () => (await code()) === "two\nthree"), JSON.stringify(await code()));
  await a.keyboard.type("u");
  check("vimUndo", await eventually(async () => (await code()) === "one\ntwo\nthree"), JSON.stringify(await code()));
  await a.keyboard.type("A!");
  check("vimInsertMode", await eventually(async () => (await code()) === "one!\ntwo\nthree") && (await status.innerText()).toUpperCase().includes("INSERT"), `${JSON.stringify(await code())} ${await status.innerText()}`);
  await a.keyboard.press("Escape");
  await a.keyboard.type(":w");
  await a.keyboard.press("Enter");
  check("vimWriteSaves", await ok(a.getByText("Saved. Changes sync as you type.").waitFor({ timeout: 5_000 })));

  await command("Turn Vim key bindings off");
  check("vimOff", await ok(status.waitFor({ state: "detached", timeout: 5_000 })));
  await a.locator(".monaco-editor .view-lines").first().click();
  await a.keyboard.press("Control+End");
  await a.keyboard.type("dd");
  check("standardKeysBack", await eventually(async () => (await code()).endsWith("threedd")), JSON.stringify(await code()));

  // Emacs key bindings, turned on in Settings, with the second person typing in the same file.
  await newFile(emacsTxt);
  await a.keyboard.insertText("one\ntwo\nthree\nfour");
  await a.keyboard.press("Control+,");
  const dialog = a.getByRole("dialog", { name: "Settings" });
  await dialog.getByLabel("Key bindings").click();
  await a.getByRole("option", { name: "Emacs", exact: true }).click();
  check("emacsHintSaysWhatBrowsersKeep", await ok(dialog.getByText(/Shift\+Delete to kill the region/).waitFor({ timeout: 5_000 })));
  await a.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  const emacs = a.getByLabel("Emacs", { exact: true });
  check("emacsStatusBar", await ok(emacs.waitFor({ timeout: 10_000 })));
  await a.locator(".monaco-editor .view-lines").first().click();
  const keys = async (...all) => {
    for (const key of all) await a.keyboard.press(key);
  };
  const reads = async (name, text) => check(name, await eventually(async () => (await code()) === text), JSON.stringify(await code()));

  await keys("Alt+Shift+<", "Control+k", "Control+k");
  await reads("emacsKillsALine", "two\nthree\nfour");
  await keys("Control+n", "Control+a", "Control+y");
  await reads("emacsYanksItLower", "two\none\nthree\nfour");
  await keys("Control+/");
  await reads("emacsUndo", "two\nthree\nfour");

  await keys("Control+Space");
  check("emacsMarkSet", (await emacs.innerText()) === "Mark set", await emacs.innerText());
  await keys("Control+n", "Shift+Delete");
  await reads("emacsKillsTheRegion", "two\nfour");
  await keys("Control+y", "Alt+y");
  await reads("emacsYankPopCycles", "two\none\nfour");
  await keys("Alt+y");
  await reads("emacsYankPopGoesRound", "two\nthree\nfour");

  await keys("Alt+Shift+<", "Alt+u", "Control+x");
  check("emacsPrefixShown", (await emacs.innerText()) === "C-x-", await emacs.innerText());
  await keys("Control+s");
  check("emacsSaves", await ok(a.getByText("Saved. Changes sync as you type.").last().waitFor({ timeout: 5_000 })));
  await reads("emacsUpcasesAWord", "TWO\nthree\nfour");

  // The mark is this person's own, and follows the text while someone else types above it.
  const { page: b } = await signIn("test2@codechatter.local");
  await b.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: new RegExp("^" + escape(emacsTxt)) }).click();
  await b.locator(".monaco-editor .view-lines").first().getByText("three").waitFor({ timeout: 15_000 });
  await keys("Control+n", "Control+a", "Control+Space", "Control+g");
  await b.locator(".monaco-editor .view-lines").first().click();
  await b.keyboard.press("Control+Home");
  await b.keyboard.insertText("zero\n");
  await reads("emacsSeesTheOtherPerson", "zero\nTWO\nthree\nfour");
  await keys("Control+e", "Shift+Delete");
  await reads("emacsMarkFollowsTheText", "zero\nTWO\n\nfour");
  check("standardKeysForTheOther", (await b.getByLabel("Emacs", { exact: true }).count()) === 0);
  await b.context().close();

  await keys("Alt+x");
  check("emacsMxOpensThePalette", await ok(a.getByRole("dialog", { name: "Command palette" }).waitFor({ timeout: 5_000 })));
  await a.keyboard.press("Escape");
  await command("Turn Emacs key bindings off");
  check("emacsOff", await ok(emacs.waitFor({ state: "detached", timeout: 5_000 })));
  await a.locator(".monaco-editor .view-lines").first().click();
  await keys("Control+p");
  check("roomKeysBack", await ok(a.getByRole("dialog").waitFor({ timeout: 5_000 })));
  await a.keyboard.press("Escape");
  await a.screenshot({ path: join(process.env.SHOT_DIR ?? tmpdir(), "keys.png") });
} catch (error) {
  const shot = join(tmpdir(), "keys-failed.png");
  await a.screenshot({ path: shot }).catch(() => {});
  check("flowCompletes", false, `${error instanceof Error ? error.message.split("\n")[0] : String(error)} (screenshot: ${shot})`);
} finally {
  try {
    // Settings are saved to the account: put the defaults back there (and in this browser) for other tests.
    await a.evaluate(async () => {
      localStorage.removeItem("cc-editor-settings");
      localStorage.removeItem("cc-editor-themes");
      await fetch("/api/me/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ editor: {}, themes: [] }) });
    });
    const tree = a.getByRole("tree", { name: "Files" });
    for (const name of created) {
      const row = tree.getByRole("treeitem", { name: new RegExp(`^${escape(name)}`) });
      await row.focus();
      await row.press("Delete");
      await row.waitFor({ state: "detached", timeout: 10_000 });
    }
    check("testFilesDeleted", true, created.join(", "));
  } catch (error) {
    check("testFilesDeleted", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
