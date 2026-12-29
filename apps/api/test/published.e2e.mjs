// A page published to the web, read by someone with only its link, on the dev stack: what they get and what never comes with it, and everything that closes
// the link: taking it back, the bin (the page's own or one above it), archiving the room, an interview, a demo guest's room, and an organisation that keeps its rooms to itself.
// And addresses of their author's choosing: who may choose one, whose names they are, and that nobody can take or find out another's.
//   node --env-file=../../.env test/published.e2e.mjs        (from apps/api, with the dev stack running)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { signServiceToken } from "@codechatter/auth/service-token";
import { addressedSubject, publishedSubject } from "@codechatter/contracts";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";

const API = `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api`;
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 700)}`}`);
};

/** Yjs and the live document, as collab has them: the API has neither. */
const collab = new URL("../../collab/node_modules/", import.meta.url);
const Y = await import(new URL("yjs/dist/yjs.mjs", collab));
const { createBinaryFileAtPath, createFileAtPath, filesDocName, roomDocName } = await import(new URL("@codechatter/workspace-model/dist/index.js", collab));
const { createPage, restorePage, setPublished, trashPage } = await import(new URL("@codechatter/workspace-model/dist/docs/pages-model.js", collab));
const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import(new URL("@hocuspocus/provider/dist/hocuspocus-provider.esm.js", collab));
const { default: WebSocket } = await import("ws");

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const { auditEvents, organization, orgPolicies, pageAddresses, roomMembers, rooms, user } = schema;
const tag = `published-${randomBytes(4).toString("hex")}`;
/** In everything that must not come out, each with its own ending to say which did. */
const HIDDEN = `HIDDEN${randomBytes(6).toString("hex")}`;
const hidden = (what) => `${HIDDEN}-${what}`;
// Built here, so that no scan of the repo finds a key in it.
const KEY = ["sk", "proj", randomBytes(24).toString("hex")].join("-");

async function signIn(email) {
  const response = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const api = async (method, path, body) => {
    const binary = body instanceof Uint8Array;
    const answer = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": binary ? "application/octet-stream" : "application/json" }) }, body: binary ? body : body && JSON.stringify(body) });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  return { api, cookie, id: (await api("GET", "/me")).user.id };
}
/** Someone who's never signed in, with an address of their own so the limit isn't shared with whoever else is testing. */
const visitor = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
const visit = (path) => ask(`published/${path}`, visitor);
/** By the address its author chose. */
const visitAt = (path, ip = visitor) => ask(`published-at/${path}`, ip);
async function ask(path, ip) {
  const response = await fetch(`${API}/${path}`, { headers: { "x-forwarded-for": ip } });
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString("utf8");
  return { status: response.status, headers: response.headers, bytes, text, body: text.startsWith("{") ? JSON.parse(text) : null };
}

/** Changes one of a room's live documents, as someone with it open does, and waits until it's saved. */
async function edit(name, change) {
  const doc = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: () => signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub: name }, 300) });
  provider.attach();
  await Promise.race([new Promise((resolve) => provider.on("synced", resolve)), sleep(15_000).then(() => Promise.reject(new Error(`${name} didn't come`)))]);
  const answer = change(doc);
  for (let i = 0; i < 100 && provider.hasUnsyncedChanges; i += 1) await sleep(50);
  provider.destroy();
  socket.destroy();
  return answer;
}
/** Blocks as the editor keeps them: a string, [text, marks], or { node, attrs, of }. */
function write(parent, nodes) {
  for (const node of nodes) {
    if (typeof node === "string" || Array.isArray(node)) {
      const text = new Y.XmlText();
      parent.push([text]);
      typeof node === "string" ? text.insert(0, node) : text.insert(0, node[0], node[1]);
      continue;
    }
    const element = new Y.XmlElement(node.node);
    parent.push([element]);
    for (const [key, value] of Object.entries(node.attrs ?? {})) element.setAttribute(key, value);
    write(element, node.of ?? []);
  }
}
const say = (...of) => ({ node: "paragraph", of });
/** Asks until it's as expected, as what someone writes is saved a moment later. */
async function until(path, right) {
  let answer;
  for (let i = 0; i < 40; i += 1) {
    answer = await visit(path);
    if (right(answer)) return answer;
    await sleep(250);
  }
  return answer;
}

