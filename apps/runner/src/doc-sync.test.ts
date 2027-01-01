import type { AgentEvent } from "@codechatter/contracts";
import { createFileAtPath, findByPath, flatten, initDoc, listTree, setFileText, textOf } from "@codechatter/workspace-model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Y from "yjs";

import type { AgentChannel, AgentRequest } from "./agent-channel.js";
import { DocSync } from "./doc-sync.js";
import type { StoredFiles } from "./stored-files.js";

vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProviderWebsocket: class {
    destroy() {}
  },
  HocuspocusProvider: class {
    constructor(options: { document: Y.Doc }) {
      initDoc(options.document, "blank", [{ path: "main.py", content: "print('old')\n" }]);
    }
    attach() {}
    destroy() {}
    on(event: string, listener: () => void) {
      if (event === "synced") listener();
    }
  },
}));

/** An agent that keeps what it's told to write, and answers `during` its first request only once that's done. */
function agent(during: () => Promise<void> = async () => {}, fails = false) {
  const files = new Map<string, string>();
  let first = true;
  const channel = {
    alive: true,
    async request(op: AgentRequest) {
      if (first) {
        first = false;
        await during();
        if (fails) throw new Error("no room left");
      }
      if (op.op === "write") files.set(op.path, op.content);
      else if (op.op === "delete") files.delete(op.path);
    },
  };
  return { files, channel: channel as unknown as AgentChannel };
}

describe("a sandbox getting the room's files", () => {
  let sync: DocSync;
  const make = () => (sync = new DocSync("ABCDEF", { collabUrl: "ws://127.0.0.1:1", secret: "x".repeat(32), files: {} as StoredFiles }));
  const edit = (path: string, text: string) => setFileText(sync.doc, findByPath(sync.doc, path)!.id, text);
  afterEach(() => sync.destroy());

  it("has the edits made while they were on their way", async () => {
    make();
    const { files, channel } = agent(async () => {
      edit("main.py", "print('new')\n");
      createFileAtPath(sync.doc, "more.py", "x = 1\n", null);
      // Long enough for the push an edit asks for to have come and gone.
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    await sync.attach(channel);
    await sync.flush();
    expect(Object.fromEntries(files)).toEqual({ "main.py": "print('new')\n", "more.py": "x = 1\n" });
  });

  it("isn't the room's until it has them all", async () => {
    make();
    let during: boolean | null = null;
    const one = agent(async () => void (during = sync.isAttachedTo(one.channel)), true);
    await expect(sync.attach(one.channel)).rejects.toThrow("no room left");
    expect(during).toBe(false);
    expect(sync.isAttachedTo(one.channel)).toBe(false);
    // The next to ask fills it.
    await sync.attach(one.channel);
    expect(sync.isAttachedTo(one.channel)).toBe(true);
    expect(one.files.get("main.py")).toBe("print('old')\n");
  });
});

describe("files that programs make in the sandbox", () => {
  let sync: DocSync;
  const stored = { put: vi.fn(async () => true) };
  const say = (...events: AgentEvent[]) => events.forEach((event) => sync.applyFromSandbox(event));
  const file = (path: string, content: string): AgentEvent => ({ ev: "file", path, content });
  const shown = () => Object.fromEntries(flatten(listTree(sync.doc)).map((node) => [node.path, node.kind === "folder" ? "folder" : node.blob ? node.blob.size : textOf(sync.doc, node.id)?.toString()]));
  beforeEach(() => {
    sync = new DocSync("ABCDEF", { collabUrl: "ws://127.0.0.1:1", secret: "x".repeat(32), files: stored as unknown as StoredFiles });
  });
  afterEach(() => {
    sync.destroy();
    vi.clearAllMocks();
  });

  it("are the room's, in the order they came: text, bytes, changed and deleted", async () => {
    say(
      file("out/a.txt", "1"),
      { ev: "blob", path: "out/picture.png", b64: Buffer.from("png").toString("base64") },
      file("out/a.txt", "2"),
      file("out/gone.txt", "x"),
      { ev: "removed", path: "out/gone.txt" },
      file("main.py", "print('new')\n"),
      file("old/kept.txt", "kept"),
      { ev: "removed", path: "old" },
      file("empty/one.txt", "1"),
      { ev: "removed", path: "empty/one.txt" },
      { ev: "removed", path: "empty" },
      { ev: "removed", path: "never/there.txt" },
    );
    await sync.settled();
    expect(shown()).toEqual({ "main.py": "print('new')\n", out: "folder", "out/a.txt": "2", "out/picture.png": 3, old: "folder", "old/kept.txt": "kept" });
  });

  it("a folder a program removed isn't removed again from under what it makes there next", async () => {
    const asked: AgentRequest[] = [];
    await sync.attach({ alive: true, request: async (op: AgentRequest) => void asked.push(op) } as unknown as AgentChannel);
    say(file("android/app/src/Main.kt", "1"), file("android/build.gradle", "2"));
    await sync.settled();
    await sync.flush();
    asked.length = 0;
    // As the agent tells it: the files, then the folders, the outer ones first.
    say(...["android/app/src/Main.kt", "android/build.gradle", "android", "android/app", "android/app/src"].map((path): AgentEvent => ({ ev: "removed", path })));
    await sync.settled();
    await sync.flush();
    expect(shown()).toEqual({ "main.py": "print('old')\n" });
    expect(asked).toEqual([]);
  });

  it("one that can't be taken in doesn't cost the ones after it", async () => {
    stored.put.mockRejectedValueOnce(new Error("the store is away"));
    say({ ev: "blob", path: "a.png", b64: "AAAA" }, { ev: "file", path: null, content: "" } as unknown as AgentEvent, file("b.txt", "b"));
    await sync.settled();
    expect(shown()).toEqual({ "main.py": "print('old')\n", "b.txt": "b" });
  });

  it("don't keep every other room waiting, however many there are", async () => {
    // What a `git clone` reports, a few at a time.
    const many = 3000;
    let longest = 0;
    // The thread's own work, in milliseconds: by the clock, a busy computer would look like a slow program.
    const worked = () => process.threadCpuUsage().user / 1000;
    let last = worked();
    const others = setInterval(() => {
      longest = Math.max(longest, worked() - last);
      last = worked();
    }, 5);
    const from = worked();
    for (let i = 0; i < many; i += 100) {
      say(...Array.from({ length: 100 }, (_, n) => file(`src/part${(i + n) % 40}/deep/file${i + n}.ts`, "x")));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await sync.settled();
    clearInterval(others);
    expect(Object.keys(shown())).toHaveLength(many + 1 + 81);
    expect(worked() - from).toBeLessThan(6000);
    expect(longest).toBeLessThan(1000);
  }, 180_000);

  it("whose name the room shows differently aren't made again each time they're written", async () => {
    // The room has one of each name, whatever its case, so the second is shown with a number.
    say(file("log.txt", "1"), file("Log.txt", "1"));
    await sync.settled();
    for (const line of ["2", "3"]) {
      say(file("log.txt", "small " + line), file("Log.txt", line));
      await sync.settled();
    }
    // Made in the same moment, either can have the name.
    const { "main.py": _, ...logs } = shown();
    expect(Object.keys(logs)).toHaveLength(2);
    expect(Object.values(logs).sort()).toEqual(["3", "small 3"]);
  });
});
