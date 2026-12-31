/**
 * What a room holds besides its files and its chat, as files that open anywhere: pages as Markdown, drawings as SVG, the board as a spreadsheet, and the rest as
 * JSON. For an organisation's export (collab reads the documents: extensions/take-out.ts). Private notes stay their owner's, and nothing comes from a bin.
 */
import * as Y from "yjs";

import { stillSvg } from "./canvas/still.js";
import { allCommentThreads, placeOfThread } from "./comments.js";
import { docNodes } from "./docs/fragment.js";
import { linkPath } from "./docs/images.js";
import { toMarkdown, type Resolve } from "./docs/markdown.js";
import { allPages, buildTree, titleOf, type PageNode } from "./docs/pages-model.js";
import { flatten, listTree, textOf } from "./model.js";
import { postmanCollection, postmanEnvironment } from "./postman.js";
import { CodeTaskIndex, type CodeTaskScanResult } from "./task-scan.js";
import { readTasks, TASK_COLUMNS, type BoardTask } from "./tasks.js";
import { listTours, resolveTourStop } from "./tours.js";

/** A file to write, or what couldn't be read. */
export type TakenOut = { path: string; text: string } | { problem: string };

export type RoomDocs = {
  /** The room's name, which its Postman collection has too. */
  name?: string;
  /** A document as it's saved. Null if nothing was ever written in it. */
  open: (kind: "files" | "pages" | "page" | "notes" | "boards" | "board" | "designs" | "design" | "diagrams" | "diagram" | "tasks" | "comments" | "tours" | "api" | "prompts", id?: string) => Promise<Y.Doc | null>;
  /** People's names, by id. Those who are gone aren't in it. */
  names: (ids: string[]) => Promise<ReadonlyMap<string, string>>;
};

/** TODO comments aren't looked for in files longer than this, as on the board. */
const LONGEST_SCANNED = 1_000_000;
const SCAN_TURN_MS = 5;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const at = (ms: number | null | undefined) => (ms && Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null);

/** A cell that a spreadsheet would run as a formula starts with a '. */
function cell(value: string): string {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
// The mark at the start helps Excel see that it's UTF-8.
const csv = (rows: string[][]) => `\uFEFF${rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("")}`;

/** Names in one folder: a title may have a slash in it, and two may be the same. */
function naming() {
  const taken = new Set<string>();
  return (title: string) => {
    const base = title.replaceAll("/", "-").trim() || "Untitled";
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? base : `${base} (${n})`;
      if (taken.has(name.toLowerCase())) continue;
      taken.add(name.toLowerCase());
      return name;
    }
  };
}

/** The room's list of whiteboards, designs or diagrams, without those in the bin. */
function itemsOf(list: Y.Doc): Array<{ id: string; name: string }> {
  return [...list.getMap<unknown>("items")]
    .flatMap(([id, item]) => (item instanceof Y.Map && typeof item.get("trashedAt") !== "number" ? [{ id, name: String(item.get("name") ?? "Untitled"), made: Number(item.get("createdAt")) || 0 }] : []))
    .sort((a, b) => a.made - b.made || (a.id < b.id ? -1 : 1));
}

type Message = { by?: { name?: unknown }; at?: unknown; text?: unknown };

/** The conversations beside a page, under its text. */
function pageComments(page: Y.Doc): string {
  const threads = [...page.getMap<unknown>("comments").values()].flatMap((thread) => {
    const messages = thread instanceof Y.Map ? thread.get("messages") : null;
    if (!(thread instanceof Y.Map) || !(messages instanceof Y.Array) || messages.length === 0) return [];
    return [{ quote: String(thread.get("quote") ?? ""), at: Number(thread.get("at")) || 0, resolved: thread.get("resolved") === true, messages: messages.toArray() as Message[] }];
  });
  if (threads.length === 0) return "";
  const lines = threads
    .sort((a, b) => a.at - b.at)
    .map(({ quote, resolved, messages }) =>
      [
        `${quote.split("\n").map((line) => `> ${line}`).join("\n")}${resolved ? "\n>\n> (resolved)" : ""}`,
        ...messages.map(({ by, at: when, text }) => `- **${String(by?.name ?? "Someone")}**${at(Number(when)) ? `, ${at(Number(when))}` : ""}: ${String(text ?? "").replace(/\n/g, "\n  ")}`),
      ].join("\n\n"),
    );
  return `\n---\n\n## Comments\n\n${lines.join("\n\n")}\n`;
}

