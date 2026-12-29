// The Werk panel in a browser, for real: n8n's agent works in the sandbox on the room's files. Two people: one gives it tasks and sees each
// step, the other sees a file change in their open editor. Looking changes nothing, stopping works, what went wrong is said, the
// conversation outlives a look at another panel, and someone who can't change files can only ask. The model is a stand-in on Ollama's
// port (apps/runner/test/werk-model.mjs). Needs the current sandbox images. Its files are removed.
//   node test/werk.e2e.mjs        (from apps/web, with the dev stack running, AI_PROVIDER=ollama and Ollama itself not running)
import { startWerkModel } from "../../runner/test/werk-model.mjs";
import { BASE, ROOM, check, finish, launch, openApp, sleep } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const dir = `werk-ui-${Date.now().toString(36)}`;
const { asked, close } = await startWerkModel({
  SETUP: { steps: [["Make a note", `return await fs.write("${dir}/fruit.txt", "a papaya\\n");`]], say: "I made a note." },
  LOOKING: { steps: [["Read the note", `return await fs.read("${dir}/fruit.txt");`]], say: `**One fruit**, in \`${dir}/fruit.txt\`.` },
  SNEAKING: { steps: [["Change the note", `return await fs.write("${dir}/fruit.txt", "changed");`]], say: "I couldn't change it." },
  CHANGING: { steps: [["Swap the fruit", `await fs.edit("${dir}/fruit.txt", "papaya", "mango"); return await sh("cat ${dir}/fruit.txt; ls no-such-file");`]], say: "It's a mango now." },
  WAITING: { steps: [["Wait a minute", `return await sh("sleep 60");`]], say: "Waited." },
  CLEANUP: { steps: [["Remove the note", `return await sh("rm -r ${dir}");`]], say: "Gone." },
});

