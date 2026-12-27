// Drawing a diagram with the AI: from a selection (the first answer broken, fixed by asking once more), saved as a file test2 sees too;
// from words, with an answer that never draws; and stopped halfway. Only the model is stood in for. The files it makes are deleted.
//   node test/ai-diagram.e2e.mjs        (from apps/web, with the dev stack running)
import { check, finish, launch } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const stamp = Date.now().toString(36);
const source = `orders_${stamp}.ts`;
const saved = `orders-${stamp}.mmd`;
const { browser, errors, signIn } = await launch();
const [{ page: a, context }, { page: b }] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
await context.grantPermissions(["clipboard-read", "clipboard-write"]);

const asked = [];
let answers = [];
await a.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 }, ollama: null } }));
await a.route("**/api/rooms/*/ai/chat", async (route) => {
  asked.push(route.request().postDataJSON());
  const answer = answers.shift();
  if (answer === undefined) return; // never answers: the test stops it
  const events = [{ type: "delta", text: answer }, { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } }];
  return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
});

const files = (page) => page.getByRole("tree", { name: "Files" });
const row = (page, name) => files(page).getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
const code = a.locator(".monaco-editor .view-lines:visible").first();
const dialog = a.getByRole("dialog", { name: "Draw a diagram with the AI" });
const picture = dialog.getByRole("img", { name: /^Diagram preview/ });
const fromPalette = async () => {
  await a.keyboard.press("Control+Shift+p");
  await a.keyboard.type("Draw a diagram");
  await a.getByRole("option", { name: /Draw a diagram with the AI/ }).click();
  await dialog.waitFor();
};

