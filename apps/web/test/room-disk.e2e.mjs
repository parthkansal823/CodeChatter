// What a room takes on the disk, in the Ports panel: the meter, and the notice when it's over its limit. The real sandbox answers first; a full room is
// stood in for (apps/runner/test/disk-limit.e2e.mjs fills real ones). SHOTS=<folder> keeps pictures of it.
//   node test/room-disk.e2e.mjs      (from apps/web, with the dev stack running)
import { check, finish, launch } from "./browser.mjs";

const FULL = "This room's files and what it has installed take 11 GB, and a room may take 10 GB. Open a terminal and delete what isn't needed: nothing else starts until it's under 9 GB.";
const { browser, errors, signIn } = await launch();
const { page } = await signIn("test1@codechatter.local");
const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

try {
  await page.keyboard.press("Control+`");
  await page.getByRole("tab", { name: "Ports", exact: true }).click();
  await page.getByRole("region", { name: "Package installs" }).waitFor({ timeout: 15_000 });
  // The terminal above started the sandbox; its files are counted within seconds.
  const meter = page.getByRole("group", { name: "Disk" });
  await meter.getByText(/^[\d.]+ GB \/ 10 GB$/).waitFor({ timeout: 60_000 });
  check("a room's use of the disk is shown beside its limit", true, await meter.innerText());
  check("with room left there's no notice", (await page.getByText("out of disk space").count()) === 0);

  await page.route("**/api/rooms/*/sandbox", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), running: false, disk: { usedMb: 11_264, limitMb: 10_240, full: FULL } } });
  });
  const notice = page.getByRole("status").filter({ hasText: "This room is out of disk space" });
  await notice.waitFor({ timeout: 15_000 });
  check("a full room says so, and what to do", (await notice.innerText()).includes(FULL));
  check("its meter shows how far over it is", /11 GB\s*\/ 10 GB/.test(await meter.innerText()), await meter.innerText());
  await shot("disk-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await shot("disk-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await shot("disk-phone");
  check("nothing goes off a phone's screen", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
