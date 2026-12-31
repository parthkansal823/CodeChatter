import type { PipelineStarts } from "@codechatter/contracts";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { PipelineStartsService } from "./pipeline-starts.service.js";

const OFF: PipelineStarts = { schedule: null, timezone: "UTC", commit: false, push: false, files: null, chat: null };
const PATH = "pipelines/check.yaml";
const me = { id: "u1", name: "Asha" };

/** The service on a room kept in memory; `start` is what the sandbox answers. */
function made(start: () => Promise<unknown> = async () => ({ id: "r", on: { ...OFF, commit: true } }), { kind = "team", allowed = true } = {}) {
  const settings: Record<string, Record<string, unknown>> = {};
  const claimed = new Set<string>();
  const hits = { count: 0 };
  const rooms = { require: vi.fn(async () => (allowed ? { room: { id: "ROOM22", orgId: "o1", kind, settings } } : Promise.reject(new ForbiddenException()))) };
  const repository = {
    withSetting: vi.fn(async (key: string) => (settings[key] ? [{ id: "ROOM22", kind, settings }] : [])),
    setSettingEntry: vi.fn(async (_room: string, key: string, path: string, value: unknown, { about }: { about?: string } = {}) => {
      if (about && !settings[about]?.[path]) return;
      settings[key] = { ...settings[key], [path]: value };
      if (value === null) delete settings[key][path];
    }),
    patchSettingEntry: vi.fn(async (_room: string, key: string, path: string, patch: object, still: Record<string, unknown> = {}) => {
      const stored = settings[key]?.[path] as Record<string, unknown> | undefined;
      if (!stored || Object.entries(still).some(([name, value]) => stored[name] !== value)) return false;
      settings[key]![path] = { ...stored, ...patch };
      return true;
    }),
  };
  const runner = { pipelines: vi.fn(start) };
  const notifications = { notify: vi.fn(async () => {}) };
  const redis = { set: vi.fn(async (key: string) => (claimed.has(key) ? null : (claimed.add(key), "OK"))) };
  const service = new PipelineStartsService(rooms as never, repository as never, runner as never, notifications as never, redis as never);
  // The limiter has tests of its own.
  (service as unknown as { limiter: { hit: () => Promise<{ allowed: boolean }> } }).limiter = { hit: async () => ({ allowed: ++hits.count <= 10 }) };
  const room = { id: "ROOM22", kind, settings };
  const commit = () => service.onEvent(room, { room: "ROOM22", event: "git.commit", at: 0, by: [], data: { branch: "main" } } as never, [me]);
  const ended = (more: object) => service.onEvent(room, { room: "ROOM22", event: "pipeline.finished", at: 0, by: [], data: { path: PATH, name: "Check", trigger: "commit", state: "failed", failed: true, message: "Test failed", ...more } } as never, []);
  return { service, settings, runner, notifications, commit, ended };
}
const on = (more: Partial<PipelineStarts>) => ({ enabled: true, path: PATH, on: { ...OFF, ...more } }) as const;

describe("turning a pipeline on", () => {
  it("keeps what its file said, and says when it runs next", async () => {
    const { service } = made();
    const { view } = await service.set("ROOM22", me, on({ schedule: "0 2 * * *" }));
    expect(view).toMatchObject({ path: PATH, enabled: true, by: "u1", problem: null });
    expect(new Date(view.nextRunAt!).getUTCHours()).toBe(2);
    expect(await service.list("ROOM22", "u1")).toHaveLength(1);
  });

  it("forgets it when it's turned off, and takes ten at most", async () => {
    const { service, settings } = made();
    for (let i = 0; i < 10; i++) await service.set("ROOM22", me, { ...on({ commit: true }), path: `pipelines/p${i}.yaml` });
    await expect(service.set("ROOM22", me, on({ commit: true }))).rejects.toThrow(ConflictException);
    await service.set("ROOM22", me, { enabled: false, path: "pipelines/p0.yaml" });
    expect(Object.keys(settings.pipelineStarts!)).toHaveLength(9);
    await service.set("ROOM22", me, on({ commit: true }));
    await expect(service.set("ROOM22", me, { enabled: false, path: "pipelines/p0.yaml" })).rejects.toThrow(ConflictException);
  });

  it("isn't for interviews, or for people who may not run the room's code", async () => {
    await expect(made(undefined, { kind: "interview" }).service.set("ROOM22", me, on({ commit: true }))).rejects.toThrow(ForbiddenException);
    await expect(made(undefined, { allowed: false }).service.list("ROOM22", "u2")).rejects.toThrow(ForbiddenException);
  });
});

