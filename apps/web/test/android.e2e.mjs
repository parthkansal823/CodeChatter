/**
 * An Android project's room, with its owner and an editor: the template, what's asked before Google's SDK is downloaded, the licence as Google words it,
 * who may accept it, and getting an app that was built onto a phone (a stand-in for one: any file in its place). A room of its own that goes afterwards; the current sandbox images, and the internet for the licence.
 *    node test/android.e2e.mjs      (from apps/web, with the dev stack running)
 * With ANDROID_LICENCE=accepted, which says that you have read and accept the licence yourself, the owner accepts it too. Nothing is built here: the
 * runner's test/android.e2e.mjs does that. SHOT_DIR=<folder> keeps pictures.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { BASE, check, finish, launch, still } from "./browser.mjs";

const ok = (promise) => promise.then(() => true, () => false);
const { browser, errors, signIn } = await launch();
const [{ page: a }, { page: b }] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
const as = (page) => async (method, path, data) => {
  const response = await page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  return { status: response.status(), body: await response.json().catch(() => null) };
};
const [owner, editor] = [as(a), as(b)];
const shot = async (page, name) => process.env.SHOT_DIR && (await still(page), await page.screenshot({ path: `${process.env.SHOT_DIR}/android-${name}.png` }));
const panel = async (page, name) => {
  const tab = page.getByRole("tab", { name, exact: true });
  // After a reload, a panel that was open comes back by itself, a moment after the files.
  if (!(await ok(tab.waitFor({ timeout: 4_000 })))) await page.keyboard.press("Control+`");
  await tab.click();
};
let room = null;

try {
  await a.goto(`${BASE}/dashboard`);
  await a.getByRole("button", { name: "New room" }).first().click();
  await a.getByLabel("Name").fill("Android check");
  await a.getByRole("textbox", { name: /template/i }).fill("android");
  await a.getByRole("radio", { name: /^Android app/ }).click();
  await a.getByRole("button", { name: "Create room" }).click();
  await a.getByRole("heading", { name: /is ready$/ }).waitFor({ timeout: 30_000 });
  room = /Room code (\w{6})/.exec(await a.getByRole("dialog").innerText())?.[1];
  await a.getByRole("button", { name: "Open room" }).click();
  await a.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: /^settings\.gradle\.kts/ }).waitFor({ timeout: 60_000 });
  check("theTemplateMakesARoom", Boolean(room));

  const { size } = (await owner("GET", `/api/rooms/${room}/sandbox`)).body;
  check("itsLargerWhereTheServerOffersThat", size.choice === (size.large ? "large" : "usual"), JSON.stringify(size));

  // The editor joins with the room's code.
  await owner("PATCH", `/api/rooms/${room}`, { visibility: "public", joinPolicy: "open" });
  await editor("POST", "/api/rooms/join", { code: room });
  const { id } = (await editor("GET", "/api/me")).body.user;
  await owner("PATCH", `/api/rooms/${room}/people/${id}`, { role: "editor" });
  await b.goto(`${BASE}/rooms/${room}`);
  await b.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });

  await panel(a, "Dev server");
  const sdk = a.getByRole("region", { name: "Android SDK" });
  check("theDevServerTabSaysWhatsNeededFirst", await ok(sdk.getByText("needs Google's Android SDK, and somebody has to accept its licence").waitFor({ timeout: 60_000 })));
  check("andHowItsBuilt", await a.getByText("gradle assembleDebug").first().isVisible());
  await shot(a, "dev-tab");

  await sdk.getByRole("button", { name: "Read the licence" }).click();
  const dialog = a.getByRole("dialog", { name: "The Android SDK's licence" });
  const accept = dialog.getByRole("button", { name: "I accept the licence" });
  check("installsHaveToBeOn", await ok(dialog.getByText("package installs have to be on").waitFor({ timeout: 20_000 })));
  check("nothingToAcceptUnread", await accept.isDisabled());
  await shot(a, "installs-first");
  await dialog.getByRole("button", { name: "Allow for an hour" }).click();
  const text = dialog.getByRole("region", { name: "Licence text" });
  check("googlesOwnWordsAreShown", await ok(text.getByText("This is the Android Software Development Kit License Agreement").waitFor({ timeout: 90_000 })));
  check("allOfThem", (await text.innerText()).length > 10_000 && (await text.evaluate((box) => box.scrollHeight > box.clientHeight)));
  await text.focus();
  await a.keyboard.press("End");
  check("theKeyboardReadsItToTheEnd", await ok(a.waitForFunction(() => { const box = document.querySelector('[aria-label="Licence text"]'); return box.scrollTop + box.clientHeight > box.scrollHeight - 4; }, null, { timeout: 5_000 })));
  await shot(a, "licence");
  await a.setViewportSize({ width: 390, height: 844 });
  await still(a);
  check("itFitsAPhone", await a.evaluate(() => document.documentElement.scrollWidth <= 390) && (await accept.isVisible()));
  await shot(a, "licence-phone");
  await a.setViewportSize({ width: 1440, height: 900 });

  // In a room too small to build in, each is told what they can do about it.
  const small = (large) => async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), size: { choice: "usual", usual: { memoryMb: 768, cpus: 1 }, large } } });
  };
  await b.route(`**/api/rooms/${room}/sandbox`, small({ memoryMb: 3072, cpus: 2 }));
  await panel(b, "Dev server");
  const theirs = b.getByRole("region", { name: "Android SDK" });
  check("aSmallRoomSaysSo", await ok(theirs.getByText("This room is too small to build an Android app").waitFor({ timeout: 20_000 })) && (await theirs.getByText("The room's owner can pick a larger size in the Ports tab.").isVisible()));
  await shot(b, "too-small");
  await b.unroute(`**/api/rooms/${room}/sandbox`);
  await b.route(`**/api/rooms/${room}/sandbox`, small(null));
  check("andWhereThereIsNoLargerOne", await ok(theirs.getByText("Whoever runs this server sets how much rooms get.").waitFor({ timeout: 20_000 })));
  await b.unroute(`**/api/rooms/${room}/sandbox`);

  // Only the owner.
  await panel(b, "Ports");
  check("anEditorIsToldWhoCan", (await ok(theirs.getByText("The room's owner can accept it.").waitFor({ timeout: 30_000 }))) && (await theirs.getByRole("button").count()) === 0);
  const hash = (await owner("GET", `/api/rooms/${room}/sandbox/android/licence`)).body.hash;
  const refused = [await editor("GET", `/api/rooms/${room}/sandbox/android/licence`), await editor("PUT", `/api/rooms/${room}/sandbox/android/licence`, { hash })].map(({ status }) => status);
  check("andTheServerSaysSoToo", refused.every((status) => status === 403), refused);
  check("notByReadingIt", (await owner("GET", `/api/rooms/${room}/sandbox/android`)).body.accepted === false);

  if (process.env.ANDROID_LICENCE === "accepted") {
    await accept.click();
    check("theOwnerAccepts", (await ok(a.getByText("Licence accepted. The next build downloads what it needs.").waitFor({ timeout: 40_000 }))) && (await ok(dialog.waitFor({ state: "detached" }))));
    check("andTheDevServerTabIsClearOfIt", await ok(sdk.waitFor({ state: "detached", timeout: 10_000 })));
    check("everyoneSeesIt", await ok(theirs.getByText("Its licence is accepted.").waitFor({ timeout: 20_000 })));
    await panel(a, "Ports");
    check("inThePortsPanelToo", await ok(sdk.getByText("Its licence is accepted.").waitFor({ timeout: 20_000 })));
    await shot(a, "accepted");
    const { session } = (await owner("GET", "/api/me")).body;
    const log = JSON.stringify((await owner("GET", `/api/orgs/${session.activeOrganizationId}/audit?limit=20`)).body);
    check("itsInTheAuditLog", log.includes("sandbox.android.accept") && log.includes(hash), log.slice(0, 200));
  } else {
    await dialog.getByRole("button", { name: "Cancel" }).click();
    check("notAcceptedUnlessSomebodySaysSo", await ok(sdk.getByRole("button", { name: "Read the licence" }).waitFor()));
    console.log("      (the licence isn't accepted here: ANDROID_LICENCE=accepted does that, for whoever has read it)");
  }

  // An app that a build made, and one that was built to be signed by somebody.
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const app = Buffer.from("PK app\n".repeat(400_000));
  const out = "app/build/outputs/apk";
  await b.getByRole("button", { name: "New terminal" }).click();
  await b.locator(".xterm-rows:visible").waitFor({ timeout: 60_000 });
  await b.waitForFunction(() => [...document.querySelectorAll(".xterm-rows")].some((rows) => /\$\s*$/m.test(rows.textContent)), null, { timeout: 40_000 });
  await b.getByRole("textbox", { name: /^Terminal \d$/ }).last().focus();
  await b.keyboard.type(`mkdir -p ${out}/debug ${out}/release && yes 'PK app' | head -c ${app.length} > ${out}/debug/app-debug.apk && cp ${out}/debug/app-debug.apk ${out}/release/app-release-unsigned.apk && echo '{"applicationId":"com.example.split","elements":[{"outputFile":"app-debug.apk","versionName":"1.0"}]}' > ${out}/debug/output-metadata.json\r`);
  await panel(a, "Dev server");
  const apps = a.getByRole("region", { name: "Built apps" });
  const debug = apps.getByRole("listitem").filter({ hasText: "app-debug.apk" });
  check("whatWasBuiltIsListed", await ok(debug.getByText(/com\.example\.split 1\.0 · 2\.7 MB · built (just now|\d)/).waitFor({ timeout: 90_000 })), await apps.innerText().catch(() => ""));
  const unsigned = apps.getByRole("listitem").filter({ hasText: "app-release-unsigned.apk" });
  check("oneThatPhonesRefuseSaysSo", (await ok(unsigned.getByText("It isn't signed, so phones refuse it.").waitFor())) && (await unsigned.getByRole("button").count()) === 0);
  await shot(a, "built");
  const [download] = await Promise.all([a.waitForEvent("download"), debug.getByRole("link", { name: "Download app-debug.apk" }).click()]);
  check("itDownloads", /^app-debug-[\d-]+\.apk$/.test(download.suggestedFilename()) && sha(await readFile(await download.path())) === sha(app), download.suggestedFilename());

  await debug.getByRole("button", { name: "On a phone: app-debug.apk" }).click();
  const phone = a.getByRole("dialog", { name: "Get app-debug.apk on a phone" });
  const code = phone.getByRole("img", { name: "QR code of the link to the app" });
  check("aCodeToScan", await ok(code.waitFor({ timeout: 20_000 })));
  const link = await phone.getByRole("textbox", { name: "Link to the app" }).inputValue();
  check("withTheLinkBesideIt", new RegExp(`^${BASE}/api/apps/[\\w-]{32}$`).test(link), link);
  check("andThatLocalhostIsNoAddressForAPhone", (await phone.getByText("A phone can't open this address").isVisible()) === ["localhost", "127.0.0.1"].includes(new URL(BASE).hostname));
  await shot(a, "phone");
  const stranger = await browser.newContext();
  const got = await stranger.request.get(link);
  check("aPhoneThatIsntSignedInGetsTheApp", got.status() === 200 && got.headers()["content-type"] === "application/vnd.android.package-archive" && sha(await got.body()) === sha(app), got.status());
  check("andWithoutTheLinkItDoesnt", (await stranger.request.get(`${BASE}/api/rooms/${room}/sandbox/android/app?path=${encodeURIComponent(`${out}/debug/app-debug.apk`)}`)).status() === 401);
  await stranger.close();
  await a.setViewportSize({ width: 390, height: 844 });
  await still(a);
  check("theDialogFitsAPhone", await a.evaluate(() => document.documentElement.scrollWidth <= 390) && (await code.isVisible()));
  await shot(a, "phone-narrow");
  await a.setViewportSize({ width: 1440, height: 900 });
  await phone.getByRole("button", { name: "Close" }).last().click();

  // Fifteen minutes later, and an interview's room, as the server says it.
  await a.route("**/sandbox/android/link", (route) => route.fulfill({ json: { path: `/api/apps/${"z".repeat(32)}`, expiresAt: new Date(Date.now() + 700).toISOString() } }));
  await debug.getByRole("button", { name: /^On a phone/ }).click();
  check("aLinkThatRanOutIsTakenDown", (await ok(phone.getByText("This link has run out.").waitFor({ timeout: 10_000 }))) && (await code.count()) === 0);
  await a.unroute("**/sandbox/android/link");
  await phone.getByRole("button", { name: "Make a new one" }).click();
  check("andAnotherIsMade", (await ok(code.waitFor({ timeout: 10_000 }))) && !(await phone.getByRole("textbox").inputValue()).includes("zzz"));
  await phone.getByRole("button", { name: "Close" }).last().click();
  await a.route("**/sandbox/android/link", (route) => route.fulfill({ status: 403, json: { title: "forbidden", status: 403, detail: "An interview's room has no links for a phone. You can download the app here instead." } }));
  await debug.getByRole("button", { name: /^On a phone/ }).click();
  check("whyThereIsNoLink", await ok(phone.getByRole("alert").getByText("An interview's room has no links for a phone.").waitFor()));
  await a.unroute("**/sandbox/android/link");
  await phone.getByRole("button", { name: "Close" }).last().click();

  // Someone who may only look.
  await owner("PATCH", `/api/rooms/${room}/people/${id}`, { role: "viewer" });
  await b.reload();
  await b.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  await panel(b, "Dev server");
  const seen = b.getByRole("region", { name: "Built apps" });
  check("aViewerSeesThemAndTakesNone", (await ok(seen.getByText("app-debug.apk").waitFor({ timeout: 60_000 }))) && (await seen.getByRole("button").count()) + (await seen.getByRole("link").count()) === 0);
} catch (error) {
  check("ranToTheEnd", false, error.message);
  await Promise.all([shot(a, "failed"), shot(b, "failed-editor")]).catch(() => {});
} finally {
  if (room) await owner("DELETE", `/api/rooms/${room}`);
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
await browser.close();
finish();
