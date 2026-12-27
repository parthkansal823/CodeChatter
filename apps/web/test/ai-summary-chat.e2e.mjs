// The AI's room summary posted to the chat: test1 asks for one, edits the preview and posts it once; test2 reads it in the chat; a
// refusal keeps the preview open. Only the model is stood in for. The message it posts is deleted, even after a failure.
//   node test/ai-summary-chat.e2e.mjs        (from apps/web, with the dev stack running)
import { BASE, ROOM, check, finish, launch, openApp } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const stamp = Date.now().toString(36);
const { browser, errors, signIn } = await launch();
const [{ page: a }, { page: b }] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);

let sent = null;
await a.route("**/api/ai/status*", (route) => route.fulfill({ json: { configured: true, provider: "openai", model: "stand-in", vision: false, problem: null, limit: { requests: 30, windowSeconds: 600 }, ollama: null } }));
await a.route("**/api/rooms/*/ai/chat", (route) => {
  sent = route.request().postDataJSON();
  const events = [
    { type: "delta", text: `## What changed\n\n* **Ana** edited \`orders.ts\` (${stamp})\n\n\`\`\`js\nrun()\n\`\`\`\n\n![chart](https://pictures.example/?room=${stamp})` },
    { type: "done", stop: "end", usage: { inputTokens: 10, outputTokens: 10, estimated: false } },
  ];
  return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
});
// A picture in an answer would carry whatever its address says to whoever owns it, so it's only ever a link.
let fetched = 0;
await a.route("https://pictures.example/**", (route) => ((fetched += 1), route.abort()));
const chatButton = (page) => page.locator("header").getByRole("group", { name: "Side panel", exact: true }).getByRole("button", { name: /^Chat(?:,|$)/ });
const messages = async () => (await a.context().request.get(`${BASE}/api/rooms/${ROOM}/messages?limit=50`)).json();

try {
  await a.reload();
  await a.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await openApp(a, "AI").catch(() => a.getByRole("button", { name: "AI", exact: true }).first().click());
  await a.getByRole("combobox", { name: "AI mode" }).click();
  await a.getByRole("option", { name: /^Room summary/ }).click();
  await a.getByRole("button", { name: "Catch me up on what happened" }).click();
  const panel = a.getByRole("log", { name: "AI conversation" });
  const open = panel.getByRole("button", { name: "Post to chat" });
  check("aFinishedSummaryOffersIt", await ok(open.waitFor({ timeout: 15_000 })));
  check("itAskedForASummary", sent?.mode === "summary" && Boolean(sent.context.summary), sent?.mode);

  check("aPictureInAnAnswerIsALinkAndNotLoaded", (await ok(panel.getByRole("link", { name: "Picture: chart" }).waitFor())) && (await panel.locator("img").count()) === 0 && fetched === 0, `${fetched} requests`);

  await open.click();
  const dialog = a.getByRole("dialog", { name: "Post the summary to the chat" });
  const box = dialog.getByLabel("Message");
  const preview = await box.inputValue();
  check("thePreviewSaysWhatItIs", /^Room summary, last (hour|day|15 minutes|4 hours), asked by test1\n\n/.test(preview), preview.split("\n")[0]);
  check("itIsPlainTextWithItsCode", preview.includes(`What changed\n\n- Ana edited \`orders.ts\` (${stamp})\n\n\`\`\`js\nrun()\n\`\`\``) && !/##|\*\*/.test(preview), JSON.stringify(preview));

  // Too long: it says so and can't be posted. Cancel posts nothing.
  await box.fill("x".repeat(4001));
  check("tooLongCannotBePosted", await dialog.getByRole("button", { name: "Post", exact: true }).isDisabled());
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" }); // a click while it fades out counts as one outside it
  check("cancelPostsNothing", !JSON.stringify(await messages()).includes(stamp));

  await open.click();
  await box.fill(`${await box.inputValue()}\n\nReviewed ${stamp}`);
  await dialog.getByRole("button", { name: "Post", exact: true }).dblclick();
  check("itSaysItWasPosted", await ok(panel.getByText("Posted to the chat").waitFor({ timeout: 10_000 })));
  check("itIsNotOfferedAgain", (await open.count()) === 0);
  const posted = (await messages()).filter((message) => message.body.includes(stamp));
  check("itIsPostedOnceAsThePerson", posted.length === 1 && posted[0].author?.name === "test1", posted.map((message) => message.author?.name).join(", "));

  for (const [who, page] of [["thePersonsOwnChat", a], ["theOtherPersonsChat", b]]) {
    if ((await chatButton(page).getAttribute("aria-pressed")) !== "true") await chatButton(page).click();
    check(`${who}ShowsIt`, await ok(page.getByText(`Reviewed ${stamp}`).waitFor({ timeout: 15_000 })) && (await page.getByText(/^Room summary, last .*asked by test1/).last().isVisible()));
  }
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  await a.screenshot({ path: ".next/ai-summary-failed.png" }).catch(() => {});
} finally {
  let left = 0;
  for (const message of (await messages()).filter((entry) => entry.body.includes(stamp))) {
    const response = await a.context().request.delete(`${BASE}/api/rooms/${ROOM}/messages/${message.id}`, { headers: { origin: new URL(BASE).origin } });
    if (!response.ok()) left++;
  }
  check("itsMessageIsDeleted", left === 0);
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
