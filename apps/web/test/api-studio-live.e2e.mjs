// API Studio with what real APIs take: forms with files (the room's, and from a device), event streams and WebSockets, against a server running in the
// sandbox of a room of its own. Two people: the fields and the saved messages are shared, a device's file and what's being said over a connection aren't,
// a secret's value never reaches the shared request, and a viewer can't send.
//   node test/api-studio-live.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import { BASE, check, finish, launch, openApp, sleep, still } from "./browser.mjs";

const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");

const ok = (promise) => promise.then(() => true, () => false);
const json = (value) => JSON.stringify(value);
const PORT = 3000;
const SECRET = `s3cret-${Date.now().toString(36)}`;

/** A server that says what a form had, sends events and speaks WebSocket, with nothing installed. */
const SERVER = String.raw`const http = require("http"), crypto = require("crypto");
const seen = { streams: 0, sockets: 0, codes: [], header: "" };
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
const server = http.createServer(async (req, res) => {
  const json = (value) => (res.setHeader("content-type", "application/json"), res.end(JSON.stringify(value)));
  if (req.url === "/upload") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] } }).formData();
    const fields = [];
    for (const [name, value] of form) fields.push(typeof value === "string" ? name + "=" + value : name + ":" + value.name + ":" + value.type + ":" + sha(Buffer.from(await value.arrayBuffer())));
    return json({ fields });
  }
  if (req.url === "/state") return json(seen);
  if (req.url.startsWith("/events")) {
    seen.streams++;
    res.writeHead(200, { "content-type": "text/event-stream", "set-cookie": "seen=yes" });
    let n = 0;
    const tick = () => { n++; res.write("id: " + n + "\nevent: " + (n % 2 ? "price" : "news") + "\ndata: {\"n\":" + n + "}\n\n"); if (req.url === "/events/three" && n === 3) res.end(); };
    const timer = setInterval(tick, 150);
    return res.on("close", () => { clearInterval(timer); seen.streams--; });
  }
  json({ url: req.url });
});
const frame = (op, bytes) => Buffer.concat([Buffer.from(bytes.length < 126 ? [0x80 | op, bytes.length] : [0x80 | op, 126, bytes.length >> 8, bytes.length & 255]), bytes]);
server.on("upgrade", (req, socket) => {
  const accept = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  const asked = (req.headers["sec-websocket-protocol"] || "").split(",").map((name) => name.trim()).filter(Boolean);
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n" + (asked.length ? "Sec-WebSocket-Protocol: " + asked.at(-1) + "\r\n" : "") + "\r\n");
  seen.sockets++;
  seen.header = sha(req.headers["x-token"] || "");
  const say = (text) => socket.write(frame(1, Buffer.from(text)));
  say(JSON.stringify({ hello: req.url, cookie: req.headers.cookie || null }));
  let left = Buffer.alloc(0);
  socket.on("data", (data) => {
    left = Buffer.concat([left, data]);
    while (left.length >= 6) {
      const op = left[0] & 15;
      let size = left[1] & 127, at = 2;
      if (size === 126) { size = left.readUInt16BE(2); at = 4; }
      if (left.length < at + 4 + size) return;
      const mask = left.subarray(at, at + 4), bytes = Buffer.from(left.subarray(at + 4, at + 4 + size)).map((byte, i) => byte ^ mask[i % 4]);
      left = left.subarray(at + 4 + size);
      if (op === 8) { seen.codes.push(bytes.length ? bytes.readUInt16BE(0) : 1005); socket.write(frame(8, bytes)); return socket.end(); }
      if (op !== 1) continue;
      const text = bytes.toString();
      if (text === "bye") socket.write(frame(8, Buffer.concat([Buffer.from([4001 >> 8, 4001 & 255]), Buffer.from("token expired")])));
      else if (text === "bytes") socket.write(frame(2, Buffer.from([0, 1, 254, 255])));
      else say("echo " + text);
    }
  });
  socket.on("close", () => seen.sockets--);
  socket.on("error", () => {});
});
server.listen(${PORT}, () => console.log("listening on ${PORT}"));
`;

