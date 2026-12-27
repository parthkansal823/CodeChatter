import { describe, expect, it } from "vitest";

import { EVENT_MAX_CHARS, EventStreamParser, type ServerEvent } from "./event-stream.js";

const read = (...pieces: string[]): ServerEvent[] => {
  const parser = new EventStreamParser();
  return pieces.flatMap((piece) => parser.push(piece));
};

describe("server-sent events", () => {
  it("reads data over several lines, names, ids that stay, comments and unknown fields", () => {
    expect(read(": hi\n\nevent: add\nid: 7\ndata: one\ndata:two\ndata\n\n", "data: next\nfoo: bar\n\n", "id\ndata: x\n\n")).toEqual([
      { event: "add", data: "one\ntwo\n", id: "7" },
      { event: "message", data: "next", id: "7" },
      { event: "message", data: "x", id: "" },
    ]);
  });

  it("doesn't mind where the pieces are cut, or how lines end", () => {
    const text = "\uFEFFevent: a\r\ndata: é1\r\n\r\ndata: 2\r\rdata: 3\n\n";
    const whole = read(text);
    expect(whole).toEqual([{ event: "a", data: "é1", id: "" }, { event: "message", data: "2", id: "" }, { event: "message", data: "3", id: "" }]);
    expect(read(...text)).toEqual(whole);
  });

  it("gives nothing for an event with no data, or one that isn't finished", () => {
    expect(read("event: ping\n\n", "data: half\n")).toEqual([]);
  });

  it("takes a wait only when it's a number", () => {
    const parser = new EventStreamParser();
    parser.push("retry: soon\n");
    expect(parser.retry).toBeNull();
    parser.push("retry: 1500\n");
    expect(parser.retry).toBe(1500);
  });

  it("lets go of a line that never ends, and reads on after it", () => {
    const parser = new EventStreamParser();
    expect(parser.push(`data: ${"x".repeat(EVENT_MAX_CHARS)}`)).toEqual([]);
    for (let i = 0; i < 3; i++) expect(parser.push("x".repeat(EVENT_MAX_CHARS))).toEqual([]);
    expect(parser.push("tail\n\ndata: ok\n\n")).toEqual([{ event: "message", data: "ok", id: "" }]);
    expect(parser.tooLong).toBeGreaterThan(0);
  });

  it("cuts an event of endless lines", () => {
    const parser = new EventStreamParser();
    const line = `data: ${"y".repeat(100_000)}\n`;
    for (let i = 0; i < 50; i++) parser.push(line);
    const [event] = parser.push("\n");
    expect(event!.data.length).toBeLessThanOrEqual(EVENT_MAX_CHARS + 1);
    expect(parser.tooLong).toBe(1);
  });
});
