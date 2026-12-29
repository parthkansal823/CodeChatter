// API Studio, two people: a request to http://localhost:<port> reaches a server running in the
// room's sandbox; the other person sees the request live; scripts before sending and after the
// response (Postman's pm), with a time limit, and no network but pm.sendRequest, which the page sends; a Postman collection's scripts, only
// when asked for; all of it, a folder and an environment taken out for Postman; a cURL import sends a POST with its body; private addresses (cloud metadata) are blocked.
//   node test/api-studio.e2e.mjs        (from apps/web, with the dev stack running)
import { readFile } from "node:fs/promises";

import { check, finish, launch, openApp } from "./browser.mjs";

const stamp = Date.now().toString(36);
const port = 4000 + Math.floor(Math.random() * 900);
const serverFile = `srv_${stamp}.js`;
const ok = (promise) => promise.then(() => true, () => false);

const { browser, errors, signIn } = await launch();
const a = (await signIn("test1@codechatter.local")).page;
const b = (await signIn("test2@codechatter.local")).page;

// A small JSON echo server, started with Run in the room's sandbox.
await a.getByRole("button", { name: "New file" }).click();
await a.getByPlaceholder("name.ext").fill(serverFile);
await a.getByPlaceholder("name.ext").press("Enter");
await a.getByRole("tab", { name: new RegExp(serverFile.replace(".", "\\.")) }).waitFor({ timeout: 15_000 });
await a.locator(".monaco-editor .view-lines").first().click();
// Insert atomically: fast individual key events can lose characters while Monaco synchronises.
await a.keyboard.insertText(
  `require("http").createServer((q,s)=>{if(q.url==="/slow")return;let b="";q.on("data",c=>b+=c);q.on("end",()=>{s.setHeader("content-type","application/json");s.end(JSON.stringify({ok:true,method:q.method,url:q.url,body:b}))})}).listen(${port},()=>console.log("listening ${port}"))`,
);
await a.keyboard.press("Control+Enter");
check("serverStarts", await ok(a.locator(".xterm-rows").getByText(`listening ${port}`).first().waitFor({ timeout: 60_000 })));

// test1 makes a request to the sandbox server.
for (const page of [a, b]) await openApp(page, "API");
await a.getByRole("button", { name: "New request" }).first().click();
await a.getByRole("textbox", { name: "Request name" }).fill(`Ping ${stamp}`);
const url = a.getByRole("textbox", { name: "Request URL" });
await url.fill(`http://localhost:${port}/hello?x=${stamp}`);
await a.getByRole("button", { name: "Send", exact: true }).click();
const response = a.getByRole("region", { name: "Response", exact: true });
check("sandboxRequestAnswers", await ok(response.getByText("200 OK").waitFor({ timeout: 30_000 })));
check("responseBodyShown", await ok(response.getByText(`/hello?x=${stamp}`).first().waitFor({ timeout: 5_000 })));

// test2 sees the request appear in the shared collection.
check("requestSharedLive", await ok(b.getByText(`Ping ${stamp}`).first().waitFor({ timeout: 15_000 })));

// Scripts: one before sending changes this send's address and sets a variable; one after the response tests it.
const requestPane = a.getByRole("region", { name: "Request", exact: true });
await requestPane.getByRole("tab", { name: /^Scripts/ }).click();
const before = a.getByRole("textbox", { name: "Before sending" });
const after = a.getByRole("textbox", { name: "After the response" });
await before.fill(`pm.environment.set("who", "scripted-${stamp}");\npm.request.url = pm.request.url + "&from=" + pm.environment.get("who");\nconsole.log("before", pm.request.url);`);
await after.fill(
  `pm.test("Status is 200", () => pm.response.to.have.status(200));\npm.test("Says ok", () => pm.expect(pm.response.json().ok).to.equal(true));\npm.test("Fails on purpose", () => pm.expect(pm.response.json().method).to.equal("DELETE"));\nconsole.log("after", pm.response.json().url);`,
);
await b.getByText(`Ping ${stamp}`).first().click();
await b.getByRole("region", { name: "Request", exact: true }).getByRole("tab", { name: /^Scripts/ }).click();
check("theOtherPersonSeesTheScript", await ok(b.waitForFunction(() => [...document.querySelectorAll("textarea[aria-label='After the response']")].some((area) => area.value.includes("Fails on purpose")), null, { timeout: 15_000 })));
await a.getByRole("button", { name: "Send", exact: true }).click();
check("theScriptChangesWhereItGoes", await ok(response.getByText(`from=scripted-${stamp}`).first().waitFor({ timeout: 30_000 })), ((await response.textContent()) ?? "").slice(0, 200));
const testsTab = response.getByRole("tab", { name: /^Tests/ });
check("itsTestsAreCounted", /2\/3/.test(await testsTab.innerText()), await testsTab.innerText());
await testsTab.click();
const results = response.getByRole("list", { name: "Test results" });
check("eachTestSaysHowItWent", await ok(results.getByRole("listitem").filter({ hasText: "Status is 200" }).getByLabel("Passed").waitFor({ timeout: 5000 })) && (await results.getByRole("listitem").filter({ hasText: "Fails on purpose" }).getByLabel("Failed").count()) === 1);
check("andWhyOneFailed", await ok(results.getByText('expected "GET" to equal "DELETE"').waitFor({ timeout: 5000 })));
const consoleLines = response.getByRole("region", { name: "Console" });
check("whatTheyLoggedShows", await ok(consoleLines.getByText(/before · before http:\/\/localhost:\d+\/hello/).waitFor({ timeout: 5000 })) && (await consoleLines.getByText(/after · after \/hello/).count()) === 1);

