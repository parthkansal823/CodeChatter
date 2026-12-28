// The sandbox's size in the Ports panel, two people in E2ETST: the owner makes the room larger (asked to confirm, as the sandbox restarts) and its
// usual size again; the editor sees how large it is but can't change it. It needs a server that offers a larger size (SANDBOX_LARGE_MEMORY_MB in
// .env); on one without, it says so and checks that the panel doesn't offer the choice. The room ends in its usual size.
//   node test/sandbox-size.e2e.mjs        (from apps/web, with the dev stack running)
import { ROOM, check, finish, launch } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );

const { browser, errors, signIn } = await launch();
const owner = (await signIn("test1@codechatter.local")).page;
const editor = (await signIn("test2@codechatter.local")).page;

async function openPorts(page) {
  await page.keyboard.press("Control+`");
  await page.getByRole("tab", { name: "Ports", exact: true }).click();
  await page.getByRole("region", { name: "Package installs" }).waitFor({ timeout: 15_000 });
  return page.getByRole("region", { name: "Sandbox size" });
}
const setSize = (page, size) =>
  page.evaluate(async ([room, size]) => {
    const answer = await fetch(`/api/rooms/${room}/sandbox/size`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ size }) });
    return answer.status;
  }, [ROOM, size]);

try {
  const mine = await openPorts(owner);
  const theirs = await openPorts(editor);
  const offered = await ok(mine.waitFor({ timeout: 8_000 }));
  check("onlyTheOwnerMayChangeIt", (await setSize(editor, "large")) === 403);
  check("thereAreTwoSizes", (await setSize(owner, "enormous")) === 400);
  if (!offered) {
    console.log("SKIP  this server has one sandbox size (set SANDBOX_LARGE_MEMORY_MB to offer a larger one)");
    check("notOfferedWithOneSize", (await mine.count()) === 0);
  } else {
    const pick = (name) => mine.getByRole("group", { name: "Pick the size" }).getByRole("button", { name, exact: true });
    check("usualToBeginWith", await ok(mine.getByText(/^Usual: [\d.]+ [MG]B of memory and [\d.]+ processors?\.$/).waitFor({ timeout: 15_000 })));
    owner.once("dialog", (dialog) => void dialog.dismiss());
    await pick("Large").click();
    check("nothingChangesUnlessConfirmed", (await pick("Usual").getAttribute("aria-pressed")) === "true");
    let asked = "";
    owner.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.accept();
    });
    await pick("Large").click();
    check("madeLarger", await ok(owner.getByText(/^The sandbox restarted with [\d.]+ [MG]B of memory/).first().waitFor({ timeout: 60_000 })), asked);
    check("thePanelSaysLarge", await ok(mine.getByText(/^Large: [\d.]+ [MG]B of memory/).waitFor({ timeout: 15_000 })));
    check("theEditorSeesIt", await ok(theirs.getByText(/^Large: [\d.]+ [MG]B of memory/).waitFor({ timeout: 15_000 })));
    check("andHasNothingToPick", (await theirs.getByRole("group", { name: "Pick the size" }).count()) === 0);
    if (process.env.SHOT_DIR) await owner.screenshot({ path: `${process.env.SHOT_DIR}/sandbox-size.png` });
    owner.once("dialog", (dialog) => void dialog.accept());
    await pick("Usual").click();
    check("itsUsualSizeAgain", await ok(mine.getByText(/^Usual: /).waitFor({ timeout: 60_000 })));
  }
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await browser.close();
}
check("noPageErrors", errors.filter((error) => !/40[03]/.test(error)).length === 0, errors.join(" | "));
finish();
