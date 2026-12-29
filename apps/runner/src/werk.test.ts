import { describe, expect, it } from "vitest";

import { Lines } from "./lines.js";

const collect = () => {
  const lines: string[] = [];
  return { lines, stream: new Lines((line) => lines.push(line)) };
};

describe("Lines", () => {
  it("puts lines back together however they were cut, mid-character too", () => {
    const { lines, stream } = collect();
    const bytes = Buffer.from('{"a":"नमस्ते"}\n\n{"b":2}\n{"half":', "utf8");
    for (const byte of bytes) stream.write(Buffer.from([byte]));
    expect(lines).toEqual(['{"a":"नमस्ते"}', '{"b":2}']);
  });

  it("drops a line that never seems to end, and carries on after it", () => {
    const { lines, stream } = collect();
    for (let i = 0; i < 5; i++) stream.write(Buffer.alloc(1024 * 1024, "x"));
    stream.write(Buffer.from("tail\nnext\n"));
    expect(lines).toEqual(["next"]);
  });
});