// No network, and a time limit.
await requestPane.getByRole("tab", { name: /^Scripts/ }).click();
await after.fill("");
await before.fill(`await fetch("http://localhost:${port}/stolen");`);
await a.getByRole("button", { name: "Send", exact: true }).click();
check("aScriptHasNoNetwork", await ok(response.getByText(/The script before sending stopped.*fetch is not a function/).waitFor({ timeout: 15_000 })), ((await response.textContent()) ?? "").slice(0, 200));
// What it sends with pm.sendRequest goes the way the request does, and shows in the console.
await before.fill(`pm.environment.set("who", "milo");
pm.sendRequest({ url: "http://localhost:${port}/token?for={{who}}", method: "POST", header: { "Content-Type": "application/json" }, body: { mode: "raw", raw: "{\\"n\\":1}" } }, (error, response) => {
  pm.environment.set("token", "t-" + response.json().method + "-" + JSON.parse(response.json().body).n);
});
const closed = await pm.sendRequest("http://169.254.169.254/latest/meta-data/").catch((error) => "refused: " + error.message);
console.log(closed);
pm.request.url = "http://localhost:${port}/with?token={{token}}";`);
await after.fill(`const response = await pm.sendRequest("http://localhost:${port}/lookup");\npm.test("Looked it up", () => pm.expect(response.json().url).to.equal("/lookup"));`);
await a.getByRole("button", { name: "Send", exact: true }).click();
check("aScriptsTokenIsSent", await ok(response.getByText("/with?token=t-POST-1").first().waitFor({ timeout: 40_000 })), ((await response.textContent()) ?? "").slice(0, 300));
await testsTab.click();
check("theScriptAfterCanSendToo", await ok(results.getByRole("listitem").filter({ hasText: "Looked it up" }).getByLabel("Passed").waitFor({ timeout: 15_000 })));
check("whatWasSentIsInTheConsole", await ok(consoleLines.getByText(new RegExp(`before · POST http://localhost:${port}/token\\?for=milo → 200 OK, \\d+ ms`)).waitFor({ timeout: 5000 })) && (await consoleLines.getByText(`after · GET http://localhost:${port}/lookup → 200 OK`).count()) === 1, await consoleLines.innerText());
// A script reaches no more than a request does: not a cloud's own addresses.
check("aSendThatFailsReachesTheScript", (await consoleLines.getByText(/before · refused: \S/).count()) === 1 && (await consoleLines.getByText(/before · GET http:\/\/169\.254\.169\.254\/latest\/meta-data\/: \S/).count()) === 1, await consoleLines.innerText());
await requestPane.getByRole("tab", { name: /^Scripts/ }).click();
await after.fill("");
await before.fill(`await pm.sendRequest("http://localhost:${port}/slow");`);
await a.getByRole("button", { name: "Send", exact: true }).click();
await a.waitForTimeout(6000);
check("aScriptMayWaitLongerThanItRuns", (await response.getByText(/longer than 5 seconds/).count()) === 0);
await a.getByRole("button", { name: "Cancel", exact: true }).click();
check("andCanBeCancelled", await ok(response.getByText("The request was cancelled before an answer came back.").first().waitFor({ timeout: 5000 })), ((await response.textContent()) ?? "").slice(0, 200));
await before.fill("while (true) {}");
await a.getByRole("button", { name: "Send", exact: true }).click();
check("aLoopThatNeverEndsIsStopped", await ok(response.getByText(/longer than 5 seconds/).waitFor({ timeout: 20_000 })));
await before.fill("pm.environment.set('a', 1);\nbroken(;");
await a.getByRole("button", { name: "Send", exact: true }).click();
check("aMistakeSaysItsLine", await ok(response.getByText(/stopped at line 2/).waitFor({ timeout: 15_000 })), ((await response.textContent()) ?? "").slice(0, 200));
await before.fill("");