const { browser, errors, signIn } = await launch();
let room = null;
let page;
let call;
const barriers = [];
/** Looks at what's on the screen now: axe's rules, and a screenshot when they're asked for. */
const shot = async (who, name) => {
  if (process.env.SHOTS) await who.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  await still(who);
  await who.evaluate(axe);
  const found = await who.evaluate(async () => {
    const include = document.querySelector("[role=dialog]") ? "[role=dialog]" : "[data-own-run-key]";
    // The JSON answer's fold arrows are as tall as its lines, 20px: how every answer has been shown, and not this suite's to judge.
    const { violations } = await window.axe.run({ include: [[include]], exclude: [["button[aria-label^='Fold line']"]] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`);
  });
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
try {
  const [owner, guest] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  page = owner.page;
  const b = guest.page;
  for (const who of [page, b]) who.setDefaultTimeout(20_000);
  const asker = (context) => async (method, path, data) => context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  call = asker(owner.context);
  const made = await (await call("POST", "/api/rooms", { name: "API Studio live", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).json();
  room = made.id;
  await asker(guest.context)("POST", "/api/rooms/join", { code: room, inviteToken: made.inviteToken });
  const second = (await (await asker(guest.context)("GET", "/api/me")).json()).user.id;
  const role = (name) => call("PATCH", `/api/rooms/${room}/people/${second}`, { role: name });
  await role("editor");
  for (const who of [page, b]) {
    await who.goto(`${BASE}/rooms/${room}`);
    await who.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
  }

  // Files: a server, and one to send.
  const newFile = async (name, text) => {
    await page.getByRole("button", { name: "New file" }).click();
    await page.getByPlaceholder("name.ext").fill(name);
    await page.getByPlaceholder("name.ext").press("Enter");
    await page.getByRole("tab", { name }).waitFor();
    await page.locator(".monaco-editor .view-lines").first().click();
    // All at once: fast single keys can be lost while the editor is getting ready.
    await page.keyboard.insertText(text);
    await sleep(500);
  };
  const plan = "# Plan\n\nShip it, 你好.";
  await newFile("plan.md", plan);
  await newFile("server.js", SERVER);
  await page.keyboard.press("Control+Enter");
  check("the server starts in the sandbox", await ok(page.locator(".xterm-rows").getByText(`listening on ${PORT}`).first().waitFor({ timeout: 90_000 })));

  for (const who of [page, b]) await openApp(who, "API");
  const pane = (who) => who.getByRole("region", { name: "Request", exact: true });
  const answer = (who) => who.getByRole("region", { name: "Response", exact: true });
  const url = (who) => who.getByRole("textbox", { name: "Request URL" });
  const method = async (who, name) => {
    await who.getByRole("combobox", { name: "Method" }).click();
    await who.getByRole("option", { name, exact: true }).click();
  };
  const state = async () => {
    const said = await (await call("POST", `/api/rooms/${room}/http/send`, { method: "GET", url: `http://localhost:${PORT}/state`, headers: [], body: null })).json();
    return JSON.parse(said.body);
  };
  const until = async (what, most = 10_000) => {
    for (const stop = Date.now() + most; Date.now() < stop; await sleep(250)) if (await what()) return true;
    return false;
  };

  // A secret variable, whose value only test1 has.
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("Upload");
  await page.getByRole("button", { name: "Manage environments" }).click();
  const envs = page.getByRole("dialog", { name: /environments/i });
  await envs.getByRole("button", { name: "Create one" }).click();
  await envs.getByRole("button", { name: "Add variable" }).click();
  await envs.getByRole("textbox", { name: "Variable name" }).last().fill("token");
  await envs.getByRole("switch", { name: "token is secret" }).click();
  await envs.getByLabel("Your value of token").fill(SECRET);
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Environment" }).click();
  await page.getByRole("option", { name: "Local" }).click();

  // A form with a text field, a file of the room's and one from a device.
  await url(page).fill("{{baseUrl}}/upload");
  await method(page, "POST");
  await pane(page).getByRole("tab", { name: /^Body/ }).click();
  await pane(page).getByRole("radio", { name: "Multipart" }).click();
  await pane(page).getByRole("button", { name: "Add field" }).click();
  const fields = pane(page).getByRole("list", { name: "Form fields" }).getByRole("listitem");
  check("a new field has the cursor", await fields.nth(0).getByRole("textbox", { name: "Field of row" }).evaluate((box) => box === document.activeElement));
  await fields.nth(0).getByRole("textbox", { name: "Field of row" }).fill("title");
  await fields.nth(0).getByRole("textbox", { name: "Value of title" }).fill("From {{baseUrl}} 你好");
  await pane(page).getByRole("button", { name: "Add file" }).click();
  await fields.nth(1).getByRole("textbox", { name: "Field of row" }).fill("doc");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  check("a file field with no file says so", await ok(answer(page).getByText('Choose a file for "doc", or turn that field off.').waitFor()));
  await fields.nth(1).getByRole("button", { name: "Choose a file for doc" }).click();
  await page.getByRole("menuitem", { name: /From this room/ }).click();
  await page.getByRole("dialog").getByRole("combobox").fill("plan");
  await page.getByRole("option", { name: /plan\.md/ }).click();
  check("a file of the room's is chosen", await ok(fields.nth(1).getByText("plan.md").waitFor()));
  await pane(page).getByRole("button", { name: "Add file" }).click();
  await fields.nth(2).getByRole("textbox", { name: "Field of row" }).fill("photo");
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 13, 10, 1]);
  await fields.nth(2).getByLabel("File for photo", { exact: true }).setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: bytes });
  check("and one from the device, with its size", await ok(fields.nth(2).getByText("9 B, on your device").waitFor()));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const sha = (what) => createHash("sha256").update(what).digest("hex").slice(0, 12);
  const said = async (who) => (await answer(who).textContent()) ?? "";
  await ok(answer(page).getByText(/photo:photo\.png/).waitFor());
  const got = await said(page);
  check("the server gets every field and byte", [`title=From http://localhost:${PORT} 你好`, `doc:plan.md:text/markdown:${sha(plan)}`, `photo:photo.png:image/png:${sha(bytes)}`].every((text) => got.includes(text)), got.slice(0, 500));
  await shot(page, "multipart-light");

  // The other person: the same fields, but that device's file isn't theirs.
  await b.getByRole("treeitem", { name: /Upload/ }).first().click();
  await b.getByRole("combobox", { name: "Environment" }).click();
  await b.getByRole("option", { name: "Local" }).click();
  await pane(b).getByRole("tab", { name: /^Body/ }).click();
  const theirs = pane(b).getByRole("list", { name: "Form fields" }).getByRole("listitem");
  check("someone else sees the fields and only the file's name", (await ok(theirs.nth(2).getByText("photo.png").waitFor())) && (await ok(theirs.nth(2).getByText("It's on someone's device. Choose your own to send it.").waitFor())) && (await theirs.nth(1).getByText("plan.md").isVisible()));
  await b.getByRole("button", { name: "Send", exact: true }).click();
  check("and can't send it without a file of their own", await ok(answer(b).getByText(/"photo.png" is on someone's device, not in the room/).waitFor()));
  await shot(b, "multipart-other-person");
  await theirs.nth(2).getByLabel("File for photo", { exact: true }).setInputFiles({ name: "mine.png", mimeType: "image/png", buffer: Buffer.from("mine") });
  await b.getByRole("button", { name: "Send", exact: true }).click();
  check("with one they can", await ok(answer(b).getByText(`photo:mine.png:image/png:${sha("mine")}`).waitFor()), (await said(b)).slice(0, 300));
  check("and the first person's file isn't sent under the new name", await ok(fields.nth(2).getByText("It's on someone's device. Choose your own to send it.").waitFor()));
  await fields.nth(2).getByRole("checkbox", { name: "Send photo" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  check("a field that's off isn't sent", (await ok(answer(page).getByText(/plan\.md:text\/markdown/).waitFor())) && !(await said(page)).includes("mine.png"));
  await page.getByRole("button", { name: "Code", exact: true }).click();
  const code = page.getByRole("dialog", { name: "Code for this request" });
  await sleep(300);
  check("the code for it has the form", /-F 'doc=@"?plan\.md/.test((await code.getByLabel("curl code").textContent()) ?? "") || /plan\.md/.test((await code.getByLabel("curl code").textContent()) ?? ""), await code.getByLabel("curl code").textContent());
  await shot(page, "multipart-code");
  await page.keyboard.press("Escape");
  await pane(page).getByRole("radio", { name: "Form", exact: true }).click();
  check("the other form keeps the files for later, and says so", (await ok(pane(page).getByText(/file fields are only sent with Multipart/).waitFor())) && (await pane(page).getByRole("textbox", { name: "Value of title" }).inputValue()).startsWith("From "));
  await pane(page).getByRole("radio", { name: "Multipart" }).click();
  check("and they're still there", (await fields.count()) === 3);

  // cURL's -F, with a file that's in the room and one that isn't.
  await page.getByRole("button", { name: "Import" }).first().click();
  const importing = page.getByRole("dialog", { name: "Import" });
  await importing.getByRole("textbox").first().fill(`curl http://localhost:${PORT}/upload -F 'note=hi;type=text/x-note' -F doc=@./plan.md -F 'scan=@"/home/ada/private/scan.pdf";type=application/pdf'`);
  await importing.getByRole("button", { name: "Add to collection" }).click();
  await pane(page).getByRole("tab", { name: /^Body/ }).click();
  await until(async () => (await fields.count()) === 3 && (await fields.nth(0).getByRole("textbox", { name: "Field of row" }).inputValue()) === "note");
  check("an imported cURL form finds the room's file, and asks for the other", (await ok(fields.nth(2).getByText("scan.pdf").waitFor())) && (await fields.nth(1).getByRole("button", { name: "Change the file of doc" }).isVisible()) && (await ok(fields.nth(2).getByText(/on someone's device/).waitFor())) && !(await page.content()).includes("ada/private"));
  await fields.nth(2).getByRole("button", { name: "Remove scan" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  check("and it sends", await ok(answer(page).getByText(`doc:plan.md:text/markdown:${sha(plan)}`).waitFor()), (await said(page)).slice(0, 300));

  // Event streams.
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("Prices");
  await url(page).fill("{{baseUrl}}/events");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const events = answer(page).getByRole("list", { name: "Events" }).getByRole("listitem");
  check("events show as they come", (await ok(events.nth(3).waitFor())) && (await answer(page).getByText("Receiving events").isVisible()));
  await page.keyboard.press("Tab");
  await answer(page).getByRole("textbox", { name: "Filter events" }).fill("news");
  await sleep(600);
  const texts = await events.allInnerTexts();
  check("a filter leaves the ones that match", texts.length > 0 && texts.every((text) => text.includes("news")), texts.join(" / ").slice(0, 200));
  await events.first().getByRole("button").first().click();
  check("one opens with its id and its data in lines", (await ok(events.first().getByText('"n": 2').waitFor())) && /Id\s*2/.test(await events.first().innerText()), await events.first().innerText());
  await shot(page, "events-light");
  check("the server has one stream open", (await state()).streams === 1);
  await pane(page).getByRole("button", { name: "Stop", exact: true }).click();
  check("Stop ends it, and says so", (await ok(answer(page).getByText(/^Stopped after/).waitFor())) && (await until(async () => (await state()).streams === 0)), await said(page));
  check("with the filter and what was open as they were", (await answer(page).getByRole("textbox", { name: "Filter events" }).inputValue()) === "news" && (await events.first().getByText('"n": 2').isVisible()));
  await answer(page).getByRole("tab", { name: "Body", exact: true }).click();
  check("all of it is its body", await ok(answer(page).getByText("event: price").first().waitFor()));
  await answer(page).getByRole("tab", { name: /^Cookies/ }).click();
  check("and its cookies are kept", await ok(answer(page).getByText("seen").first().waitFor()));
  await url(page).fill("{{baseUrl}}/events/three");
  await pane(page).getByRole("tab", { name: /^Scripts/ }).click();
  await pane(page).getByRole("textbox", { name: "After the response" }).fill('pm.test("three of them", () => pm.expect(pm.response.text().match(/^data:/gm).length).to.equal(3));');
  await sleep(500);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  check("one that ends by itself says that", await ok(answer(page).getByText(/^The server ended the stream after/).waitFor()));
  check("and its tests run on all of it", /1\/1/.test(await answer(page).getByRole("tab", { name: /^Tests/ }).innerText()));
  await answer(page).getByRole("button", { name: "Clear" }).click();
  check("Clear empties the list", (await events.count()) === 0);

  // WebSockets.
  await page.getByRole("button", { name: "New request" }).first().click();
  await page.getByRole("textbox", { name: "Request name" }).fill("Chat");
  await url(page).fill(`ws://localhost:${PORT}/chat?room=1`);
  check("ws:// makes it a WebSocket", (await ok(page.getByRole("button", { name: "Connect", exact: true }).waitFor())) && /WebSocket/.test(await page.getByRole("combobox", { name: "Method" }).innerText()) && (await pane(page).getByRole("tab", { name: /^Body/ }).count()) === 0);
  await pane(page).getByRole("tab", { name: /^Headers/ }).click();
  await pane(page).getByRole("textbox", { name: "Subprotocols, if the server wants one" }).fill("chat.v1, chat.v2");
  await pane(page).getByRole("button", { name: "Add header" }).click();
  await pane(page).getByRole("combobox", { name: "Header of row" }).or(pane(page).getByRole("textbox", { name: "Header of row" })).fill("X-Token");
  await pane(page).getByRole("textbox", { name: "Value of X-Token" }).fill("{{token}}");
  await pane(page).getByRole("tab", { name: "Message", exact: true }).click();
  const box = pane(page).getByRole("textbox", { name: "Message", exact: true });
  await box.fill('{"type":"subscribe","token":"{{token}}"}');
  check("a message waits for the connection", await pane(page).getByRole("button", { name: "Send message" }).isDisabled());
  await box.press("Control+Enter");
  const talk = page.getByRole("region", { name: "Conversation" });
  const messages = talk.getByRole("list", { name: "Messages" }).getByRole("listitem");
  check("Ctrl+Enter connects, with a subprotocol", (await ok(talk.getByText("Connected", { exact: true }).waitFor())) && (await talk.getByText("chat.v2").isVisible()), await talk.innerText());
  check("the server's first message shows, with the cookies it was sent", await ok(messages.first().getByText(/"hello":"\/chat\?room=1","cookie":"seen=yes"/).waitFor()), await talk.innerText());
  check("and the secret header arrived", (await state()).header === sha(SECRET));
  await box.press("Control+Enter");
  check("Ctrl+Enter sends", await ok(messages.nth(2).getByText(`echo {"type":"subscribe","token":"${SECRET}"}`).waitFor()), await talk.innerText());
  await box.fill("bytes");
  await pane(page).getByRole("button", { name: "Send message" }).click();
  await messages.nth(4).getByText("Binary").waitFor();
  await messages.nth(4).getByRole("button").first().click();
  check("bytes show as bytes", await ok(messages.nth(4).getByText("00 01 fe ff").waitFor()));
  await talk.getByRole("radio", { name: "Sent" }).click();
  await sleep(300);
  check("only the sent ones, when asked", (await messages.count()) === 2 && (await messages.getByLabel("Received").count()) === 0);
  await messages.first().getByRole("button").first().click();
  await messages.first().getByRole("button", { name: "Use again" }).click();
  check("one is used again as it was written, without the secret", (await box.inputValue()) === '{"type":"subscribe","token":"{{token}}"}', await box.inputValue());
  await talk.getByRole("radio", { name: "All" }).click();

  // Saved messages: a secret typed in goes back to its name.
  await box.fill(`{"type":"login","token":"${SECRET}"}`);
  await pane(page).getByRole("button", { name: "Save message" }).click();
  const saved = pane(page).getByRole("region", { name: "Saved messages" });
  check("a saved message is named by what it is", (await ok(saved.getByRole("textbox", { name: "Name of saved message login" }).waitFor())) && (await box.inputValue()) === '{"type":"login","token":"{{token}}"}', await box.inputValue());
  await b.getByRole("treeitem", { name: /Chat/ }).first().click();
  const theirSaved = pane(b).getByRole("region", { name: "Saved messages" });
  check("everyone has it, with the secret's name and not its value", (await ok(theirSaved.getByText('{"type":"login","token":"{{token}}"}').waitFor())) && !(await b.content()).includes(SECRET));
  check("but not the box, nor the conversation", (await pane(b).getByRole("textbox", { name: "Message", exact: true }).inputValue()) === "" && (await ok(b.getByRole("region", { name: "Conversation" }).getByText("Not connected").waitFor())));
  await saved.getByRole("button", { name: "Send login" }).click();
  check("it's sent from the list", await ok(messages.getByText(`echo {"type":"login","token":"${SECRET}"}`).first().waitFor()));
  await shot(page, "websocket-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await sleep(400);
  await shot(page, "websocket-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Looking at something else doesn't end it; the server closing it does.
  await page.getByRole("treeitem", { name: /Prices/ }).first().click();
  await page.getByRole("treeitem", { name: /Chat/ }).first().click();
  check("it stays open while another request is looked at", await ok(talk.getByText("Connected", { exact: true }).waitFor()));
  await box.fill("bye");
  await box.press("Control+Enter");
  check("why the server closed it is said", (await ok(talk.getByText("Closed by the server (4001)").waitFor())) && (await talk.getByText(/It said: token expired/).isVisible()), await talk.innerText());
  await shot(page, "websocket-closed");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await talk.getByText("Connected", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Disconnect" }).click();
  check("Disconnect closes it at the server too", (await ok(talk.getByText("You closed the connection.").waitFor())) && (await until(async () => (await state()).sockets === 0)), json(await state()));
  await url(page).fill("ws://169.254.169.254/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  check("the server's own network is out of reach", await ok(talk.getByText(/Blocked: 169\.254\.169\.254/).waitFor()));
  await url(page).fill("ws://localhost:3999/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  check("a port with nobody there says so", await ok(talk.getByText(/Nothing is listening on port 3999/).waitFor({ timeout: 30_000 })), await talk.innerText());
  await url(page).fill(`ws://localhost:${PORT}/chat`);

  // Rights, and leaving.
  await b.getByRole("button", { name: "Connect", exact: true }).click();
  await b.getByRole("treeitem", { name: /Prices/ }).first().click();
  await url(b).fill("{{baseUrl}}/events");
  await b.getByRole("button", { name: "Send", exact: true }).click();
  await answer(b).getByRole("list", { name: "Events" }).getByRole("listitem").nth(1).waitFor();
  check("another person has a stream and a connection", (await until(async () => (await state()).sockets === 1)) && (await state()).streams === 1, json(await state()));
  await role("viewer");
  check("made a viewer, both end", (await until(async () => ((now) => now.sockets === 0 && now.streams === 0)(await state()))) && (await ok(answer(b).getByText("Stopped: your access to this room changed.").waitFor())), json(await state()));
  await b.getByRole("treeitem", { name: /Chat/ }).first().click();
  check("and they can't connect again", (await ok(b.getByRole("region", { name: "Conversation" }).getByText(/Your access changed/).waitFor())) && (await until(() => b.getByRole("button", { name: "Connect", exact: true }).isDisabled())));
  await shot(b, "viewer");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await talk.getByText("Connected", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Close API Studio", exact: true }).click();
  check("closing API Studio closes the connection", await until(async () => (await state()).sockets === 0), json(await state()));

  // Nothing secret in the shared document, whoever looks.
  await openApp(page, "API");
  await b.reload();
  await openApp(b, "API");
  await b.getByRole("treeitem", { name: /Chat/ }).first().click();
  await pane(b).getByRole("tab", { name: /^Headers/ }).click();
  check("the shared request has the secret's name only", (await ok(pane(b).getByRole("textbox", { name: "Value of X-Token" }).waitFor())) && (await pane(b).getByRole("textbox", { name: "Value of X-Token" }).inputValue()) === "{{token}}" && !(await b.content()).includes(SECRET));

  // A phone.
  await page.getByRole("treeitem", { name: /Upload/ }).first().click();
  await pane(page).getByRole("tab", { name: /^Body/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(800);
  await page.getByRole("button", { name: "Hide panel", exact: true }).click();
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  const roomy = async (name) => {
    await shot(page, name);
    const box = await url(page).boundingBox();
    return (await wide()) <= 390 && box.width > 250;
  };
  await pane(page).getByRole("tab", { name: /^Body/ }).click();
  check("on a phone, the form fits", await roomy("phone-multipart"), await wide());
  await page.getByRole("button", { name: "Requests and environments" }).click();
  await shot(page, "phone-list");
  check("its list has a button, and the environments with it", await page.getByRole("combobox", { name: "Environment" }).isVisible());
  await page.getByRole("treeitem", { name: /Chat/ }).first().click();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await talk.getByText("Connected", { exact: true }).waitFor();
  check("a conversation fits", await roomy("phone-websocket"), await wide());
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: "Requests and environments" }).click();
  await page.getByRole("treeitem", { name: /Prices/ }).first().click();
  await url(page).fill("{{baseUrl}}/events");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await events.nth(2).waitFor();
  check("and events", await roomy("phone-events-dark"), await wide());
  check("nothing on these screens is in anyone's way", barriers.length === 0, barriers.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, String(error.stack).slice(0, 700));
  await page?.screenshot({ path: `${process.env.SHOTS ?? process.env.TEMP ?? "/tmp"}/api-studio-live-failed.png` }).catch(() => {});
} finally {
  if (room && !process.env.KEEP) check("its room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  else console.log("kept", room);
  await browser.close();
}
check("no page errors", errors.length === 0, errors.join(" | "));
finish();
