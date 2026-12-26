import { describe, expect, it } from "vitest";

import { agentMay, CreateAgentToken, RoomFilesInput } from "./agent-access.js";

describe("what an agent may do", () => {
  it("includes what's below it, and nothing above", () => {
    expect([agentMay("read", "read"), agentMay("read", "edit"), agentMay("edit", "read"), agentMay("edit", "run"), agentMay("run", "edit")]).toEqual([true, false, true, false, true]);
  });

  it("only reads, for three months, unless it's told otherwise", () => {
    expect(CreateAgentToken.parse({ name: " Nod " })).toEqual({ name: "Nod", access: "read", rooms: null, days: 90 });
    for (const bad of [{ name: " " }, { name: "Nod\nAsha" }, { name: "Nod\u202e" }, { name: "Nod", access: "admin" }, { name: "Nod", days: 10_000 }, { name: "Nod", rooms: [] }, { name: "Nod", rooms: ["../etc"] }]) expect(CreateAgentToken.safeParse(bad).success).toBe(false);
  });
});

describe("paths", () => {
  const read = (path: string) => RoomFilesInput.safeParse({ op: "read", path });
  it("are the room's, however they're written", () => {
    expect(["src/a.ts", "./src/a.ts", "/src/a.ts", "src/a.ts/"].map((path) => read(path).data)).toEqual(Array(4).fill({ op: "read", path: "src/a.ts", line: 1, lines: 1000 }));
  });
  it("can't lead out of it", () => {
    for (const path of ["", "/", "..", "../secret", "a/../../b", "a//b", "a/./b", "a\\b", "a\u0000b"]) expect(read(path).success, path).toBe(false);
  });
});
