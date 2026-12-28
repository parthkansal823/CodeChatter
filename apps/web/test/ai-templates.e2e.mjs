/**
 * The AI templates as someone would use them, each in a room of its own that goes afterwards: Start, open the
 * preview, use it, and run its tests. Real sandboxes and packages; the model is a stand-in on Ollama's port.
 *    node test/ai-templates.e2e.mjs      (from apps/web, with the dev stack running, AI_PROVIDER=ollama and Ollama itself not running)
 * TEMPLATES=ai-agent runs one of them. All three take about two minutes.
 */
import { createServer } from "node:http";
import { json } from "node:stream/consumers";

import { BASE, check, finish, launch, openApp } from "./browser.mjs";

const only = process.env.TEMPLATES?.split(",");
const ok = (promise) => promise.then(() => true, () => false);

/** What the model says next, set by each part: text, or tools to call. It sees the messages. */
let answer = () => "Fine.";
const asked = [];
const embedded = [];
const model = createServer(async (request, response) => {
  const body = await json(request).catch(() => ({}));
  if (request.url.includes("/embeddings")) {
    const texts = [body.input].flat();
    embedded.push(...texts);
    // Close in meaning is whatever shares its main word here.
    const vector = (text) => ["leave", "laptop", "hotel", "parking"].map((word) => (text.toLowerCase().includes(word) ? 1 : 0.01));
    response.setHeader("content-type", "application/json");
    return response.end(JSON.stringify({ object: "list", model: "stand-in", usage: { prompt_tokens: 1, total_tokens: 1 }, data: texts.map((text, index) => ({ object: "embedding", index, embedding: vector(text) })) }));
  }
  if (!request.url.endsWith("/chat/completions")) return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [] }));
  asked.push(body);
  const said = answer(body.messages);
  response.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "stand-in", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  if (typeof said === "string") for (const piece of said.match(/[\s\S]{1,12}/g)) chunk({ content: piece });
  else {
    said.forEach(({ name, args }, index) => {
      const text = JSON.stringify(args);
      chunk({ tool_calls: [{ index, id: `call-${asked.length}-${index}`, type: "function", function: { name, arguments: text.slice(0, 5) } }] });
      chunk({ tool_calls: [{ index, function: { arguments: text.slice(5) } }] });
    });
  }
  chunk({}, typeof said === "string" ? "stop" : "tool_calls");
  response.end("data: [DONE]\n\n");
});
await new Promise((resolve, reject) => {
  model.once("error", () => reject(new Error("Something is on port 11434 (Ollama?). This test puts its own model there: stop it first.")));
  model.listen(11434, resolve);
});

const { browser, errors, signIn } = await launch();
const { page } = await signIn("test1@codechatter.local");
const call = async (method, path, data) => {
  const response = await page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  return response.status() === 204 ? null : response.json();
};

