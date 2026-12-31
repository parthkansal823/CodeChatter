import { describe, expect, it } from "vitest";

import { TypedInput } from "./typed-input.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("what someone types into a program", () => {
  it("arrives in order, however long each part takes, and a part that fails doesn't stop the rest", async () => {
    const typed = new TypedInput();
    let got = "";
    for (const [i, part] of [..."Ananya"].entries())
      typed.add("ana", 1, async () => {
        await sleep(i % 2 ? 0 : 5);
        if (i === 2) throw new Error("the runner is away");
        got += part;
      });
    await sleep(80);
    expect(got).toBe("Annya");
  });

  it("stops being kept when nothing takes it, for that person only", async () => {
    const typed = new TypedInput();
    let free = () => {};
    const stuck = new Promise<void>((resolve) => (free = resolve));
    let taken = 0;
    for (let i = 0; i < 5000; i += 1) if (typed.add("ana", 4000, () => stuck)) taken += 1;
    expect(taken * 4000).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(typed.add("ben", 4000, () => stuck)).toBe(true);
    // Read at last: there's room again.
    free();
    await sleep(20);
    expect(typed.add("ana", 4000, () => stuck)).toBe(true);
  });
});