/** Those the board shows, with the ones it finds in the code's own comments. Found a little at a time: other people's edits come first. */
async function boardOf(tasks: Y.Doc, files: Y.Doc): Promise<BoardTask[]> {
  const index = new CodeTaskIndex(files, LONGEST_SCANNED);
  index.setFiles(flatten(listTree(files)).flatMap((node) => (node.kind === "file" ? [{ id: node.id, path: node.path }] : [])));
  const scan = index.scan(readTasks(tasks).filter((card) => card.source));
  let found: CodeTaskScanResult | null = null;
  while (!found) {
    for (const until = Date.now() + SCAN_TURN_MS; !found && Date.now() < until; ) {
      const next = scan.next();
      if (next.done) found = next.value;
    }
    if (!found) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return readTasks(tasks, found.cards);
}

type Node = Record<string, unknown> & { parentId?: unknown; order?: unknown };
type Environment = { name?: string; order?: number; variables?: Array<{ key?: string; value?: string; secret?: boolean; enabled?: boolean }> };

/** Requests in their folders. */
function requests(nodes: Record<string, Node>): unknown[] {
  const under = (parent: string | null, depth: number): unknown[] =>
    depth > 32
      ? []
      : Object.entries(nodes)
          .filter(([, node]) => (typeof node.parentId === "string" && nodes[node.parentId] ? node.parentId : null) === parent)
          .sort(([, a], [, b]) => Number(a.order ?? 0) - Number(b.order ?? 0))
          .map(([id, { id: _, parentId: __, order: ___, ...node }]) => ({ ...node, ...(node.kind === "folder" && { items: under(id, depth + 1) }) }));
  return under(null, 0);
}

export async function* takeOut({ name: roomName = "Saved requests", open, names }: RoomDocs): AsyncGenerator<TakenOut> {
  /** Reads one document and lets go of it. A document that can't be read is said, and doesn't stop the others. */
  async function read<T>(what: string, load: () => Promise<Y.Doc | null>, use: (doc: Y.Doc) => T | Promise<T>): Promise<{ value: T | null; problem: string | null }> {
    let doc: Y.Doc | null = null;
    try {
      doc = await load();
      return { value: doc && (await use(doc)), problem: null };
    } catch {
      return { value: null, problem: `${what} couldn't be read.` };
    } finally {
      doc?.destroy();
    }
  }

  // The files say what a comment, a tour's stop or a [[link]] is about.
  let files: Y.Doc;
  try {
    files = (await open("files")) ?? new Y.Doc();
  } catch {
    files = new Y.Doc();
    yield { problem: "Its files' names couldn't be read, so its comments, tours and tasks don't say which file they're about." };
  }
  // Looked up once: a room can have thousands of files, and as many comments and tasks that name one.
  const paths = new Map(flatten(listTree(files)).map((node) => [node.id, node.path]));
  // Pictures are binary files, which have no text.
  const fileOf = (id: string) => (textOf(files, id) ? (paths.get(id) ?? null) : null);

  try {
    const index = await read("Its pages", () => open("pages"), (doc) => allPages(doc));
    if (index.problem) yield { problem: index.problem };
    const pages = index.value ?? [];
    const byId = new Map(pages.map((page) => [page.id, page]));
    /** For a page that many folders down: the zip has the room's files in "files". */
    const resolveAt = (depth: number): Resolve => ({
      pageTitle: (id) => (byId.has(id) ? titleOf(byId.get(id)!) : null),
      filePath: fileOf,
      image: ({ fileId, path }) => {
        const file = (fileId && paths.get(fileId)) ?? path;
        return file ? `${"../".repeat(depth)}files/${linkPath(file)}` : null;
      },
    });
    const walk = async function* (siblings: PageNode[], folder: string): AsyncGenerator<TakenOut> {
      const nameFor = naming();
      const resolve = resolveAt(folder.split("/").length - 1);
      for (const page of siblings) {
        const name = nameFor(titleOf(page));
        const { value, problem } = await read(`The page “${titleOf(page)}”`, () => open("page", page.id), (doc) => toMarkdown(titleOf(page), { content: docNodes(doc.getXmlFragment("content")) }, resolve) + pageComments(doc));
        // A page nobody has written on yet still has its title.
        yield problem ? { problem } : { path: `${folder}${name}.md`, text: value ?? toMarkdown(titleOf(page), {}, resolve) };
        yield* walk(page.children, `${folder}${name}/`);
      }
    };
    yield* walk(buildTree(pages), "pages/");

    const notes = await read("Its shared notes", () => open("notes"), (doc) => toMarkdown("Notes", { content: docNodes(doc.getXmlFragment("content")) }, resolveAt(0)));
    if (notes.problem) yield { problem: notes.problem };
    else if (notes.value && notes.value.trim() !== "# Notes") yield { path: "notes.md", text: notes.value };

    const drawings = [
      { list: "boards", item: "board", folder: "whiteboards", one: "whiteboard", draw: (doc: Y.Doc) => stillSvg(doc, "board"), extension: "svg" },
      { list: "designs", item: "design", folder: "designs", one: "design", draw: (doc: Y.Doc) => stillSvg(doc, "design"), extension: "svg" },
      { list: "diagrams", item: "diagram", folder: "diagrams", one: "diagram", draw: (doc: Y.Doc) => doc.getMap<string>("diagram").get("xml") || null, extension: "drawio" },
    ] as const;
    for (const { list, item, folder, one, draw, extension } of drawings) {
      const items = await read(`Its ${one}s`, () => open(list), itemsOf);
      if (items.problem) yield { problem: items.problem };
      const nameFor = naming();
      for (const { id, name } of items.value ?? []) {
        const { value, problem } = await read(`The ${one} “${name}”`, () => open(item, id), draw);
        if (problem) yield { problem };
        else if (value) yield { path: `${folder}/${nameFor(name)}.${extension}`, text: value };
      }
    }

    const board = await read("Its tasks", async () => (await open("tasks")) ?? new Y.Doc(), async (doc) => {
      const tasks = await boardOf(doc, files);
      const people = await names([...new Set(tasks.flatMap((task) => [task.assigneeId ?? "", task.createdBy]).filter(Boolean))]);
      const nameOf = (id: string | null) => (id ? (people.get(id) ?? "Someone who has left") : "");
      const column = new Map<string, string>(TASK_COLUMNS.map(({ id, label }) => [id, label]));
      return tasks.map((task) => {
        const path = task.source && fileOf(task.source.fileId);
        // One found in a comment was made by whoever wrote the comment, which it doesn't say.
        return [column.get(task.column) ?? task.column, task.title, task.description, nameOf(task.assigneeId), task.source ? "" : nameOf(task.createdBy), task.source ? "" : (at(task.createdAt) ?? ""), task.source ? `${path ?? "a file that's gone"}:${task.source.line}` : ""];
      });
    });
    if (board.problem) yield { problem: board.problem };
    else if (board.value?.length) yield { path: "tasks.csv", text: csv([["Column", "Title", "Description", "Assigned to", "Made by", "Made at", "From a comment in"], ...board.value]) };

    const comments = await read("Its comments on code", () => open("comments"), (doc) =>
      allCommentThreads(doc).map((thread) => {
        const place = placeOfThread(files, thread);
        return {
          file: fileOf(thread.fileId),
          line: place?.startLine ?? thread.line,
          ...(place && place.endLine > place.startLine && { toLine: place.endLine }),
          code: thread.quote,
          resolved: thread.resolved,
          ...(thread.resolvedBy && { resolvedBy: thread.resolvedBy.name }),
          messages: thread.messages.map((message) => ({ from: message.by.name, at: at(message.at), text: message.text })),
        };
      }),
    );
    if (comments.problem) yield { problem: comments.problem };
    else if (comments.value?.length) yield { path: "comments.json", text: json(comments.value) };

    const tours = await read("Its code tours", () => open("tours"), (doc) =>
      listTours(doc).map(({ title, description, createdAt, stops }) => ({
        title,
        description,
        madeAt: at(createdAt),
        stops: stops.map((stop) => {
          const place = resolveTourStop(files, stop);
          return { title: stop.title, note: stop.note, file: fileOf(stop.fileId), ...(place && { fromLine: place.startLine, toLine: place.endLine }) };
        }),
      })),
    );
    if (tours.problem) yield { problem: tours.problem };
    else if (tours.value?.length) yield { path: "tours.json", text: json(tours.value) };

    const api = await read("Its saved API requests", () => open("api"), (doc) => {
      const nodes = doc.getMap("nodes").toJSON() as Record<string, Node>;
      const environments = Object.values(doc.getMap("environments").toJSON() as Record<string, Environment>).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
      return {
        requests: requests(nodes),
        // A secret's value is only on the device of whoever typed it. This makes sure.
        environments: environments.map(({ name, variables = [] }) => ({ name, variables: variables.map(({ key, value, secret, enabled }) => (secret ? { key, secret, enabled } : { key, value, enabled })) })),
        postman: { ...postmanCollection(nodes, { name: roomName }), environments: environments.map(({ name = "Environment", variables = [] }) => postmanEnvironment({ name, variables })) },
      };
    });
    if (api.problem) yield { problem: api.problem };
    else if (api.value && (api.value.requests.length > 0 || api.value.environments.length > 0)) {
      const { postman, ...own } = api.value;
      yield { path: "api-requests.json", text: json(own) };
      if (postman.requests > 0) yield { path: "postman/requests.postman_collection.json", text: json(postman.collection) };
      const nameFor = naming();
      for (const environment of postman.environments) yield { path: `postman/${nameFor(String(environment.name))}.postman_environment.json`, text: json(environment) };
    }

    const prompts = await read("Its prompts", () => open("prompts"), (doc) => Object.values(doc.getMap("prompts").toJSON() as Record<string, { createdAt?: number }>).sort((a, b) => Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0)));
    if (prompts.problem) yield { problem: prompts.problem };
    else if (prompts.value?.length) yield { path: "prompts.json", text: json(prompts.value) };
  } finally {
    files.destroy();
  }
}