const { browser, errors, signIn } = await launch();
let cleaned = false;
let owner = null;
try {
  const outside = await browser.newContext();
  const refused = await outside.request.post(`${BASE}/api/rooms/${ROOM}/werk`, { headers: { origin: BASE }, data: { task: "x" } });
  check("signedOutIsRefused", refused.status() === 401, refused.status());
  await outside.close();

  const [{ page: a }, { page: b }] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  owner = a;
  await openApp(a, "Werk");
  const werk = a.getByRole("region", { name: "Werk" });
  await werk.waitFor({ timeout: 20_000 });
  check("itSaysWhatItIs", await werk.getByText(/n8n's open-source agent/).isVisible());
  check("itOnlyLooksUnlessTold", (await werk.getByRole("radio", { name: "Look only" }).getAttribute("aria-checked")) === "true");
  const task = werk.getByLabel("Task for Werk");
  const give = async (words) => {
    // It says the last word a moment before it's done, and takes no new task until then.
    await werk.getByRole("button", { name: "Stop", exact: false }).waitFor({ state: "detached", timeout: 30_000 });
    await task.fill(words);
    await task.press("Enter");
    return werk.getByRole("article").last();
  };
  const answered = (turn, words) => ok(turn.getByText(words).waitFor({ timeout: 60_000 }));

  await werk.getByRole("radio", { name: "Make changes" }).click();
  const setup = await give("TASK SETUP");
  check("itWorksAndAnswers", await answered(setup, "I made a note."));
  check("aStepIsListed", await setup.getByText(/^Make a note/).isVisible());

  // The other person has the file open while Werk changes it.
  const theirs = b.getByRole("tree", { name: "Files" });
  await theirs.getByRole("treeitem", { name: new RegExp(`^${dir}`) }).click();
  await theirs.getByRole("treeitem", { name: /^fruit\.txt/ }).click();
  const editor = b.locator(".monaco-editor .view-lines").first();
  check("whatItMadeIsInEveryonesFiles", await ok(editor.getByText("a papaya").waitFor({ timeout: 15_000 })));

  await werk.getByRole("radio", { name: "Look only" }).click();
  const look = await give("TASK LOOKING");
  check("anAnswerIsWritingNotSymbols", (await answered(look, "One fruit")) && (await look.locator("strong", { hasText: "One fruit" }).count()) === 1);
  check("aNewTaskKnowsTheLastOne", asked.at(-1).all.includes("I made a note."));
  const sneak = await give("TASK SNEAKING");
  await answered(sneak, "I couldn't change it.");
  check("lookingCantChangeFiles", (await sneak.getByText(/may only look/).isVisible()) && (await sneak.getByRole("region", { name: "Files it changed" }).count()) === 0 && (await editor.innerText()).includes("papaya"), `${await sneak.innerText()} | ${await editor.innerText()}`);

  await werk.getByRole("radio", { name: "Make changes" }).click();
  const change = await give("TASK CHANGING");
  check("theOtherPersonSeesTheChangeLive", (await answered(change, "It's a mango now.")) && (await ok(editor.getByText("a mango").waitFor({ timeout: 10_000 }))));
  await change.getByText(/^Swap the fruit/).click();
  check("aStepOpensToWhatItDid", (await change.getByText(`${dir}/fruit.txt`).first().isVisible()) && (await change.getByRole("group", { name: /^What cat/ }).innerText()).includes("a mango"));
  await a.screenshot({ path: ".next/werk.png" });
  await change.getByRole("region", { name: "Files it changed" }).getByRole("button", { name: `${dir}/fruit.txt` }).click();
  check("aChangedFileOpens", await ok(a.locator(".monaco-editor .view-lines").first().getByText("a mango").waitFor({ timeout: 15_000 })));

  const wait = await give("TASK WAITING");
  await wait.getByText(/^Wait a minute/).waitFor({ timeout: 30_000 });
  await werk.getByRole("button", { name: "Stop Werk" }).click();
  check("itCanBeStopped", (await ok(wait.getByText("You stopped it.").waitFor({ timeout: 5_000 }))) && (await werk.getByRole("button", { name: "Start Werk" }).isVisible()));
  await sleep(1500);
  const failing = await give("TASK FAILING");
  check("whatWentWrongIsSaid", await ok(failing.getByRole("alert").getByText(/This model can't do that/).waitFor({ timeout: 30_000 })));

  // Another panel and back.
  await openApp(a, "Notes");
  await sleep(600); // the list closes
  await openApp(a, "Werk");
  check("theConversationIsStillThere", await ok(a.getByRole("region", { name: "Werk" }).getByText("It's a mango now.").waitFor({ timeout: 10_000 })));
  const { checkpoints } = await a.evaluate((room) => fetch(`/api/rooms/${room}/checkpoints`).then((response) => response.json()), ROOM);
  check("historyHasTheFilesFromBefore", checkpoints.some((checkpoint) => checkpoint.label?.startsWith("Before Werk: TASK")), JSON.stringify(checkpoints.slice(0, 3)));

  const cleanup = await give("TASK CLEANUP");
  cleaned = await answered(cleanup, "Gone.");
  check("whatItRemovesIsGoneForEveryone", cleaned && (await ok(theirs.getByRole("treeitem", { name: new RegExp(`^${dir}`) }).waitFor({ state: "detached", timeout: 15_000 }))), `${await cleanup.innerText()} | ${await theirs.innerText()}`);
  await werk.getByRole("button", { name: "New conversation" }).click();
  check("aNewConversationIsEmpty", (await werk.getByRole("article").count()) === 0 && (await werk.getByText("Give Werk a task").isVisible()));
  await a.screenshot({ path: ".next/werk-empty.png" });
  check("noPageErrors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("noUnexpectedError", false, error instanceof Error ? error.stack : String(error));
} finally {
  // Whatever happened above, its files go.
  if (owner && !cleaned) {
    await owner.reload().catch(() => {});
    await owner.request.post(`${BASE}/api/rooms/${ROOM}/werk`, { headers: { origin: BASE }, data: { task: "TASK CLEANUP", mode: "change" }, timeout: 30_000 }).catch(() => {});
  }
  await browser.close();
  close();
}
finish();
