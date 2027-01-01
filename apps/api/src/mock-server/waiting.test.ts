import { describe, expect, it } from "vitest";

import { WaitingAnswers } from "./waiting.js";

describe("answers that wait", () => {
  it("has room for so many of a room's, and the others still get theirs", () => {
    const waiting = new WaitingAnswers({ room: 2, all: 3, bytes: 1000 });
    const first = waiting.add("A", 1);
    expect(waiting.add("A", 1)).not.toBeNull();
    expect(waiting.add("A", 1)).toBeNull();
    expect(waiting.add("B", 1)).not.toBeNull();
    expect(waiting.add("C", 1)).toBeNull();
    first!();
    expect(waiting.add("C", 1)).not.toBeNull();
  });

  it("counts what they keep, and gives it back once", () => {
    const waiting = new WaitingAnswers({ room: 9, all: 9, bytes: 100 });
    const large = waiting.add("A", 90)!;
    expect(waiting.add("B", 11)).toBeNull();
    large();
    large();
    expect(waiting.add("B", 100)).not.toBeNull();
    expect(waiting.add("B", 1)).toBeNull();
  });
});
