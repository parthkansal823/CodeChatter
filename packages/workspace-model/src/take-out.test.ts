import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { createCommentThread } from "./comments.js";
import { createPage, trashPage } from "./docs/pages-model.js";
import { createBinaryFileAtPath, createFileAtPath } from "./model.js";
import { takeOut, type RoomDocs } from "./take-out.js";
import { addTask, assignTask, readTasks } from "./tasks.js";
import { addTour, addTourStop } from "./tours.js";

const ada = { id: "u-ada", name: "Ada" };

/** A room's documents by name, "page:ID" for one of several. A name in `broken` can't be read. */
async function takenFrom(docs: Record<string, Y.Doc>, broken: string[] = []) {
  const source: RoomDocs = {
    name: "Mine",
    open: async (kind, id) => {
      const name = id ? `${kind}:${id}` : kind;
      if (broken.includes(name)) throw new Error("can't be opened");
      if (!docs[name]) return null;
      // Read from what's saved, as collab does.
      const copy = new Y.Doc();
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(docs[name]));
      return copy;
    },
    names: async (ids) => new Map(ids.filter((id) => id === ada.id).map((id) => [id, ada.name])),
  };
  const files: Record<string, string> = {};
  const problems: string[] = [];
  for await (const piece of takeOut(source)) {
    if ("problem" in piece) problems.push(piece.problem);
    else {
      expect(files[piece.path], piece.path).toBeUndefined();
      files[piece.path] = piece.text;
    }
  }
  return { files, problems };
}

function paragraph(doc: Y.Doc, ...parts: Array<string | [string, Record<string, unknown>]>) {
  const block = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  block.insert(0, [text]);
  doc.getXmlFragment("content").push([block]);
  let end = 0;
  for (const part of parts) {
    const [words, marks] = typeof part === "string" ? [part, {}] : part;
    text.insert(end, words, marks);
    end += words.length;
  }
}

function listOf(...items: Array<{ id: string; name: string; trashedAt?: number }>) {
  const doc = new Y.Doc();
  items.forEach(({ id, name, trashedAt }, order) => {
    const item = new Y.Map<unknown>();
    doc.getMap("items").set(id, item);
    for (const [key, value] of Object.entries({ name, createdAt: order + 1, trashedAt: trashedAt ?? null })) item.set(key, value);
  });
  return doc;
}

function canvasOf(...shapes: Array<Record<string, unknown>>) {
  const doc = new Y.Doc();
  shapes.forEach((shape, z) => {
    const entry = new Y.Map<unknown>();
    doc.getMap("shapes").set(`s${z}`, entry);
    for (const [key, value] of Object.entries({ z: `a${z}`, ...shape })) entry.set(key, value);
  });
  return doc;
}

