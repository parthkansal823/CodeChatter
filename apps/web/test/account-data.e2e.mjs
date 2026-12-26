// Settings, Account, Your data: downloading everything kept about you, and deleting the account, with what stands in the way shown first.
// A throwaway account and rooms; test1 only shares one of them.
//   node test/account-data.e2e.mjs        (from apps/web, with the dev stack running)
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

try { process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url))); }
catch (error) { if (error.code !== "ENOENT") throw error; }
const { BASE, check, finish, launch } = await import("./browser.mjs");
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("LocalDevelopmentOnly");
const load = (name) => import(pathToFileURL(createRequire(new URL("../../api/package.json", import.meta.url)).resolve(name)).href);
const [{ hashPassword }, { createDb, schema }, { eq, inArray, or }] = await Promise.all([load("@codechatter/auth"), load("@codechatter/db"), load("drizzle-orm")]);
const database = createDb(process.env.DATABASE_URL, { max: 1 });
const { db } = database;

const ok = (promise) => promise.then(() => true, () => false);
const stamp = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const id = randomUUID();
const email = `sec-data-web-${stamp}@codechatter.local`;
const password = `Data-${randomBytes(18).toString("base64url")}!`;
const orgId = `personal-${id}`;
const [mine, ours] = [0, 1].map(() => `Y${randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`);
const { browser, errors } = await launch();
let page;

try {
  const now = { createdAt: new Date() };
  await db.insert(schema.user).values({ id, name: "Leaving Soon", email, emailVerified: true });
  await db.insert(schema.account).values({ id: randomUUID(), userId: id, accountId: id, providerId: "credential", password: await hashPassword(password) });
  await db.insert(schema.organization).values({ id: orgId, name: "Theirs", slug: `u-${id}`, ...now });
  await db.insert(schema.member).values({ id: randomUUID(), organizationId: orgId, userId: id, role: "owner", ...now });
  await db.insert(schema.rooms).values([{ id: mine, orgId, name: `Just me ${stamp}`, createdBy: id }, { id: ours, orgId, name: `With others ${stamp}`, createdBy: id }]);
  const [test1] = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.email, "test1@codechatter.local"));
  await db.insert(schema.roomMembers).values([{ roomId: mine, userId: id, role: "owner" }, { roomId: ours, userId: id, role: "owner" }, { roomId: ours, userId: test1.id, role: "viewer" }]);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  const signedIn = await context.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email, password } });
  if (!signedIn.ok()) throw new Error(`couldn't sign in: ${signedIn.status()}`);
  await page.goto(`${BASE}/settings/account`);
  const section = page.getByRole("region", { name: "Your data" });
  const [download] = await Promise.all([page.waitForEvent("download"), section.getByRole("button", { name: "Download my data" }).click()]);
  const file = JSON.parse(await readFile(await download.path(), "utf8"));
  check("theirDataDownloads", download.suggestedFilename() === "codechatter-my-data.json" && file.profile.email === email && file.rooms.length === 2);

  const open = () => section.getByRole("button", { name: "Delete my account…" }).click();
  const dialog = page.getByRole("alertdialog");
  await open();
  check("aRoomWithNoOtherOwnerIsInTheWay", await ok(dialog.getByRole("link", { name: `With others ${stamp}` }).waitFor()) && (await dialog.getByRole("button", { name: "Delete my account" }).count()) === 0);
  await page.screenshot({ path: ".next/account-blocked.png" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await db.update(schema.roomMembers).set({ role: "owner" }).where(eq(schema.roomMembers.roomId, ours));

  await open();
  check("itSaysWhatGoesAndWhatMoves", await ok(dialog.getByText(`Just me ${stamp}`).waitFor()) && (await dialog.getByText(`moves to ${test1.name}`).count()) === 1);
  const remove = dialog.getByRole("button", { name: "Delete my account" });
  check("notWithoutConfirming", await remove.isDisabled());
  await dialog.getByLabel(`Type ${email} to confirm`).fill(email);
  await dialog.getByLabel("Your password", { exact: true }).fill("not the password");
  await remove.click();
  check("aWrongPasswordIsExplained", await ok(dialog.getByRole("alert").filter({ hasText: "That password isn't right." }).waitFor()));
  await page.screenshot({ path: ".next/account-delete.png" });
  await dialog.getByLabel("Your password", { exact: true }).fill(password);
  await remove.click();
  check("theyLandOnTheFrontPage", await ok(page.waitForURL(`${BASE}/`, { timeout: 30_000 })));
  await page.goto(`${BASE}/dashboard`);
  check("signedOut", await ok(page.waitForURL(/\/sign-in/, { timeout: 30_000 })));
  const left = await db.select({ id: schema.rooms.id }).from(schema.rooms).where(inArray(schema.rooms.id, [mine, ours]));
  check("onlyTheSharedRoomIsLeft", left.map((room) => room.id).join() === ours, left.map((room) => room.id).join());
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n").slice(0, 4).join(" ") : String(error));
  await page?.screenshot({ path: ".next/account-failed.png" }).catch(() => {});
} finally {
  await db.delete(schema.rooms).where(inArray(schema.rooms.id, [mine, ours]));
  await db.delete(schema.organization).where(or(eq(schema.organization.id, orgId)));
  await db.delete(schema.user).where(eq(schema.user.id, id));
  await database.close();
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
