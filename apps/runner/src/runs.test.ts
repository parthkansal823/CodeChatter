import type { RunnerEvent } from "@codechatter/contracts";
import { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { RunManager } from "./runs.js";
import type { ExecOptions, RoomSandbox } from "./sandbox.js";

/** A sandbox whose programs run until they're told to stop with Ctrl-C (the first `deaf` of them never listen). */
function sandbox(deaf = 0) {
  const running = new Set<Duplex>();
  let started = 0;
  const exec = async (_command: string[], options: ExecOptions) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (!options.tty) return { stream: new Duplex({ read() {}, write: (_chunk, _encoding, done) => done() }) };
    const listens = ++started > deaf;
    const stream: Duplex = new Duplex({
      read() {},
      write(chunk: Buffer, _encoding, done) {
        if (listens && chunk.toString() === "\x03") stream.push(null);
        done();
      },
    });
    running.add(stream);
    stream.on("close", () => running.delete(stream));
    stream.on("end", () => running.delete(stream));
    return { stream, exitCode: async () => 0 };
  };
  return { running, box: { exec } as unknown as RoomSandbox };
}
const user = { id: "u1", name: "One" };
const ready = async () => ({ fileExists: true });

describe("runs", () => {
  it("leaves one running when two people press Run at the same moment", async () => {
    const { running, box } = sandbox();
    const runs = new RunManager(box, 60_000);
    const events: RunnerEvent[] = [];
    const first = runs.start({ roomId: "ABCDEF", path: "a.py", user }, ready, (event) => events.push(event));
    const second = runs.start({ roomId: "ABCDEF", path: "b.py", user }, ready, (event) => events.push(event));
    expect((await first).reason).toBe("stopped");
    await vi.waitFor(() => expect(events.filter((event) => event.type === "started")).toHaveLength(2));
    expect(running.size).toBe(1);
    expect(runs.snapshot().run?.path).toBe("b.py");
    await runs.stop();
    expect((await second).reason).toBe("stopped");
    expect(running.size).toBe(0);
  });

  it("starts the next one after a start that failed", async () => {
    const { box } = sandbox();
    const runs = new RunManager(box, 60_000);
    await expect(runs.start({ roomId: "ABCDEF", path: "gone.py", user }, async () => ({ fileExists: false }), () => {})).rejects.toThrow(/doesn't exist/);
    const next = runs.start({ roomId: "ABCDEF", path: "a.py", user }, ready, () => {});
    await vi.waitFor(() => expect(runs.running).toBe(true));
    await runs.stop();
    expect((await next).reason).toBe("stopped");
  });

  it("ends for its time the run that took too long", async () => {
    const { box } = sandbox();
    const runs = new RunManager(box, 40);
    expect((await runs.start({ roomId: "ABCDEF", path: "a.py", user }, ready, () => {})).reason).toBe("timeout");
  });
});