describe("starting one", () => {
  it("runs each time on its schedule once, however often it looks", async () => {
    const { service, settings, runner } = made(async () => ({ id: "r", on: { ...OFF, schedule: "* * * * *" } }));
    await service.set("ROOM22", me, on({ schedule: "* * * * *" }));
    (settings.pipelineStarts![PATH] as { enabledAt: number }).enabledAt = Date.UTC(2026, 11, 27, 10, 0, 30);
    const at = (minute: number, second: number) => Date.UTC(2026, 11, 27, 10, minute, second);
    expect([await service.tick(at(0, 50)), await service.tick(at(1, 5)), await service.tick(at(1, 25)), await service.tick(at(2, 1))]).toEqual([0, 1, 0, 1]);
    expect(runner.pipelines.mock.calls.map((call) => (call as unknown[])[1])).toMatchObject([{ op: "start", trigger: "schedule", event: { scheduledAt: "2026-12-27T10:01:00.000Z" } }, { event: { scheduledAt: "2026-12-27T10:02:00.000Z" } }]);
  });

  it("starts for what it listens for, follows its file, and turns itself off when nothing's left to start it", async () => {
    let says: PipelineStarts | null = { ...OFF, commit: true, chat: "/check" };
    const { service, settings, runner, commit } = made(async () => ({ id: "r", on: says }));
    await service.set("ROOM22", me, on({ commit: true }));
    expect(await commit()).toBe(1);
    expect(runner.pipelines).toHaveBeenCalledWith("ROOM22", { op: "start", path: PATH, trigger: "commit", event: { branch: "main", by: [me] } }, me);
    expect(settings.pipelineStarts![PATH]).toMatchObject({ enabled: true, on: { chat: "/check" } });
    says = null;
    expect(await commit()).toBe(1);
    expect(settings.pipelineStarts![PATH]).toMatchObject({ enabled: false, problem: expect.stringContaining("doesn't say what starts it") });
    expect(await commit()).toBe(0);
  });

  it("is passed over when it's set off again and again", async () => {
    const { service, settings, commit } = made();
    await service.set("ROOM22", me, on({ commit: true }));
    for (let i = 0; i < 12; i++) await commit();
    expect(settings.pipelineStartRuns![PATH]).toMatchObject({ problem: expect.stringContaining("too often") });
  });
});

describe("one that fails", () => {
  it("tells whoever turned it on once, until it has worked again", async () => {
    const { service, notifications, ended } = made();
    await service.set("ROOM22", me, on({ commit: true }));
    await ended({});
    await ended({});
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ["u1"], type: "pipeline.failed", payload: { pipeline: "Check", excerpt: "Test failed" } }));
    // Stopped by someone says nothing about whether it works.
    await ended({ state: "stopped", failed: false });
    await ended({});
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    await ended({ state: "succeeded", failed: false });
    await ended({});
    expect(notifications.notify).toHaveBeenCalledTimes(2);
  });

  it("says nothing of runs people start themselves, or of pipelines nobody turned on", async () => {
    const { service, notifications, ended } = made();
    await ended({});
    await service.set("ROOM22", me, on({ commit: true }));
    await ended({ trigger: "manual" });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it("keeps why it couldn't start, and is off once its file is gone", async () => {
    const { service, settings, notifications, commit } = made(async () => { throw new ConflictException(`${PATH} isn't in the room any more.`); });
    await service.set("ROOM22", me, on({ commit: true }));
    expect(await commit()).toBe(0);
    expect(settings.pipelineStarts![PATH]).toMatchObject({ enabled: false });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    const [view] = await service.list("ROOM22", "u1");
    expect(view).toMatchObject({ enabled: false, problem: expect.stringContaining("isn't in the room") });
  });
});