describe("what a room holds, taken out", () => {
  it("is nothing for a room nobody has used", async () => {
    expect(await takenFrom({})).toEqual({ files: {}, problems: [] });
  });

  it("has its pages as Markdown, in folders as they're nested, without those in the bin", async () => {
    const files = new Y.Doc();
    const file = createFileAtPath(files, "src/app.ts", "x\n");
    const pages = new Y.Doc();
    const plan = createPage(pages, { title: "Plan: a/b", createdBy: null });
    const twin = createPage(pages, { title: "Plan: a/b", createdBy: null });
    const child = createPage(pages, { title: "Child", parentId: plan, createdBy: null });
    trashPage(pages, createPage(pages, { title: "Old", createdBy: null }));
    const content = new Y.Doc();
    paragraph(content, "Some ", ["bold", { bold: {} }], " and ", ["linked", { link: { href: "https://example.com" }, "comment--x1": { id: "t" } }], ".");
    const link = new Y.XmlElement("wikiLink");
    for (const [key, value] of Object.entries({ kind: "file", target: file, path: "old.ts", label: "old.ts" })) link.setAttribute(key, value);
    (content.getXmlFragment("content").get(0) as Y.XmlElement).push([link]);
    const thread = new Y.Map<unknown>();
    content.getMap("comments").set("t", thread);
    thread.set("quote", "linked");
    thread.set("at", 1000);
    thread.set("messages", Y.Array.from([{ id: "m", by: ada, at: 1000, text: "Is it?" }]));

    const { files: out, problems } = await takenFrom({ files, pages, [`page:${plan}`]: content });
    expect(problems).toEqual([]);
    expect(Object.keys(out)).toEqual(["pages/Plan: a-b.md", "pages/Plan: a-b/Child.md", "pages/Plan: a-b (2).md"]);
    expect(out["pages/Plan: a-b.md"]).toBe("# Plan: a/b\n\nSome **bold** and [linked](https://example.com).[[src/app.ts]]\n\n---\n\n## Comments\n\n> linked\n\n- **Ada**, 1970-01-01T00:00:01.000Z: Is it?\n");
    expect(out["pages/Plan: a-b/Child.md"]).toBe("# Child\n\n\n");
    expect([twin, child]).toHaveLength(2);
  });

  it("has its whiteboards and designs as SVG in the light theme's colours, and its diagrams as draw.io's files", async () => {
    const diagram = new Y.Doc();
    diagram.getMap("diagram").set("xml", "<mxfile/>");
    const { files, problems } = await takenFrom({
      boards: listOf({ id: "b1", name: "Ideas" }, { id: "b2", name: "Ideas" }, { id: "b3", name: "Gone", trashedAt: 5 }, { id: "b4", name: "Empty" }),
      "board:b1": canvasOf(
        { type: "sticky", x: -20, y: 10, w: 200, h: 200, fill: "var(--p-8-soft)", text: "Ship <it>\u001b & rest" },
        { type: "path", x: 300, y: 0, w: 10, h: 10, points: [0, 0, 0.5, 10, 10, 0.5], stroke: "var(--p-2)", strokeWidth: 3 },
      ),
      "board:b2": canvasOf({ type: "rect", x: 0, y: 0, w: 10, h: 10, fill: "#123456" }),
      "board:b3": canvasOf({ type: "rect", x: 0, y: 0, w: 10, h: 10 }),
      designs: listOf({ id: "d1", name: "Home" }),
      "design:d1": canvasOf({ type: "text", x: 0, y: 0, w: 100, h: 20, text: "Hello", fill: "var(--foreground)" }),
      diagrams: listOf({ id: "g1", name: "Flow" }),
      "diagram:g1": diagram,
    });
    expect(problems).toEqual([]);
    expect(Object.keys(files)).toEqual(["whiteboards/Ideas.svg", "whiteboards/Ideas (2).svg", "designs/Home.svg", "diagrams/Flow.drawio"]);
    const board = files["whiteboards/Ideas.svg"]!;
    expect(board).toMatch(/^<svg[^>]*><rect x="[-\d.]+" y="[-\d.]+" width="100%" height="100%" fill="#ffffff"\/>/);
    expect(board).toContain("Ship &lt;it&gt; &amp;");
    expect(board).toContain('fill="#fadb90"');
    expect(board).toContain('d="M 0 0 L 10 10" fill="none" stroke="#5862e1"');
    expect(board).not.toContain("var(");
    expect(files["whiteboards/Ideas (2).svg"]).toContain('fill="#123456"');
    expect(files["designs/Home.svg"]).toContain(">Hello</tspan>");
    expect(files["diagrams/Flow.drawio"]).toBe("<mxfile/>");
  });

  it("has the board as a spreadsheet, with the TODO comments it shows, and no cell that runs", async () => {
    const files = new Y.Doc();
    createFileAtPath(files, "src/app.ts", "let a;\n// TODO: tidy this up\n");
    const tasks = new Y.Doc();
    addTask(tasks, { title: '=1+1, "quoted"', description: "Two\nlines", createdBy: ada.id });
    addTask(tasks, { title: "Theirs", createdBy: "u-gone" });
    assignTask(tasks, readTasks(tasks).find((task) => task.title === "Theirs")!, ada.id);
    const { files: out } = await takenFrom({ files, tasks });
    const [head, ...rows] = out["tasks.csv"]!.replace("\uFEFF", "").split("\r\n");
    expect(head).toBe("Column,Title,Description,Assigned to,Made by,Made at,From a comment in");
    expect(rows.join("|")).toMatch(/To do,"'=1\+1, ""quoted""","Two\nlines",,Ada,\d{4}-/);
    expect(rows.join("|")).toMatch(/To do,Theirs,,Ada,Someone who has left,/);
    expect(rows.join("|")).toContain("To do,tidy this up,,,,,src/app.ts:2");
  });

  it("has comments and tours with where they are now", async () => {
    const files = new Y.Doc();
    const file = createFileAtPath(files, "a.js", "one\ntwo\nthree\n");
    const comments = new Y.Doc();
    createCommentThread(comments, files, { fileId: file, from: 4, to: 7, by: ada, text: "Why two?" });
    const tours = new Y.Doc();
    addTourStop(tours, files, addTour(tours, { title: "Around", createdBy: ada.id })!, { fileId: file, startLine: 2, endLine: 3, title: "Here" });
    files.getMap<Y.Text>("contents").get(file)!.insert(0, "zero\n");
    const { files: out, problems } = await takenFrom({ files, comments, tours });
    expect(problems).toEqual([]);
    expect(JSON.parse(out["comments.json"]!)).toMatchObject([{ file: "a.js", line: 3, code: "two", resolved: false, messages: [{ from: "Ada", text: "Why two?" }] }]);
    expect(JSON.parse(out["tours.json"]!)).toMatchObject([{ title: "Around", stops: [{ title: "Here", file: "a.js", fromLine: 3, toLine: 4 }] }]);
  });

  it("has saved requests in their folders, and never a secret variable's value", async () => {
    const api = new Y.Doc();
    const put = (map: string, id: string, fields: Record<string, unknown>) => {
      const entry = new Y.Map<unknown>();
      api.getMap(map).set(id, entry);
      for (const [key, value] of Object.entries(fields)) entry.set(key, value);
    };
    put("nodes", "r", { id: "r", kind: "request", name: "List", parentId: "f", order: 1, method: "GET", url: new Y.Text("https://example.com") });
    put("nodes", "f", { id: "f", kind: "folder", name: "Pets", parentId: null, order: 1 });
    put("environments", "e", { id: "e", name: "Live", order: 1, variables: Y.Array.from([new Y.Map(Object.entries({ id: "1", key: "host", value: "example.com", secret: false, enabled: true })), new Y.Map(Object.entries({ id: "2", key: "token", value: "slipped-in", secret: true, enabled: true }))]) });
    api.getMap("settings").set("mockToken", "mock-secret");
    const { files } = await takenFrom({ api });
    const saved = files["api-requests.json"]!;
    expect(JSON.parse(saved).requests).toEqual([{ kind: "folder", name: "Pets", items: [{ kind: "request", name: "List", method: "GET", url: "https://example.com" }] }]);
    expect(saved).toContain("example.com");
    // The same for Postman: the collection, and a file for each environment.
    expect(JSON.parse(files["postman/requests.postman_collection.json"]!)).toMatchObject({ info: { name: "Mine" }, item: [{ name: "Pets", item: [{ name: "List", request: { method: "GET", url: { raw: "https://example.com" } } }] }] });
    expect(JSON.parse(files["postman/Live.postman_environment.json"]!).values).toEqual([{ key: "host", value: "example.com", type: "default", enabled: true }, { key: "token", value: "", type: "secret", enabled: true }]);
    expect(Object.keys(files).sort()).toEqual(["api-requests.json", "postman/Live.postman_environment.json", "postman/requests.postman_collection.json"]);
    expect(Object.values(files).join("\n")).not.toMatch(/slipped-in|mock-secret/);
  });

  it("goes through thousands of saved requests once", async () => {
    const api = new Y.Doc();
    api.transact(() => {
      for (let n = 0; n < 4000; n++) api.getMap("nodes").set(`n${n}`, new Y.Map(Object.entries({ kind: n < 2000 ? "folder" : "request", name: `${n}`, parentId: n < 2000 ? null : `n${n - 2000}`, order: n, method: "GET" })));
    });
    const started = process.threadCpuUsage().user;
    const { files } = await takenFrom({ api });
    const saved = JSON.parse(files["api-requests.json"]!).requests as Array<{ items: unknown[] }>;
    expect(saved).toHaveLength(2000);
    expect(saved.every(({ items }) => items.length === 1)).toBe(true);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(3000);
  });

  it("says what couldn't be read, and goes on", async () => {
    const pages = new Y.Doc();
    const page = createPage(pages, { title: "Torn", createdBy: null });
    createPage(pages, { title: "Fine", createdBy: null });
    const notes = new Y.Doc();
    paragraph(notes, "Kept");
    const { files, problems } = await takenFrom({ pages, notes, boards: listOf({ id: "b1", name: "B" }) }, [`page:${page}`, "board:b1", "prompts"]);
    expect(Object.keys(files)).toEqual(["pages/Fine.md", "notes.md"]);
    expect(files["notes.md"]).toBe("# Notes\n\nKept\n");
    expect(problems).toEqual(["The page “Torn” couldn't be read.", "The whiteboard “B” couldn't be read.", "Its prompts couldn't be read."]);
  });

  it("links a page's pictures to the room's files beside it, and writes its formulas", async () => {
    const [files, pages, parent, child] = [new Y.Doc(), new Y.Doc(), new Y.Doc(), new Y.Doc()];
    const blob = { sha256: "a".repeat(64), size: 3, type: "image/png" };
    const fileId = createBinaryFileAtPath(files, "docs/images/a cat.png", blob);
    const id = createPage(pages, { title: "Up", createdBy: ada.id });
    const below = createPage(pages, { title: "Down", parentId: id, createdBy: ada.id });
    for (const doc of [parent, child]) {
      const [picture, line, maths] = [new Y.XmlElement("roomImage"), new Y.XmlElement("paragraph"), new Y.XmlElement("inlineMath")];
      for (const [key, value] of Object.entries({ fileId, path: "old name.png", sha256: blob.sha256, alt: "A cat" })) picture.setAttribute(key, value);
      maths.setAttribute("tex", "a_1");
      line.insert(0, [maths]);
      doc.getXmlFragment("content").push([picture, line]);
    }
    const { files: out } = await takenFrom({ files, pages, [`page:${id}`]: parent, [`page:${below}`]: child });
    expect(out["pages/Up.md"]).toBe("# Up\n\n![A cat](../files/docs/images/a%20cat.png)\n\n$a_1$\n");
    expect(out["pages/Up/Down.md"]).toContain("![A cat](../../files/docs/images/a%20cat.png)");
  });
});
