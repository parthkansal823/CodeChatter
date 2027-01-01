// A repository's pictures in the browser: they're in a room made from it, and open; a changed one is listed in Source control and compared side by side
// with GitHub's; it goes with a commit; and when both sides changed it, a pull keeps the room's, and discarding it takes GitHub's. The GitHub is
// apps/api/test/mock-github.mjs, behind an API of the test's own on :4054 that the page's Source control talks to (the rest is the dev stack).
// Signs in as test2, whose GitHub token and room go at the end.
//   node test/repo-pictures.e2e.mjs        (from apps/web, with the dev stack running)
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { mockGithub } from "../../api/test/mock-github.mjs";
import { BASE, check, finish, launch, sleep } from "./browser.mjs";

const API = "http://127.0.0.1:4054";
const shot = (page, name) => page.screenshot({ path: join(process.env.SHOTS ?? tmpdir(), `repo-pictures-${name}.png`) });
const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );

const { browser, errors, signIn } = await launch();
const { page } = await signIn("test2@codechatter.local");
/** A square of one colour, drawn by the browser. */
const square = async (size, colour) =>
  Buffer.from(
    await page.evaluate(
      ([side, fill]) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = side;
        const pen = canvas.getContext("2d");
        pen.fillStyle = fill;
        pen.fillRect(0, 0, side, side);
        return canvas.toDataURL("image/png").split(",")[1];
      },
      [size, colour],
    ),
    "base64",
  );
const [red, green, blue] = [await square(40, "red"), await square(50, "green"), await square(60, "blue")];

const github = mockGithub({ files: { "README.md": "# Pictures\n", "logo.png": red } });
const api = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  cwd: fileURLToPath(new URL("../../api", import.meta.url)),
  env: { ...process.env, API_PORT: "4054", GITHUB_API_URL: `http://127.0.0.1:${await github.listen()}`, LOG_LEVEL: "warn" },
  stdio: ["ignore", "ignore", "inherit"],
});

let roomId = null;
/** The page's own request, answered by the test's API. */
const toOurs = async (route) => {
  const url = new URL(route.request().url());
  const response = await route.fetch({ url: `${API}${url.pathname}${url.search}` });
  await route.fulfill({ response });
};
const ask = (path, method = "GET", body) =>
  page.evaluate(
    ([to, how, what]) => fetch(to, { method: how, ...(what && { headers: { "content-type": "application/json" }, body: JSON.stringify(what) }) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) })),
    [path, method, body],
  );

try {
  for (let i = 0; i < 80 && !(await fetch(`${API}/api/healthz`).then((r) => r.ok, () => false)); i++) await sleep(500);
  await page.route("**/api/me/github", toOurs);
  await page.route(/\/api\/rooms(\/\w{6}\/repo(\/.*)?)?$/, toOurs);
  await ask("/api/me/github", "PUT", { token: `ghp_mockwriter${"w".repeat(26)}` });
  const made = await ask("/api/rooms", "POST", { name: "Repository pictures", repo: { owner: "cc-test", name: "demo" } });
  roomId = made.json?.id ?? null;
  check("imported", made.json?.imported?.files === 2 && made.json.imported.skipped === 0, JSON.stringify(made));

  await page.goto(`${BASE}/rooms/${roomId}`);
  const tree = page.getByRole("tree", { name: "Files" });
  const row = tree.getByRole("treeitem", { name: /^logo\.png/ });
  await row.waitFor({ timeout: 30_000 });
  await row.click();
  const viewer = page.getByRole("region", { name: "Binary file logo.png" });
  check("itsPictureOpens", await ok(viewer.getByText("40 × 40 px").waitFor({ timeout: 15_000 })));

  // A new picture in its place: a change, compared with GitHub's.
  const replace = (buffer) => page.getByLabel("Files to upload").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer });
  await replace(green);
  check("replaced", await ok(viewer.getByText("50 × 50 px").waitFor({ timeout: 15_000 })));
  await page.getByRole("button", { name: "Source control" }).click();
  const view = page.getByRole("region", { name: "Source control" });
  const change = view.getByRole("list", { name: "Changes" }).getByRole("button", { name: "logo.png, changed", exact: true });
  check("listedAsAChange", await ok(change.waitFor({ timeout: 10_000 })));
  check("nothingElseIs", (await view.getByRole("list", { name: "Changes" }).getByRole("listitem").count()) === 1);
  await change.click();
  const comparison = page.getByRole("region", { name: "Comparison" });
  const sizeOf = (name) => comparison.getByRole("img", { name }).evaluate((image) => image.decode().then(() => image.naturalWidth));
  await comparison.getByRole("img", { name: "Now" }).waitFor({ timeout: 10_000 });
  check("sideBySide", (await sizeOf("On GitHub")) === 40 && (await sizeOf("Now")) === 50);
  await shot(page, "compared");
  await comparison.getByRole("button", { name: "Close the comparison" }).click();

  await view.getByLabel("Commit message").fill("A new logo");
  await view.getByRole("button", { name: "Commit and push (1)" }).click();
  check("pushed", await ok(page.getByText(/^Pushed [0-9a-f]{7} to main/).waitFor({ timeout: 20_000 })));
  check("onGithub", green.equals(Buffer.from(github.filesAt("main")["logo.png"])));
  check("noChangesAfter", await ok(view.getByText(/^No changes since [0-9a-f]{7}\.$/).waitFor({ timeout: 10_000 })));

  // Both sides change it.
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Files", exact: true }).click();
  await replace(red);
  await viewer.getByText("40 × 40 px").waitFor({ timeout: 15_000 });
  github.pushDirect("main", [{ path: "logo.png", content: blue }, { path: "icon.png", content: red }]);
  await page.getByRole("button", { name: "Source control" }).click();
  await change.waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Pull from GitHub" }).click();
  check("saysTheRoomsIsKept", await ok(page.getByText(/logo\.png changed on both sides, so the room's is kept/).waitFor({ timeout: 20_000 })));
  await shot(page, "kept");
  check("stillTheRooms", (await viewer.getByText("40 × 40 px").count()) === 1);
  const item = view.getByRole("list", { name: "Changes" }).getByRole("listitem").filter({ has: page.getByRole("button", { name: "logo.png, changed", exact: true }) });
  await item.hover();
  await item.getByRole("button", { name: "Discard changes to logo.png" }).click();
  check("discardTakesGithubs", await ok(viewer.getByText("60 × 60 px").waitFor({ timeout: 15_000 })));
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Files", exact: true }).click();
  check("newOnesCome", await ok(tree.getByRole("treeitem", { name: /^icon\.png/ }).waitFor({ timeout: 10_000 })));
} catch (error) {
  await shot(page, "failed").catch(() => {});
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
} finally {
  if (roomId) check("roomDeleted", (await ask(`/api/rooms/${roomId}`, "DELETE")).status === 204);
  await ask("/api/me/github", "DELETE").catch(() => {});
  await browser.close();
  api.kill();
  await github.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