/** A room from a template, its dev server running, its preview open; `run` runs a command in its sandbox. */
async function start(name, { id, port, installs, heading }, tryIt) {
  if (only && !only.includes(id)) return;
  let room = null;
  let token = null;
  let preview = null;
  try {
    await page.goto(`${BASE}/dashboard`);
    await page.getByRole("button", { name: "New room" }).first().click();
    await page.getByLabel("Name").fill(`${name} check`);
    await page.getByRole("textbox", { name: /template/i }).fill(name);
    await page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
    await page.getByRole("button", { name: "Create room" }).click();
    await page.getByRole("heading", { name: /is ready$/ }).waitFor({ timeout: 30_000 });
    room = /Room code (\w{6})/.exec(await page.getByRole("dialog").innerText())?.[1];
    await page.getByRole("button", { name: "Open room" }).click();
    await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
    token = await call("POST", "/api/me/agents", { name: `${id} test`, access: "run", rooms: [room], days: 7 });
    const rest = async (path, data) => (await fetch(`${BASE}/api/v1/rooms/${room}/${path}`, { method: "POST", headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" }, body: JSON.stringify(data) })).json();

    await page.keyboard.press("Control+`");
    await page.getByRole("tab", { name: "Dev server", exact: true }).click();
    await page.getByRole("button", { name: installs ? "Allow installs and start" : "Start", exact: true }).click({ timeout: 60_000 });
    await page.getByText(`Running on port ${port}`, { exact: true }).waitFor({ timeout: 4 * 60_000 });
    [preview] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open preview" }).click()]);
    const mistakes = [];
    preview.on("pageerror", (error) => mistakes.push(error.message));
    preview.setDefaultTimeout(20_000);
    check(`${id}: it starts, and its page opens`, await ok(preview.getByRole("heading", { name: heading }).waitFor({ timeout: 60_000 })));
    await tryIt(preview, { rest, run: async (command) => JSON.stringify(await rest("commands", { command })) });
    check(`${id}: its page has no errors`, mistakes.length === 0, mistakes.join(" | "));
  } catch (error) {
    check(`${id}: ran to the end`, false, error.message);
    if (process.env.SHOT_DIR) await (preview && !preview.isClosed() ? preview : page).screenshot({ path: `${process.env.SHOT_DIR}/ai-template-${id}.png` }).catch(() => {});
  } finally {
    await preview?.close().catch(() => {});
    if (token) await call("DELETE", `/api/me/agents/${token.agent?.id ?? token.id}`).catch(() => {});
    if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  }
}

await start("AI agent", { id: "ai-agent", port: 3000, installs: false, heading: "An AI agent" }, async (preview, { run }) => {
  const log = preview.getByRole("log");
  const say = async (text) => {
    await preview.getByRole("textbox").fill(text);
    await preview.getByRole("button", { name: "Send" }).click();
  };
  const results = (messages) => messages.filter(({ role }) => role === "tool").map(({ content }) => content);
  const turns = [
    [{ name: "list_files", args: {} }],
    [{ name: "read_file", args: { path: "orders.csv" } }, { name: "days_between", args: { from: "2026-12-05", to: "2026-12-28" } }],
    [{ name: "write_file", args: { path: "replies/1043.md", text: "Dear Sara,\nyour lamp goes out on 8 January." } }],
    "Sara has waited 23 days. I wrote her a reply.",
  ];
  let turn = 0;
  answer = () => turns[turn++] ?? "Fine.";
  await say("Which orders have waited more than 14 days? Write each customer a reply.");
  const card = log.locator("details").filter({ hasText: "write file: replies/1043.md" });
  check("ai-agent: it asks before writing, and shows what", (await ok(card.getByText("Write this file?").waitFor({ timeout: 30_000 }))) && (await card.getByText("your lamp goes out on 8 January").isVisible()));
  if (process.env.SHOT_DIR) await preview.screenshot({ path: `${process.env.SHOT_DIR}/ai-agent-asks.png`, fullPage: true });
  check("ai-agent: nothing is written before the yes", !(await run("cat desk/replies/1043.md")).includes("Dear Sara"));
  await card.getByRole("button", { name: "Yes, write it" }).click();
  check("ai-agent: then it's done, and it says so", await ok(log.getByText("I wrote her a reply.").waitFor({ timeout: 20_000 })));
  check("ai-agent: the file is there", (await run("cat desk/replies/1043.md")).includes("Dear Sara"));
  const last = results(asked.at(-1).messages);
  check("ai-agent: the model got every result", last.length === 4 && last[0].includes("orders.csv") && last[1].includes("Sara Petit") && last[2] === "23 days" && last[3] === "Wrote replies/1043.md.", JSON.stringify(last));

  turn = 0;
  turns.splice(0, turns.length, [{ name: "write_file", args: { path: "orders.csv", text: "gone" } }], "All right, I've left it.");
  await say("Now delete the orders");
  await log.locator("details").filter({ hasText: "write file: orders.csv" }).getByRole("button", { name: "No", exact: true }).click();
  await log.getByText("I've left it.").waitFor();
  check("ai-agent: a no is a no, and the model is told", results(asked.at(-1).messages).at(-1) === "The person said no." && (await run("cat desk/orders.csv")).includes("Sara Petit"));
  check("ai-agent: it carries on from what was said", asked.at(-1).messages.some(({ content }) => content === "Sara has waited 23 days. I wrote her a reply."));
  check("ai-agent: its own tests pass", /pass 7\b/.test(await run("node --test")));
});

await start("Chat with your documents", { id: "docs-chat", port: 8000, installs: true, heading: "Chat with your documents" }, async (preview, { rest, run }) => {
  const log = preview.getByRole("log");
  const ask = async (question, says) => {
    answer = () => says;
    await preview.getByRole("textbox").fill(question);
    await preview.getByRole("button", { name: "Ask" }).click();
    await log.getByText(says).last().waitFor({ timeout: 30_000 });
  };
  await ask("How many days of leave do I get?", "You get 25 days [1].");
  const source = log.locator("details").first();
  check("docs-chat: the answer has its passages", (await source.locator("summary").innerText()).startsWith("[1] leave.md, Leave / Annual leave"));
  await source.locator("summary").click();
  check("docs-chat: which can be read", await source.getByText("Everyone has 25 days of paid leave").isVisible());
  if (process.env.SHOT_DIR) await preview.screenshot({ path: `${process.env.SHOT_DIR}/docs-chat.png`, fullPage: true });
  check("docs-chat: the model was given them, and told to use nothing else", /Everyone has 25 days/.test(asked.at(-1).messages.at(-1).content) && /from nothing else/.test(asked.at(-1).messages[0].content));
  const before = embedded.length;
  await rest("files/change", { write: [{ path: "documents/parking.md", content: "# Parking\n\nVisitors use bay 12, behind the kitchen.\n" }] });
  await page.waitForTimeout(1500);
  await ask("Where do visitors park? Is there a parking bay?", "In bay 12 [1].");
  check("docs-chat: a new document is found at the next question", /\[1\] parking\.md/.test(asked.at(-1).messages.at(-1).content));
  const passages = embedded.slice(before).filter((text) => text.includes("\n"));
  check("docs-chat: only what's new is embedded", passages.length === 1 && passages[0].includes("bay 12"), JSON.stringify(passages));
  check("docs-chat: a follow-up knows what came before", asked.at(-1).messages.some(({ content }) => content === "You get 25 days [1]."));
  check("docs-chat: its own tests pass", /10 passed/.test(await run("pytest -q")));
});

await start("MCP server", { id: "mcp-server", port: 3000, installs: true, heading: "The MCP server is running" }, async (preview, { run }) => {
  await openApp(page, "MCP");
  const tool = page.getByRole("region", { name: "MCP servers" });
  const tools = tool.getByRole("navigation", { name: "Its tools" });
  check("mcp-server: the MCP tool lists it already", await ok(tools.getByRole("button", { name: "add_note" }).waitFor({ timeout: 90_000 })));
  await tools.getByRole("button", { name: "add_note" }).click();
  const add = tool.getByRole("region", { name: "Tool add_note" });
  await add.getByLabel(/^text \(needed\)/).fill("Water the plants on Friday");
  await add.getByRole("button", { name: "Call add_note" }).click();
  check("mcp-server: a tool works from it", await ok(add.getByText(/^Saved: 1\. Water the plants on Friday/).first().waitFor({ timeout: 60_000 })));
  await preview.reload();
  check("mcp-server: served over HTTP too, with the same notes", await ok(preview.getByText("Notes so far: 1.").waitFor()));
  check("mcp-server: its own tests pass", /pass 5\b/.test(await run("npm test")));
  check("mcp-server: its types are right", /"exitCode":0|"code":0/.test(await run("npm run typecheck")));
});

await browser.close();
model.close();
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
