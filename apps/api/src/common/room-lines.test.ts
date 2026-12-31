import { describe, expect, it } from "vitest";

import { RoomLines } from "./room-lines.js";

const soon = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("work for many rooms", () => {
  it("one that never answers holds up only itself", async () => {
    const lines = new RoomLines(5);
    const done: string[] = [];
    void lines.run("STUCK1", () => new Promise(() => {}));
    void lines.run("STUCK1", async () => void done.push("STUCK1"));
    await lines.run("OTHER1", async () => void done.push("OTHER1"));
    expect(done).toEqual(["OTHER1"]);
    expect([lines.waiting("STUCK1"), lines.waiting("OTHER1")]).toEqual([2, 0]);
    expect(await lines.each([{ id: "STUCK1" }, { id: "OTHER1" }], async () => 1)).toBe(1);
  });

  it("goes in order within a room, however long each takes", async () => {
    const lines = new RoomLines(5);
    const done: number[] = [];
    await Promise.all([20, 1, 10].map((ms, at) => lines.run("ROOM01", () => new Promise<void>((resolve) => setTimeout(() => (done.push(at), resolve()), ms)))));
    expect(done).toEqual([0, 1, 2]);
  });

  it("does so many at once and no more, taking turns between rooms", async () => {
    const lines = new RoomLines(2);
    let [now, most] = [0, 0];
    const order: string[] = [];
    const work = (name: string) => async () => {
      most = Math.max(most, ++now);
      order.push(name);
      await soon();
      now -= 1;
    };
    await Promise.all(["A1", "A2", "A3", "B1", "C1"].map((name) => lines.run(name[0]!, work(name))));
    expect(most).toBe(2);
    expect(order.indexOf("C1")).toBeLessThan(order.indexOf("A3"));
  });

  it("carries on after one fails, and whoever asked for it hears", async () => {
    const lines = new RoomLines(1);
    const failed = lines.run("ROOM01", async () => { throw new Error("The sandbox stopped."); });
    const next = lines.run("ROOM01", async () => "fine");
    await expect(failed).rejects.toThrow("The sandbox stopped.");
    expect(await next).toBe("fine");
    await soon();
    expect(lines.waiting("ROOM01")).toBe(0);
  });
});
