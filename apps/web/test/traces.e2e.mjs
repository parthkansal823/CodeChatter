// The AI calls view in a browser: the room's calls with their numbers, filtering by where they came from, opening one, and someone
// else's conversation staying closed, and a call becoming a test in Evals. The list is stood in for, so this is the page: apps/api/test/traces.e2e.mjs tests what's in it.
//   node test/traces.e2e.mjs        (from apps/web, with the dev stack running)
import { BASE, ROOM, check, finish, launch, openApp } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );

const { browser, errors, signIn } = await launch();
const { page: a } = await signIn("test1@codechatter.local");

const trace = (over) => ({ id: over.id, at: "2026-11-07T10:00:00.000Z", source: "chat", mode: "assistant", by: "Test One", mine: true, model: "gemma4:e4b", status: "ok", error: null, inputTokens: 100, outputTokens: 50, estimated: false, firstMs: 1000, totalMs: 4000, input: [{ role: "system", content: "Be brief." }, { role: "user", content: "What is a hash map?" }], output: "A map that hashes.", hidden: false, ...over });
let rows = [];
await a.route("**/api/rooms/*/ai/traces", (route) => route.fulfill({ json: rows }));

try {
  const outside = await browser.newContext();
  const refused = await outside.request.get(`${BASE}/api/rooms/${ROOM}/ai/traces`, { headers: { origin: BASE } });
  check("signedOutIsRefused", refused.status() === 401, refused.status());
  await outside.close();

  await openApp(a, "Prompts");
  const tool = a.getByRole("region", { name: "Prompts" });
  await tool.waitFor({ timeout: 20_000 });
  await tool.getByRole("button", { name: "AI calls" }).click();
  check("itExplainsItselfWhenEmpty", await ok(tool.getByText(/No calls here yet/).waitFor({ timeout: 10_000 })));

  rows = [
    trace({ id: "a" }),
    trace({ id: "b", source: "prompt", mode: null, inputTokens: 200, outputTokens: 100, firstMs: 3000 }),
    trace({ id: "c", source: "gateway", mode: null, by: null, mine: false, estimated: true, input: [{ role: "user", content: "From code." }], output: "From the model." }),
    trace({ id: "d", by: "Test Two", mine: false, input: null, output: null, hidden: true }),
    trace({ id: "e", source: "prompt", mode: null, status: "error", error: "The AI provider is having trouble.", outputTokens: 0, firstMs: null, output: "" }),
  ];
  await tool.getByRole("button", { name: "Look again" }).click();
  const calls = tool.getByRole("group", { name: "The calls" });
  check("theCallsAreListed", await ok(calls.getByRole("row").nth(5).waitFor({ timeout: 10_000 })));
  check("everyOne", (await calls.getByRole("row").count()) === 6);
  check("theyAddUp", (await tool.getByText("5", { exact: true }).first().isVisible()) && (await tool.getByText("850", { exact: true }).isVisible()) && (await tool.getByText("250 written").isVisible()), await tool.innerText());
  check("aFailureIsCounted", await tool.getByText("Failed", { exact: true }).first().isVisible());
  check("anEstimateIsMarked", await calls.getByRole("cell", { name: "~100" }).isVisible());
  check("itSaysWhereEachCameFrom", (await calls.getByRole("cell", { name: "Code in the room" }).isVisible()) && (await calls.getByRole("cell", { name: "AI panel" }).first().isVisible()));

  // Your own: what was said.
  await calls.getByRole("row").nth(1).getByRole("button").click();
  const detail = tool.getByRole("region", { name: "This call" });
  check("aCallOpens", await ok(detail.getByText("What is a hash map?").waitFor({ timeout: 5_000 })));
  check("withItsAnswer", await detail.getByText("A map that hashes.").isVisible());
  check("andWhichMode", await detail.getByText(/AI panel \(assistant\)/).isVisible());

  // Someone else's: only that it happened.
  await calls.getByRole("row").nth(4).getByRole("button").click();
  check("someoneElsesStaysClosed", await ok(detail.getByText("This was Test Two's own conversation, so only they can read it.").waitFor({ timeout: 5_000 })));
  check("withNothingOfIt", !(await detail.innerText()).includes("hash map"));

  // A failure.
  await calls.getByRole("row").nth(5).getByRole("button").click();
  check("aFailureSaysWhy", await ok(detail.getByText("The AI provider is having trouble.").waitFor({ timeout: 5_000 })));

  // Filtering.
  await tool.getByLabel("Show calls from").selectOption("gateway");
  check("itFiltersByWhereItCameFrom", (await calls.getByRole("row").count()) === 2);
  await tool.getByLabel("Show calls from").selectOption("all");

  // A call from the room's code becomes a test, in a prompt of its own.
  const made = `Lamps ${Date.now()}`;
  const told = `${made}: you answer for a shop.`;
  const code = (id, said, over) => trace({ id, source: "gateway", mode: null, by: null, mine: false, input: [{ role: "system", content: told }, { role: "user", content: said }], output: "It's on its way.", totalMs: 900, ...over });
  rows = [
    code("f", 'Where\'s my "lamp"? {{order}}'),
    code("g", "Can I send it back?", { output: "", input: [{ role: "system", content: told }, { role: "user", content: "Can I send it back?" }] }),
    code("h", "x", { input: [{ role: "user", content: "Hi" }, { role: "tool", content: "42" }] }),
    trace({ id: "i" }),
    trace({ id: "j", by: "Test Two", mine: false, input: null, output: null, hidden: true }),
  ];
  await tool.getByRole("button", { name: "Look again" }).click();
  const open = async (row) => {
    await calls.getByRole("row").nth(row).getByRole("button").click();
    await detail.waitFor();
  };
  await ok(calls.getByRole("cell", { name: "Code in the room" }).nth(2).waitFor({ timeout: 10_000 }));
  await open(4);
  await detail.getByRole("button", { name: "Make it a test" }).click();
  const form = detail.getByRole("form", { name: "Make it a test" });
  check("yourOwnConversationSaysItWillBeShared", await ok(form.getByText(/Everyone in the room can read the test/).waitFor({ timeout: 5_000 })));
  await form.getByRole("button", { name: "Cancel" }).click();
  check("cancelPutsYouBack", await ok(detail.getByRole("button", { name: "Make it a test" }).and(a.locator(":focus")).waitFor({ timeout: 5_000 })));
  await open(5);
  check("someoneElsesCantBeOne", (await detail.getByRole("button", { name: "Make it a test" }).count()) === 0);
  await open(3);
  check("aCallWithToolsSaysWhyNot", await detail.getByText(/can't be made a test/).isVisible());

  await open(1);
  await detail.getByRole("button", { name: "Make it a test" }).click();
  check("itSaysWhereItGoes", await ok(form.getByText(new RegExp(`a new prompt, “${made}`)).waitFor({ timeout: 5_000 })), await form.innerText());
  await form.getByRole("button", { name: "Add the test" }).click();
  check("aCheckNeedsSomethingToLookFor", await form.isVisible());
  await form.getByLabel("What to look for").fill("on its way");
  check("itSaysTheAnswerPasses", await ok(form.getByText("The answer it gave passes this.").waitFor({ timeout: 5_000 })));
  await form.getByLabel("What to look for").fill("Friday");
  check("orFails", await ok(form.getByText(/The answer it gave fails this/).waitFor({ timeout: 5_000 })));
  await form.getByLabel("Name").fill("Where is it");
  await form.getByRole("button", { name: "Add the test" }).click();
  check("itsAdded", await ok(detail.getByText(`Added to “${made}`).waitFor({ timeout: 5_000 })));

  // The next one like it goes to the same prompt.
  await open(2);
  await detail.getByRole("button", { name: "Make it a test" }).click();
  check("theNextOneFitsThatPrompt", await ok(form.getByText(new RegExp(`goes to “${made}.*the prompt this call fits`)).waitFor({ timeout: 5_000 })), await form.innerText());
  check("anEmptyAnswerSaysAboutTools", await form.getByText(/how a model asks for a tool/).isVisible());
  await form.getByLabel("What to check").selectOption("is-json");
  check("aCheckWithNothingToFillIn", (await form.getByLabel("What to look for").count()) === 0);
  await form.getByRole("button", { name: "Add the test" }).click();
  await detail.getByRole("button", { name: "Open it in Evals" }).click();
  const first = tool.getByRole("region", { name: "Test case 1" });
  check("evalsOpensWithBoth", (await ok(first.waitFor({ timeout: 10_000 }))) && (await ok(tool.getByRole("region", { name: "Test case 2" }).waitFor({ timeout: 5_000 }))));
  check("theFirstIsAsItWasMade", (await first.getByLabel("Name of test case 1").inputValue()) === "Where is it" && (await first.getByLabel("Value of input in Where is it").inputValue()) === 'Where\'s my "lamp"? {{order}}' && (await first.getByLabel("What check 1 in Where is it looks for").inputValue()) === "Friday");
  check("theSecondIsNamedForWhatWasAsked", (await tool.getByLabel("Name of test case 2").inputValue()) === "Can I send it back?");
  await tool.getByRole("button", { name: "Delete this prompt" }).click();
  await tool.getByRole("button", { name: "Delete", exact: true }).click();
  check("andItCanGoAgain", await ok(tool.getByRole("button", { name: new RegExp(made) }).waitFor({ state: "detached", timeout: 5_000 })));
  await tool.getByRole("button", { name: "AI calls" }).click();

  // Back to the prompts.
  await tool.getByRole("button", { name: "Prompts", exact: true }).click();
  check("theOtherViewIsStillThere", await ok(tool.getByRole("button", { name: "New prompt" }).first().waitFor({ timeout: 10_000 })));
} catch (error) {
  check("noUnexpectedError", false, String(error).slice(0, 500));
} finally {
  check("noPageErrors", errors.length === 0, errors.join(" | "));
  await browser.close();
}
finish();