const made = [];
const made2 = [];
let orgId;
let owner;
try {
  owner = await signIn("test1@codechatter.local");
  orgId = (await owner.api("POST", "/auth/organization/create", { name: "Published", slug: tag })).id;
  await owner.api("POST", "/auth/organization/set-active", { organizationId: orgId });
  const make = async (name) => {
    const room = await owner.api("POST", "/rooms", { name, templateId: "blank", visibility: "private", joinPolicy: "invite" });
    made.push(room.id);
    return room.id;
  };
  const [room, other] = [await make("Published"), await make("Another")];
  await db.update(rooms).set({ orgId }).where(inArray(rooms.id, made));

  const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const [shown, secret, notOne] = await Promise.all([
    owner.api("POST", `/rooms/${room}/blobs?name=logo.png&type=image/png`, picture),
    owner.api("POST", `/rooms/${room}/blobs?name=salaries.png&type=image/png`, Buffer.concat([picture, randomBytes(8)])),
    owner.api("POST", `/rooms/${room}/blobs?name=salaries.html&type=text/html`, Buffer.from(`<script>${hidden("html")}</script>`)),
  ]);
  const [logo, drawing, code, fake] = await edit(filesDocName(room), (doc) => {
    const ids = [createBinaryFileAtPath(doc, "logo.png", shown), createFileAtPath(doc, "plan.svg", `<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'><!-- ${KEY} --><text class='a' data-key='${KEY}'>Use ${KEY}</text></svg>`), createFileAtPath(doc, "src/inside.ts", hidden("a-file")), createBinaryFileAtPath(doc, "salaries.html", notOne)];
    createBinaryFileAtPath(doc, "salaries.png", secret);
    return ids;
  });
  const ids = await edit(roomDocName(room, "pages"), (doc) => {
    const top = createPage(doc, { title: "Handbook", createdBy: owner.id });
    const page = createPage(doc, { title: "Setting up", icon: "🚀", parentId: top, createdBy: owner.id });
    const draft = createPage(doc, { title: hidden("another-page"), createdBy: owner.id });
    return { top, page, draft, token: setPublished(doc, page, true) };
  });
  await Promise.all([
    edit(roomDocName(room, "page", ids.draft), (doc) => write(doc.getXmlFragment("content"), [say(hidden("another-page-text"))])),
    edit(roomDocName(room, "notes"), (doc) => write(doc.getXmlFragment("content"), [say(hidden("notes"))])),
    edit(roomDocName(room, "page", ids.page), (doc) => {
      write(doc.getXmlFragment("content"), [
        { node: "heading", attrs: { level: 1 }, of: ["Start here"] },
        say("Read ", ["the site", { link: { href: "https://example.com/start" } }], " and ", ["this", { bold: {}, "comment--x": { threadId: hidden("thread") } }], " in ", { node: "wikiLink", attrs: { kind: "page", target: ids.top, label: "x" } }, "."),
        say(`The key is ${KEY}.`),
        say(["the dashboard", { link: { href: `https://example.com/?api_key=${KEY}` } }]),
        { node: "codeBlock", attrs: { language: "python", blockId: hidden("block"), ranBy: hidden("person") }, of: [`API_KEY = "${KEY}"\nprint("hello")`] },
        { node: "roomImage", attrs: { fileId: logo, sha256: shown.sha256, alt: "Our logo" } },
        { node: "roomImage", attrs: { fileId: drawing, sha256: "", alt: "" } },
        { node: "roomImage", attrs: { fileId: code, sha256: "", alt: "" } },
        { node: "roomImage", attrs: { fileId: fake, sha256: notOne.sha256, alt: "" } },
        { node: "comingLater", attrs: { data: hidden("attribute") }, of: [say("Words in a block it doesn't know")] },
      ]);
      doc.getMap("comments").set("t1", new Y.Map(Object.entries({ quote: "this", at: Date.now(), messages: Y.Array.from([{ id: "m1", by: owner.id, at: Date.now(), text: hidden("comment") }]) })));
      doc.getMap("outputs").set("o1", hidden("output"));
    }),
  ]);
  const link = `${room}/${ids.page}/${ids.token}`;

  const read = await until(link, ({ body }) => body?.blocks.length > 0);
  const { body } = read;
  check("someone who isn't signed in reads the page", read.status === 200 && body?.title === "Setting up" && body.icon === "🚀" && body.blocks[0]?.content?.[0]?.text === "Start here", read.text);
  check("with its links, and the names of the room's pages", read.text.includes("https://example.com/start") && read.text.includes('{"mention":"Handbook"}'), read.text);
  check("no key comes with it: not in the words, a link, the code or a drawing", !read.text.includes(KEY) && !read.text.includes(KEY.slice(8)) && read.text.includes('print(\\"hello\\")') && read.text.includes("the dashboard"), read.text);
  check("no comment, output, id of a person or block, other page or file is in it", !read.text.includes(HIDDEN) && !read.text.includes(owner.id) && !read.text.includes(room) && !read.text.includes(ids.top), read.text);
  check("a block it doesn't know gives only its words", read.text.includes("Words in a block it doesn't know"), read.text);
  check("search engines and caches are asked to leave it", /noindex/.test(read.headers.get("x-robots-tag")) && /no-store/.test(read.headers.get("cache-control")), [...read.headers]);
  check("it says nothing about who may read it from elsewhere", !read.headers.get("access-control-allow-origin"), read.headers.get("access-control-allow-origin"));

  const image = await visit(`${link}/pictures/${shown.sha256}`);
  check("its picture comes, as a picture", image.status === 200 && image.bytes.equals(picture) && image.headers.get("content-type") === "image/png" && image.headers.get("x-content-type-options") === "nosniff", [image.status, [...image.headers]]);
  const plan = body.blocks.find((block) => block.kind === "picture" && block.svg)?.svg;
  check("a drawing that's text in the room comes with the page, whole but for the key in it", plan?.startsWith("<svg") && /<text class='a' data-key='\[removed[^'<]*'>Use \[removed[^<]*<\/text><\/svg>$/.test(plan), plan ?? body.blocks);
  const others = await Promise.all([secret.sha256, notOne.sha256, "a".repeat(64), "../../x"].map((sha256) => visit(`${link}/pictures/${sha256}`)));
  check("no other file of the room does, nor one that isn't a picture", others.every(({ status, text }) => status === 404 && !text.includes(HIDDEN)), others.map(({ status, text }) => [status, text]));

  const wrong = { "another token": `${room}/${ids.page}/${"0".repeat(32)}`, "a page that isn't published": `${room}/${ids.draft}/${ids.token}`, "the page above it": `${room}/${ids.top}/${ids.token}`, "another room": `${other}/${ids.page}/${ids.token}`, "no such room": `ZZZZZZ/${ids.page}/${ids.token}`, "no token": `${room}/${ids.draft}/null`, "a longer token": `${link}0`, "someone's notes": `${room}/notes/${ids.token}`, "a room's address": `x%2F..%2Fy/${ids.page}/${ids.token}` };
  const nothing = await Promise.all(Object.entries(wrong).map(async ([what, path]) => [what, await visit(path)]));
  const said = new Set(nothing.map(([, { body }]) => body?.detail));
  check("a wrong link opens nothing, and every one is answered the same", nothing.every(([, { status }]) => status === 404) && said.size === 1, nothing.map(([what, { status, text }]) => [what, status, text]));

  // Collab gives a page only to the API.
  const inside = (sub, headers = {}) => fetch(`${COLLAB.replace(/^ws/, "http")}/internal/rooms/${room}/published/${ids.page}/${ids.token}`, { headers: { ...(sub && { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub }, 60)}` }), ...headers } }).then(({ status }) => status);
  const subject = publishedSubject(room, ids.page);
  const answers = await Promise.all([inside(subject), inside(null), inside(publishedSubject(other, ids.page)), inside(roomDocName(room, "pages")), inside(subject, { "x-forwarded-for": "203.0.113.9" })]);
  check("collab answers only the API, for that page", answers.join() === "200,404,404,404,404", answers);

  const pages = (change) => edit(roomDocName(room, "pages"), change);
  const isShut = async () => (await until(link, ({ status }) => status === 404)).status === 404;
  const isOpen = async () => (await until(link, ({ status }) => status === 200)).status === 200;
  await edit(roomDocName(room, "page", ids.page), (doc) => write(doc.getXmlFragment("content"), [say("Added just now")]));
  check("what's written later is there the next time it's read", (await until(link, ({ text }) => text.includes("Added just now"))).text.includes("Added just now"));
  await pages((doc) => trashPage(doc, ids.top));
  const binned = await isShut();
  await pages((doc) => restorePage(doc, ids.top));
  check("in the bin with the page above it, it's closed; brought back, it's open", binned && (await isOpen()));

  const set = (fields) => owner.api("GET", `/orgs/${orgId}/policy`).then((view) => owner.api("PUT", `/orgs/${orgId}/policy`, { ...(view.policy ?? view), ...fields }));
  for (const [name, off] of [["public rooms", { publicRooms: false }], ["guests", { guests: false }]]) {
    await set(off);
    const shut = (await visit(link)).status;
    // At once, not when what's remembered of the page has run out.
    const pictureShut = (await visit(`${link}/pictures/${shown.sha256}`)).status;
    await set({ publicRooms: true, guests: true });
    check(`an organisation without ${name} has no public pages`, shut === 404 && pictureShut === 404 && (await isOpen()), [shut, pictureShut]);
  }
  await db.insert(user).values({ id: tag, name: "A guest", email: `${tag}@guest.codechatter.local`, emailVerified: true });
  for (const [name, fields, back] of [["a demo guest's room", { createdBy: tag }, { createdBy: owner.id }], ["an archived room", { archivedAt: new Date() }, { archivedAt: null }], ["an interview", { kind: "interview" }, { kind: "workspace" }]]) {
    await db.update(rooms).set(fields).where(eq(rooms.id, room));
    const shut = (await visit(link)).status;
    await db.update(rooms).set(back).where(eq(rooms.id, room));
    check(`${name} has none`, shut === 404 && (await isOpen()), shut);
  }

  await pages((doc) => setPublished(doc, ids.page, false));
  const back = await isShut();
  const pictureGone = (await visit(`${link}/pictures/${shown.sha256}`)).status;
  const again = await pages((doc) => setPublished(doc, ids.page, true));
  const fresh = await until(`${room}/${ids.page}/${again}`, ({ status }) => status === 200);
  check("taken back, the link and its pictures are closed, and publishing again makes another link", back && pictureGone === 404 && again !== ids.token && fresh.status === 200 && (await visit(link)).status === 404, [back, pictureGone, fresh.status]);

  // An address of its own.
  const other2 = await signIn("test2@codechatter.local");
  const change = async (who, method, page, body, at = room) => {
    const answer = await fetch(`${API}/rooms/${at}/pages/${page}/address`, { method, headers: { origin: ORIGIN, cookie: who.cookie, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    return { status: answer.status, body: await answer.json().catch(() => null) };
  };
  const strangers = [await change(other2, "GET", ids.page), await change(other2, "PUT", ids.page, { name: "mine" }), await change(other2, "DELETE", ids.page)].map(({ status }) => status);
  await db.insert(roomMembers).values({ roomId: room, userId: other2.id, role: "viewer" });
  const viewer = [await change(other2, "GET", ids.page), await change(other2, "PUT", ids.page, { name: "mine" }), await change(other2, "DELETE", ids.page)].map(({ status }) => status);
  // Someone who isn't in a private room isn't told there is one.
  check("only who can edit the room chooses its pages' addresses", strangers.join() === "404,404,404" && viewer.join() === "200,403,403", [strangers, viewer]);
  const chosen = await change(owner, "PUT", ids.page, { name: " Setting-Up " });
  check("a page gets an address among its organisation's, without the room's code", chosen.status === 200 && chosen.body.space === tag && chosen.body.name === "setting-up" && chosen.body.others.length === 0, chosen);
  const at = `${tag}/setting-up`;
  const byName = await visitAt(at);
  check("which opens it, with its pictures, and with nothing about the room", byName.status === 200 && byName.body.title === "Setting up" && !byName.text.includes(room) && !byName.text.includes(HIDDEN) && !byName.text.includes(KEY) && /noindex/.test(byName.headers.get("x-robots-tag")) && (await visitAt(`${at}/pictures/${shown.sha256}`)).status === 200, byName.text);
  check("in capitals too, and no other file of the room", (await visitAt(`${tag}/Setting-UP`)).status === 200 && (await visitAt(`${at}/pictures/${secret.sha256}`)).status === 404);
  check("the long link works as before", (await visit(`${room}/${ids.page}/${again}`)).status === 200);
  const bad = [];
  for (const name of ["", "a b", "../x", "-a", "a--b", "x".repeat(61), 5, null]) bad.push((await change(owner, "PUT", ids.page, { name })).status);
  check("an address is plain letters, digits and hyphens", bad.every((status) => status === 400), bad);

  // Whose it is.
  const elsewhere = await change(owner, "PUT", ids.draft, { name: "setting-up" }, other);
  check("another room can't take it, and isn't told whose it is", elsewhere.status === 409 && elsewhere.body.detail === "That address is taken. Choose another." && (await visitAt(at)).body?.title === "Setting up", elsewhere);
  const sibling = await change(owner, "PUT", ids.draft, { name: "setting-up" });
  check("nor another page of the room, unless it's asked to", sibling.status === 409 && /Another page of this room/.test(sibling.body.detail), sibling);
  const forced = await change(owner, "PUT", ids.draft, { name: "setting-up", move: true }, other);
  check("asking to doesn't move another room's", forced.status === 409 && (await visitAt(at)).status === 200, forced);
  const moved = await change(owner, "PUT", ids.draft, { name: "setting-up", move: true });
  const unpublished = await visitAt(at);
  check("moved to a page that isn't published, it opens nothing", moved.status === 200 && unpublished.status === 404 && !unpublished.text.includes(HIDDEN), [moved, unpublished.text]);
  const never = await visitAt(`${tag}/no-such-page`);
  check("which is the same answer as for an address nobody has", never.status === 404 && never.body.detail === unpublished.body.detail, [never.body, unpublished.body]);
  await change(owner, "PUT", ids.page, { name: "setting-up", move: true });
  const two = await Promise.all([change(owner, "PUT", ids.page, { name: "at-once" }), change(owner, "PUT", ids.draft, { name: "at-once" }, other), change(owner, "PUT", ids.top, { name: "at-once" }, other)]);
  check("when several choose the same one at once, one gets it", two.filter(({ status }) => status === 200).length === 1 && two.filter(({ status }) => status === 409).length === 2, two.map(({ status }) => status));
  await change(owner, "DELETE", ids.draft, null, other);
  await change(owner, "DELETE", ids.top, null, other);
  await change(owner, "PUT", ids.page, { name: "setting-up" });

  // Another organisation's names are its own, and so are those of someone's own workspace.
  const org2 = (await owner.api("POST", "/auth/organization/create", { name: "Published too", slug: `${tag}-2` })).id;
  made2.push(org2);
  await db.update(rooms).set({ orgId: org2 }).where(eq(rooms.id, other));
  const theirs = await change(owner, "PUT", ids.draft, { name: "setting-up" }, other);
  check("another organisation can have the same name, at its own address", theirs.status === 200 && theirs.body.space === `${tag}-2` && (await visitAt(at)).status === 200 && (await visitAt(`${tag}-2/setting-up`)).status === 404, theirs);
  const [personal] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, `u-${owner.id}`));
  await db.update(rooms).set({ orgId: personal.id }).where(eq(rooms.id, other));
  check("a room that left the organisation leaves its addresses too", (await change(owner, "GET", ids.draft, null, other)).body.name === null && (await visitAt(`${tag}-2/setting-up`)).status === 404);
  const own = await change(owner, "PUT", ids.draft, { name: "setting-up" }, other);
  check("in someone's own workspace it's under the room's code, not under who they are", own.status === 200 && own.body.space === other, own);
  await db.update(rooms).set({ orgId }).where(eq(rooms.id, other));

  // What closes it.
  await set({ publicRooms: false });
  const closed = [(await visitAt(at)).status, (await visitAt(`${at}/pictures/${shown.sha256}`)).status, (await change(owner, "PUT", ids.page, { name: "another" })).status, (await change(owner, "GET", ids.page)).body.name];
  await set({ publicRooms: true });
  check("without public pages in the organisation it's closed, and none can be chosen", closed.join() === "404,404,403,setting-up" && (await visitAt(at)).status === 200, closed);
  await pages((doc) => setPublished(doc, ids.page, false));
  let shut = null;
  for (let i = 0; i < 40 && shut !== 404; i += 1) (shut = (await visitAt(at, `198.51.100.${i + 1}`)).status), await sleep(250);
  // Its long link is a new one again.
  const latest = await pages((doc) => setPublished(doc, ids.page, true));
  let reopened = null;
  for (let i = 0; i < 40 && reopened !== 200; i += 1) (reopened = (await visitAt(at, `198.51.100.${i + 50}`)).status), await sleep(250);
  check("taking the page back closes it, and publishing it again opens it", shut === 404 && reopened === 200, [shut, reopened]);
  const gone = await change(owner, "DELETE", ids.page);
  check("taken away, it opens nothing", gone.status === 200 && gone.body.name === null && (await visitAt(at)).status === 404, gone);
  const log2 = (await db.select({ action: auditEvents.action, data: auditEvents.data }).from(auditEvents).where(eq(auditEvents.orgId, orgId))).filter(({ action }) => action.startsWith("page.address"));
  check("the organisation's log has each", log2.some(({ action, data }) => action === "page.address" && data.address === at) && log2.some(({ action }) => action === "page.address.remove"), log2);

  const insideAt = (sub) => fetch(`${COLLAB.replace(/^ws/, "http")}/internal/rooms/${room}/published/${ids.page}/by-address`, { headers: { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "collab", sub }, 60)}` } }).then(({ status }) => status);
  const words = [await insideAt(addressedSubject(room, ids.page)), await insideAt(subject), await insideAt(addressedSubject(other, ids.page))];
  check("collab gives a page without its link's token only when the API says it's by address", words.join() === "200,404,404" && (await visit(`${room}/${ids.page}/by-address`)).status === 404, words);

  await change(owner, "PUT", ids.page, { name: "setting-up" });
  const guesser = `192.0.2.${1 + Math.floor(Math.random() * 250)}`;
  const guesses = [];
  for (let i = 0; i < 60; i += 1) guesses.push((await visitAt(`${tag}/guess-${i}`, guesser)).status);
  const right = [(await visitAt(at, guesser)).status, (await visitAt(at)).status];
  check("whoever tries one name after another soon has to wait, also for one that's right, and nobody else does", guesses[0] === 404 && guesses.at(-1) === 429 && right.join() === "429,200", [guesses.join(), right]);
  await owner.api("DELETE", `/rooms/${other}`);
  check("a room's addresses go with it", (await db.select().from(pageAddresses).where(eq(pageAddresses.roomId, other))).length === 0);

  const many = [];
  for (let i = 0; i < 16; i += 1) many.push(...(await Promise.all(Array.from({ length: 20 }, () => visit(`${room}/${ids.page}/${"1".repeat(32)}`)))).map(({ status }) => status));
  check("someone trying links is told to wait", many.includes(429) && many.every((status) => status === 404 || status === 429), many.slice(-5));

  // An API of its own, to read its log.
  const file = join(tmpdir(), `${tag}.log`);
  const log = openSync(file, "w");
  const child = spawn(process.execPath, ["--env-file-if-exists=../../.env", "dist/main.js"], { env: { ...process.env, API_PORT: "4043", LOG_LEVEL: "info", APP_URL: ORIGIN }, stdio: ["ignore", log, log] });
  try {
    let opened;
    for (let i = 0; i < 60 && !opened?.ok && child.exitCode === null; i += 1) {
      await sleep(500);
      opened = await fetch(`http://127.0.0.1:4043/api/published/${room}/${ids.page}/${latest}`, { headers: { referer: `${ORIGIN}/p/${room}/${ids.page}/${latest}` } }).catch(() => null);
    }
    await sleep(1_000);
    const written = readFileSync(file, "utf8");
    check("the API's log says a page was read, not the link that opens it", opened?.ok && written.includes("/api/published/") && !written.includes(latest), written.split("\n").filter((line) => line.includes(latest) || line.includes("rror")).slice(0, 2).join("\n") || written.slice(-600));
  } finally {
    child.kill();
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), sleep(3_000)]);
    closeSync(log);
    rmSync(file, { force: true });
  }
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  for (const id of made) await owner.api("DELETE", `/rooms/${id}`).catch(() => {});
  if (made.length > 0) await db.delete(rooms).where(inArray(rooms.id, made));
  if (orgId) {
    await db.delete(orgPolicies).where(eq(orgPolicies.orgId, orgId));
    await db.delete(organization).where(inArray(organization.id, [orgId, ...made2]));
  }
  await db.delete(user).where(eq(user.id, tag));
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
