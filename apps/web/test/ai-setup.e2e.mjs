// "Work it out with the AI" in the Dev server tab: what's sent (what says how a project starts, never a secret), an answer that fills in the form
// and nothing more until it's saved, answers that can't be used, stopping, and a room without AI. Only the model is stood in for.
//   node test/ai-setup.e2e.mjs        (from apps/web, with the dev stack running)
import { check, finish, launch } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const stamp = Date.now().toString(36);
const { browser, errors, signIn } = await launch();
const { page: a, context } = await signIn("test1@codechatter.local");
await context.grantPermissions(["clipboard-read", "clipboard-write"]);

const asked = [];
let answers = [];
let configured = true;
await a.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 }, ollama: null } }));
await a.route("**/api/rooms/*/ai/chat", async (route) => {
  asked.push(route.request().postDataJSON());
  const answer = answers.shift();
  if (answer === undefined) return; // never answers: the test stops it
  const events = [{ type: "delta", text: answer }, { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } }];
  return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
});

const files = a.getByRole("tree", { name: "Files" });
const row = (name) => files.getByRole("treeitem", { name: new RegExp(`^${name.replaceAll(".", "\\.")}`) });
const mine = [];
async function make(name, text) {
  if (await row(name).count()) throw new Error(`The test room already has ${name}. Remove it first.`);
  await a.getByRole("button", { name: "New file", exact: true }).click();
  await a.getByPlaceholder("name.ext").fill(name);
  await a.getByPlaceholder("name.ext").press("Enter");
  mine.push(name);
  await a.getByRole("tab", { name: new RegExp(name.replaceAll(".", "\\.")) }).waitFor({ timeout: 15_000 });
  await a.locator(".monaco-editor .view-lines:visible").first().click();
  await a.evaluate((value) => navigator.clipboard.writeText(value), text);
  await a.keyboard.press("Control+a");
  await a.keyboard.press("Control+v");
  await a.getByText(text.trim().split("\n")[0].slice(0, 20)).first().waitFor();
}
const setup = a.getByRole("form", { name: "How this room starts" });
const askAi = setup.getByRole("button", { name: "Work it out with the AI" });
const field = (label) => setup.getByLabel(label).inputValue();
const openTab = async () => {
  const tab = a.getByRole("tab", { name: "Dev server", exact: true });
  if (!(await tab.isVisible())) await a.keyboard.press("Control+`"); // opens the bottom panel
  await tab.click({ timeout: 15_000 });
};

try {
  await a.reload();
  await files.waitFor({ timeout: 60_000 });
  if (await row(".codechatter").count()) throw new Error("The test room already has a .codechatter folder. Remove it first.");
  await make("Justfile", `serve:\n  gleam run ${stamp}\n`);
  await make(".env", `TOKEN=hidden-${stamp}\n`);
  // Nothing in the room says how it starts, and nothing here is known: the tab is there all the same.
  await openTab();
  await askAi.waitFor({ timeout: 15_000 });
  check("anUnknownProjectCanBeSetUp", (await field("Start command")) === "");

  answers = [`Here you go:\n\`\`\`json\n${JSON.stringify({ dev: `just serve ${stamp}`, install: "gleam deps download", installed: "build", port: 4123, tools: ["gleam", "--bad"], databases: ["redis", "oracle"], why: "The Justfile has a serve recipe." })}\n\`\`\``];
  await askAi.click();
  check("itSaysWhereItCameFrom", await ok(setup.getByRole("status").filter({ hasText: "The Justfile has a serve recipe. Check the commands" }).waitFor({ timeout: 15_000 })));
  const sent = asked[0];
  check("itSendsWhatSaysHowItStarts", sent?.mode === "setup" && sent.context.extraFiles.some((file) => file.path.endsWith("Justfile") && file.text.includes(stamp)), JSON.stringify(sent?.context));
  check("neverASecretsContents", !JSON.stringify(sent).includes("hidden-") && sent.context.paths.some((path) => path.endsWith(".env")));
  const filled = [await field("Start command"), await field("Install command (optional)"), await field("What it makes"), await field("Port (optional)"), await field("Tools from conda-forge (optional)")];
  check("itFillsInTheForm", filled.join("|") === `just serve ${stamp}|gleam deps download|build|4123|gleam`, filled.join("|"));
  check("withTheDatabase", await setup.getByRole("checkbox", { name: /Redis/ }).isChecked());
  check("nothingIsSavedYet", (await row(".codechatter").count()) === 0 && (await setup.getByRole("button", { name: "Save and start" }).isEnabled()));
  await a.screenshot({ path: ".next/ai-setup.png" });

  answers = ["{}"];
  await askAi.click();
  check("whenItCantTellItSaysSo", await ok(setup.getByRole("status").filter({ hasText: "couldn't tell how this starts" }).waitFor({ timeout: 15_000 })));
  check("andLeavesTheFormAlone", (await field("Start command")) === `just serve ${stamp}`);

  await askAi.click();
  await setup.getByRole("button", { name: "Stop", exact: true }).click();
  check("itCanBeStopped", (await ok(askAi.waitFor({ timeout: 5_000 }))) && (await setup.getByRole("status").innerText()).trim() === "");

  mine.push(".codechatter");
  await setup.getByRole("button", { name: "Save", exact: true }).click();
  check("savingWritesRoomJson", await ok(row(".codechatter").waitFor({ timeout: 15_000 })) && (await ok(a.getByRole("button", { name: "Change how it starts" }).waitFor({ timeout: 15_000 }))));

  configured = false;
  await a.reload();
  await files.waitFor({ timeout: 60_000 });
  await openTab();
  await a.getByRole("button", { name: "Change how it starts" }).click();
  await setup.waitFor();
  check("withoutAiThereIsNoButton", (await askAi.count()) === 0);
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n").slice(0, 5).join(" ") : String(error));
  await a.screenshot({ path: ".next/ai-setup-failed.png" }).catch(() => {});
} finally {
  await a.keyboard.press("Escape");
  for (const name of mine) {
    if (!(await row(name).count())) continue;
    await row(name).focus();
    await row(name).press("Delete");
    check(`${name}IsDeleted`, await ok(row(name).waitFor({ state: "detached", timeout: 10_000 })));
  }
  const left = await files.getByRole("treeitem").allInnerTexts();
  console.log("left in the room:", left.map((text) => text.trim().replace(/\s+/g, " ")).join(", "));
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