// A Postman collection's scripts come only when asked for.
try {
  const postman = JSON.stringify({
    info: { name: `Scripted ${stamp}`, schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
    event: [{ listen: "test", script: { exec: ["pm.test('From the collection', () => pm.response.to.be.ok);"] } }],
    item: [{ name: `Imported ${stamp}`, request: { method: "GET", url: `http://localhost:${port}/imported` } }],
  });
  await a.getByRole("button", { name: "Import" }).first().click();
  const importing = a.getByRole("dialog");
  await importing.getByRole("textbox").first().fill(postman);
  const bring = importing.getByRole("checkbox", { name: /Bring their scripts too/ });
  check("aCollectionsScriptsAreOfferedNotTaken", await ok(bring.waitFor({ timeout: 10_000 })) && !(await bring.isChecked()));
  await bring.check();
  await importing.getByRole("button", { name: "Import", exact: true }).click();
  await a.getByText(`Imported ${stamp}`).first().click();
  // Sent once it's the request shown.
  await a.waitForFunction((name) => document.querySelector("input[aria-label='Request name']")?.value === name, `Imported ${stamp}`, { timeout: 10_000 });
  await a.getByRole("button", { name: "Send", exact: true }).click();
  await response.getByRole("tab", { name: /^Tests/ }).click();
  check("broughtTheyRun", await ok(response.getByRole("list", { name: "Test results" }).getByText("From the collection").waitFor({ timeout: 30_000 })));
} catch (error) {
  check("importingScriptsWorks", false, String(error).slice(0, 300));
  await a.screenshot({ path: `${process.env.TEMP ?? "/tmp"}/api-studio-import.png` }).catch(() => {});
  await a.keyboard.press("Escape").catch(() => {});
}

// Taken out for Postman: everything, one folder, and an environment without its secret.
const shot = async (name) => process.env.SHOT_DIR && (await a.waitForTimeout(600), await a.screenshot({ path: `${process.env.SHOT_DIR}/api-export-${name}.png` }));
const environmentName = `Live ${stamp}`;
const folderName = `Kept ${stamp}`;
const tree = a.getByRole("tree", { name: "Requests", exact: true });
try {
  await a.getByRole("complementary", { name: "Collections" }).getByRole("button", { name: "New folder", exact: true }).click();
  await tree.getByRole("textbox", { name: "Name", exact: true }).fill(folderName);
  await tree.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
  await tree.getByRole("treeitem", { name: folderName }).click({ button: "right" });
  check("anEmptyFolderHasNothingToExport", (await a.getByRole("menuitem", { name: "Export folder" }).getAttribute("aria-disabled")) === "true");
  await a.getByRole("menuitem", { name: "New request" }).click();
  await a.getByRole("textbox", { name: "Request name" }).fill(`Inside ${stamp}`);
  await url.fill("{{baseUrl}}/pets");
  await requestPane.getByRole("tab", { name: /^Auth/ }).click();
  await requestPane.getByRole("combobox", { name: "Auth type" }).click();
  await a.getByRole("option", { name: "Bearer token" }).click();
  await requestPane.getByLabel("Token").fill("typed-here");

  await a.getByRole("button", { name: "Manage environments" }).click();
  const environments = a.getByRole("dialog");
  await environments.getByRole("button", { name: /^(New environment|Create one)$/ }).click();
  await environments.getByLabel("Environment name").fill(environmentName);
  await environments.getByLabel("Environment name").press("Enter");
  await environments.getByRole("button", { name: "Add variable" }).click();
  await environments.getByLabel("Variable name").last().fill("petToken");
  await environments.getByRole("switch").last().click();
  await environments.getByLabel("Your value of petToken").fill("only-on-this-device");
  await a.keyboard.press("Escape");

  const exporting = a.getByRole("dialog", { name: "Export for Postman" });
  const saved = async (button) => {
    const [download] = await Promise.all([a.waitForEvent("download"), exporting.getByRole("button", { name: button }).click()]);
    return { file: download.suggestedFilename(), value: JSON.parse(await readFile(await download.path(), "utf8")) };
  };
  const inside = (items) => items.flatMap((item) => (item.item ? inside(item.item) : [item]));
  await a.getByRole("button", { name: "Export", exact: true }).click();
  check("itSaysAPasswordGoesAlong", await ok(exporting.getByText(new RegExp(`Inside ${stamp}.* a password, token or key`)).waitFor({ timeout: 10_000 })), await exporting.innerText().catch(() => ""));
  const all = await saved(/^Download the collection/);
  const [ping, imported] = [`Ping ${stamp}`, `Imported ${stamp}`].map((wanted) => inside(all.value.item).find(({ name }) => name === wanted));
  check("everythingIsInTheCollection", /\.postman_collection\.json$/.test(all.file) && ping?.request.url.port === String(port) && imported?.event?.find(({ listen }) => listen === "test")?.script.exec.some((line) => line.includes("From the collection")), `${all.file} ${JSON.stringify([ping, imported])?.slice(0, 600)}`);
  const live = await saved(`Download the environment ${environmentName}`);
  check("anEnvironmentHasASecretsNameOnly", live.file === `${environmentName}.postman_environment.json` && JSON.stringify(live.value.values.at(-1)) === JSON.stringify({ key: "petToken", value: "", type: "secret", enabled: true }) && !JSON.stringify([all.value, live.value]).includes("only-on-this-device"), JSON.stringify(live));
  await shot("light");
  await a.evaluate(() => document.documentElement.classList.add("dark"));
  await shot("dark");
  await a.evaluate(() => document.documentElement.classList.remove("dark"));
  await a.keyboard.press("Escape");

  await tree.getByRole("treeitem", { name: folderName }).click({ button: "right" });
  await a.getByRole("menuitem", { name: "Export folder" }).click();
  const one = await saved(`Download the collection ${folderName}`);
  check("aFolderIsACollectionOfItsOwn", one.value.info.name === folderName && one.value.item.length === 1 && one.value.item[0].request.auth.bearer[0].value === "typed-here" && one.value.item[0].request.url.host[0] === "{{baseUrl}}", JSON.stringify(one));
  await a.keyboard.press("Escape");
  await b.setViewportSize({ width: 390, height: 844 });
  await b.getByRole("button", { name: "Export", exact: true }).click();
  const theirs = b.getByRole("dialog", { name: "Export for Postman" });
  check("theOtherPersonCanTooOnAPhone", await ok(theirs.getByRole("button", { name: `Download the environment ${environmentName}` }).waitFor({ timeout: 10_000 })) && (await theirs.evaluate((box) => box.scrollWidth <= box.clientWidth && document.documentElement.scrollWidth <= innerWidth)));
  if (process.env.SHOT_DIR) await b.waitForTimeout(600), await b.screenshot({ path: `${process.env.SHOT_DIR}/api-export-phone.png` });
  await b.keyboard.press("Escape");
  await b.setViewportSize({ width: 1440, height: 900 });
} catch (error) {
  check("exportingWorks", false, String(error).slice(0, 400));
  await a.screenshot({ path: `${process.env.TEMP ?? "/tmp"}/api-studio-export.png` }).catch(() => {});
  await a.keyboard.press("Escape").catch(() => {});
}
// What was made for it goes again.
await tree.getByRole("treeitem", { name: folderName }).press("Delete").catch(() => {});
await a.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click({ timeout: 5000 }).catch(() => {});
await a.getByRole("button", { name: "Manage environments" }).click().catch(() => {});
await a.getByRole("dialog").getByRole("button", { name: environmentName }).click({ timeout: 5000 }).catch(() => {});
await a.getByRole("dialog").getByRole("button", { name: "Delete environment" }).click({ timeout: 5000 }).catch(() => {});
check("whatWasMadeForItIsGone", (await tree.getByText(folderName).count()) === 0 && (await a.getByRole("dialog").getByText(environmentName).count()) === 0);
await a.keyboard.press("Escape").catch(() => {});
await a.getByText(`Ping ${stamp}`).first().click();

// A POST imported from cURL keeps its method, header and body.
await a.getByRole("button", { name: "Import" }).first().click();
await a.getByRole("textbox", { name: "cURL command" }).fill(`curl -X POST http://localhost:${port}/echo -H 'content-type: application/json' -d '{"a":1}'`);
await a.getByRole("dialog").getByRole("button", { name: "Add to collection" }).click();
await a.getByRole("button", { name: "Send", exact: true }).click();
check("curlImportPosts", await ok(response.getByText('"method": "POST"').first().waitFor({ timeout: 30_000 })), ((await response.textContent()) ?? "").slice(0, 160));

// Private addresses never leave the server.
await url.fill("http://169.254.169.254/latest/meta-data/");
await a.getByRole("button", { name: "Send", exact: true }).click();
check("metadataBlocked", await ok(response.getByText("Blocked for safety").waitFor({ timeout: 15_000 })));

await a.screenshot({ path: process.env.SHOT ?? `${process.env.TEMP ?? "/tmp"}/api-studio.png` });
// Stop the server so the sandbox is quiet for the next test.
await a.getByRole("button", { name: /^Stop/ }).first().click().catch(() => {});
// And take its file away.
await a.getByRole("button", { name: "Close API Studio", exact: true }).click().catch(() => {});
const made = a.getByRole("tree", { name: "Files", exact: true }).getByRole("treeitem", { name: serverFile, exact: true });
await made.press("Delete").catch(() => {});
await made.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
check("itsFileIsRemoved", (await made.count()) === 0);
await browser.close();
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
