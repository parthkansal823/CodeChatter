import { createFileAtPath, findByPath, initDoc, setFileText } from "@codechatter/workspace-model";
import { afterEach, describe, expect, it, vi } from "vitest";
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
