/** A sandbox that ends under the program in it (gVisor, out of memory), with Docker stood in for. The real thing: test/runner.e2e.mjs on a Docker with gVisor. */
import type Docker from "dockerode";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import type { Env } from "./env.js";
import { OURS, Sandbox } from "./sandbox.js";

vi.mock("./log.js", () => ({ log: { info() {}, warn() {}, error() {} } }));

/** A sandbox that's up, whose programs exit with `code`. Docker says the container runs for `noticed` more looks at it, or for good. */
function up({ runtime = "runsc", code = 128, noticed = Infinity, answers = false }) {
  let looks = 0;
  const asked: { Cmd: string[]; Env?: string[] }[] = [];
  const container = {
    inspect: async () => ({ State: { Running: ++looks <= noticed, OOMKilled: true } }),
    exec: async (options: { Cmd: string[]; Env?: string[] }) => (asked.push(options), {
      start: async () => {
        if (options.Cmd[0] === "cat" && !answers) throw new Error("OCI runtime exec failed: executing processes for container");
        const stream = new PassThrough();
        stream.end("0.00 0.00 0.00 1/5 72\n");
        return stream;
      },
      inspect: async () => ({ Running: false, ExitCode: code }),
    }),
  };
  const docker = { modem: { demuxStream: (from: PassThrough, to: PassThrough) => from.pipe(to) } };
  const sandbox = new Sandbox(docker as unknown as Docker, "ABC123", { SANDBOX_NAMESPACE: "unit", SANDBOX_RUNTIME: runtime } as Env);
  const agent = { alive: true, close: vi.fn() };
  Object.assign(sandbox, { container, agent });
  return { sandbox, agent, asked, looks: () => looks };
}

describe("a program in a sandbox", () => {
  it("is marked as started for the room, unless it's the room's own", async () => {
    const { sandbox, asked } = up({ answers: true, code: 0 });
    await sandbox.exec(["node", "debugger.mjs"], { tty: false, env: ["A=1"] });
    await sandbox.exec(["node", "app.js"], { tty: false, env: ["A=1"], program: true });
    expect(asked.map(({ Env }) => Env!.includes(OURS))).toEqual([true, false]);
    expect(asked.every(({ Env }) => Env!.includes("A=1"))).toBe(true);
  });
});

describe("a sandbox that ends under a program", () => {
  it("is let go of once Docker has noticed, so that the next use starts it again", async () => {
    const { sandbox, agent, looks } = up({ noticed: 3 });
    const handle = await sandbox.exec(["python3", "hog.py"], { tty: true });
    expect(await handle.exitCode()).toBe(128);
    expect(handle.outOfMemory?.()).toBe(true);
    expect(looks()).toBe(4);
    expect(agent.close).toHaveBeenCalledOnce();
    expect(sandbox.agent).toBeNull();
  });

  it("stays when a program in it only gave the same exit code, as git does", async () => {
    const { sandbox, agent, looks } = up({ answers: true });
    const handle = await sandbox.exec(["git", "status"], { tty: false });
    expect(await handle.exitCode()).toBe(128);
    expect(handle.outOfMemory?.()).toBe(false);
    expect(looks()).toBe(0);
    expect(sandbox.agent).toBe(agent);
  });

  it("isn't looked for on Docker's own runtime, or with another exit code", async () => {
    for (const how of [{ runtime: "" }, { code: 137 }]) {
      const { sandbox, agent, looks } = up({ noticed: 0, ...how });
      await (await sandbox.exec(["python3", "hog.py"], { tty: true })).exitCode();
      expect(looks()).toBe(0);
      expect(sandbox.agent).toBe(agent);
    }
  });
});
