/** What the alerts and the admin's Health page are told: who answers, how often each is asked, and when the last backup was. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { backupDetail } from "../admin/admin-health.service.js";
import type { Env } from "../config/env.js";
import { metricsRegistry } from "./metrics.js";
import { ServerHealthService } from "./server-health.service.js";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-28T09:00:00Z");

function health({ backup = null as Date | null } = {}) {
  const needs = { database: vi.fn(async () => [] as unknown), valkey: vi.fn(async () => "PONG" as unknown), mail: vi.fn(async () => true as unknown) };
  const rows = vi.fn(async () => (backup ? [{ at: backup }] : []));
  const db = { select: () => ({ from: () => ({ where: () => ({ limit: rows }) }) }) };
  const service = new ServerHealthService({ sql: () => needs.database(), db } as never, { ping: needs.valkey } as never, {} as Env, { verify: needs.mail } as never);
  return { service, needs, rows };
}

const gauge = async (name: string) => Object.fromEntries((await metricsRegistry.getSingleMetric(name)!.get()).values.map(({ labels, value }) => [(labels as { name?: string }).name ?? "", value]));

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  return () => vi.useRealTimers();
});

describe("what the API needs", () => {
  it("says who answers, and leaves out the files' storage when there's none", async () => {
    const { service, needs } = health({ backup: new Date(START - HOUR) });
    needs.mail.mockRejectedValue(new Error("refused"));
    expect(await service.read()).toEqual({ dependencies: { database: true, valkey: true, mail: false }, backupAt: new Date(START - HOUR) });
  });

  it("asks a mail server every five minutes and the database every ten seconds, however many ask", async () => {
    const { service, needs } = health();
    await Promise.all([service.read(), service.read()]);
    vi.setSystemTime(START + 11_000);
    await service.read();
    expect(needs.database).toHaveBeenCalledTimes(2);
    expect(needs.mail).toHaveBeenCalledTimes(1);
    vi.setSystemTime(START + 301_000);
    await service.read();
    expect(needs.mail).toHaveBeenCalledTimes(2);
  });

  it("asks one that was down again soon", async () => {
    const { service, needs } = health();
    needs.mail.mockRejectedValueOnce(new Error("refused"));
    expect((await service.read()).dependencies.mail).toBe(false);
    vi.setSystemTime(START + 11_000);
    expect((await service.read()).dependencies.mail).toBe(true);
  });

  it("doesn't wait for one that never answers", async () => {
    const { service, needs } = health();
    needs.valkey.mockReturnValue(new Promise(() => {}));
    const read = service.read();
    await vi.advanceTimersByTimeAsync(4_001);
    expect((await read).dependencies).toEqual({ database: true, valkey: false, mail: true });
  });

  it("doesn't ask a database that's down about backups", async () => {
    const { service, needs, rows } = health({ backup: new Date(START) });
    needs.database.mockRejectedValue(new Error("down"));
    expect(await service.read()).toMatchObject({ dependencies: { database: false }, backupAt: null });
    expect(rows).not.toHaveBeenCalled();
  });

  it("gives Prometheus a 1 or a 0 for each, and when the last backup was", async () => {
    const { service, needs } = health({ backup: new Date(START - HOUR) });
    needs.valkey.mockRejectedValue(new Error("down"));
    service.onModuleInit();
    expect(await gauge("codechatter_dependency_up")).toEqual({ database: 1, valkey: 0, mail: 1 });
    expect(await gauge("codechatter_backup_last_success_timestamp_seconds")).toEqual({ "": (START - HOUR) / 1_000 });
  });

  it("keeps the last backup it knew of while the database is away, so that nobody's told there never was one", async () => {
    const known = health({ backup: new Date(START - HOUR) });
    known.service.onModuleInit();
    await gauge("codechatter_dependency_up");
    known.needs.database.mockRejectedValue(new Error("down"));
    vi.setSystemTime(START + 11_000);
    expect(await gauge("codechatter_dependency_up")).toMatchObject({ database: 0 });
    expect(await gauge("codechatter_backup_last_success_timestamp_seconds")).toEqual({ "": (START - HOUR) / 1_000 });
  });
});

describe("the last backup, in words", () => {
  it.each([
    [0.2, "up", "The last one finished less than an hour ago."],
    [1, "up", "The last one finished 1 hour ago."],
    [26, "up", "The last one finished 26 hours ago."],
    [27, "down", "The last one finished 27 hours ago."],
    [72, "down", "The last one finished 3 days ago."],
    [-1, "up", "The last one finished less than an hour ago."],
  ])("%s hours ago is %s", (hours, status, text) => {
    expect(backupDetail(new Date(START - hours * HOUR), START)).toEqual({ status, text });
  });

  it("doesn't call a server without any wrong: backups may be made some other way", () => {
    expect(backupDetail(null, START).status).toBe("unknown");
  });
});