try {
  await a.reload();
  await files(a).waitFor({ timeout: 60_000 });
  await a.getByRole("button", { name: "New file", exact: true }).click();
  await a.getByPlaceholder("name.ext").fill(source);
  await a.getByPlaceholder("name.ext").press("Enter");
  await a.getByRole("tab", { name: new RegExp(source.replace(".", "\\.")) }).waitFor({ timeout: 15_000 });
  await code.click();
  await a.evaluate((text) => navigator.clipboard.writeText(text), "function pay(cart) {\n  if (!cart.length) return;\n  charge(cart);\n}\n");
  await a.keyboard.press("Control+a");
  await a.keyboard.press("Control+v");
  await a.getByText("cart.length").first().waitFor();

  // From a selection, by right-clicking: the first answer doesn't draw, and the second does.
  await a.keyboard.press("Control+Home");
  await a.keyboard.press("Shift+ArrowDown");
  await a.keyboard.press("Shift+ArrowDown");
  await a.keyboard.press("Shift+ArrowDown");
  answers = ["Sure!\n```mermaid\nflowchart TD\n  A[Start --> B\n```", `\`\`\`mermaid\nflowchart TD\n  start["Pay ${stamp}"] -->|"yes"| charge["Charge the card"]\n\`\`\`\nHope that helps!`];
  await a.getByText("cart.length").first().click({ button: "right" });
  // The menu ignores a click that comes right after it opens, as one that was only the right-click ending.
  await a.getByRole("menuitem", { name: /Draw a diagram with the AI/ }).hover();
  await a.waitForTimeout(500);
  await a.getByRole("menuitem", { name: /Draw a diagram with the AI/ }).click();
  check("rightClickOffersTheSelection", await ok(dialog.getByRole("radio", { name: /^The selected code \(lines 1-4\)/ }).waitFor()) && (await dialog.getByRole("radio", { name: /^The selected code/ }).isChecked()));
  await dialog.getByRole("button", { name: "Draw", exact: true }).click();
  check("itDraws", await ok(picture.waitFor({ timeout: 30_000 })));
  check("itAskedWithTheSelection", asked[0]?.mode === "diagram" && asked[0].context.selection?.text.includes("cart.length") && asked[0].context.selection.path.endsWith(source), JSON.stringify(asked[0]?.context));
  check("itAskedOnceMoreWithTheMistake", asked.length === 2 && asked[1].messages.length === 3 && /couldn't draw that/.test(asked[1].messages[2].content), `${asked.length} asked`);
  check("onlyTheDiagramIsKept", !/Hope|```/.test(await dialog.getByLabel("Its code").inputValue()));
  await a.screenshot({ path: ".next/ai-diagram.png" });

  await dialog.getByRole("button", { name: "Save to the room" }).click();
  check("theFileOpensWithItsPicture", await ok(a.getByRole("img", { name: `Diagram preview of ${saved}` }).waitFor({ timeout: 30_000 })));
  if (!(await row(b, saved).isVisible())) await row(b, "diagrams").click();
  check("theOtherPersonHasTheFile", await ok(row(b, saved).waitFor({ timeout: 15_000 })));

  // From words, with answers that never draw: the code is there to fix by hand.
  asked.length = 0;
  answers = ["```mermaid\nflowchart TD\n  A[Start --> B\n```", "```mermaid\nflowchart TD\n  A[Start --> B\n```"];
  await fromPalette();
  await dialog.getByRole("radio", { name: "Something I describe" }).click();
  check("wordsAreNeeded", await dialog.getByRole("button", { name: "Draw", exact: true }).isDisabled());
  await dialog.getByLabel("What to draw", { exact: true }).fill(`A login ${stamp}`);
  await dialog.getByRole("button", { name: "Draw", exact: true }).click();
  check("itSaysItDoesNotDraw", await ok(dialog.getByRole("alert").filter({ hasText: "It still doesn't draw" }).waitFor({ timeout: 30_000 })));
  check("itAskedTwiceAndNoMore", asked.length === 2 && !asked[0].context.file && !asked[0].context.selection, `${asked.length} asked`);
  await dialog.getByLabel("Its code").fill("flowchart TD\n  A[Start] --> B[Done]");
  check("fixingItByHandDraws", await ok(picture.waitFor({ timeout: 15_000 })));

  // Stopped while the model thinks, then asked something it can't draw.
  answers = [];
  await dialog.getByRole("button", { name: "Draw again" }).click();
  await dialog.getByRole("button", { name: "Stop" }).click();
  check("stopGoesBackToAsking", await ok(dialog.getByRole("button", { name: "Draw", exact: true }).waitFor()) && (await dialog.getByRole("alert").count()) === 0);
  answers = ["I can't draw that.", "Still no."];
  await dialog.getByRole("button", { name: "Draw", exact: true }).click();
  check("noDiagramIsSaidPlainly", await ok(dialog.getByRole("alert").filter({ hasText: "didn't answer with a diagram" }).waitFor({ timeout: 15_000 })));
  await a.keyboard.press("Escape");
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n").slice(0, 8).join(" ") : String(error));
  await a.screenshot({ path: ".next/ai-diagram-failed.png" }).catch(() => {});
} finally {
  if (await dialog.isVisible()) await a.keyboard.press("Escape");
  // Its files, and any an earlier run left when it failed.
  const mine = files(a).getByRole("treeitem", { name: /^orders[-_]\w+\.(mmd|ts)/ });
  const folder = row(a, "diagrams");
  if ((await folder.count()) && (await folder.getAttribute("aria-expanded")) !== "true") await folder.click();
  for (let left = await mine.count(); left > 0; left--) {
    await mine.first().focus();
    await mine.first().press("Delete");
    await ok(mine.nth(left - 1).waitFor({ state: "detached", timeout: 10_000 }));
  }
  check("itsFilesAreDeleted", (await mine.count()) === 0);
  // The folder it made, when nothing else is in it.
  if ((await folder.count()) && (await files(a).locator('[role=treeitem][aria-level="2"]').count()) === 0) {
    await folder.focus();
    await folder.press("Delete");
  }
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
