import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { verifyServiceToken } from "@codechatter/auth/service-token";
import type { SandboxHoursReport } from "@codechatter/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { SandboxUnavailableError } from "./sandbox.js";
import { askToStart, SandboxHours } from "./sandbox-hours.js";

const MINUTE = 60_000;
const start = Date.parse("2026-12-26T10:00:00Z");

function counting(answer: () => void = () => {}) {
  const sent: SandboxHoursReport[] = [];
  const hours = new SandboxHours(async (report) => {
    sent.push(structuredClone(report));
    answer();
  }, start);
  return { hours, sent };
}

describe("how long sandboxes are up", () => {
  it("adds up the minutes each room's sandbox runs, and sends them every five", async () => {
    const { hours, sent } = counting();
    for (let minute = 1; minute <= 5; minute++) {
      hours.look(minute <= 2 ? ["AAAAAA", "BBBBBB", "not a room"] : ["AAAAAA"], start + minute * MINUTE);
      await hours.sendDue(start + minute * MINUTE);
      expect(sent).toHaveLength(minute === 5 ? 1 : 0);
    }
    expect(sent[0]).toMatchObject({ day: "2026-12-26", rooms: [{ room: "AAAAAA", ms: 5 * MINUTE }, { room: "BBBBBB", ms: 2 * MINUTE }] });
    await hours.flush();
    expect(sent).toHaveLength(1);
  });

  it("doesn't count the time a computer slept", async () => {
    const { hours, sent } = counting();
    hours.look(["AAAAAA"], start + 8 * 60 * MINUTE);
    await hours.flush();
    expect(sent).toHaveLength(0);
    hours.look(["AAAAAA"], start + 8 * 60 * MINUTE + MINUTE);
    await hours.flush();
    expect(sent[0]?.rooms).toEqual([{ room: "AAAAAA", ms: MINUTE }]);
  });

  it("keeps a report the API couldn't take, and sends it again as the same one", async () => {
    let down = true;
    const { hours, sent } = counting(() => {
      if (down) throw new Error("down");
    });
    hours.look(["AAAAAA"], start + MINUTE);
    await hours.flush();
    hours.look(["AAAAAA"], start + 2 * MINUTE);
    down = false;
    await hours.flush();
    await hours.flush();
    expect(sent.map((report) => report.rooms[0]?.ms)).toEqual([MINUTE, MINUTE, MINUTE]);
    expect(sent[1]?.id).toBe(sent[0]?.id);
    expect(sent[2]?.id).not.toBe(sent[0]?.id);
  });
});

describe("asking whether a sandbox may start", () => {
  const secret = "a secret that is long enough for a test";
  let close = () => {};
  afterEach(() => close());

  async function api(status: number, body: string) {
    const asked: Array<{ path?: string; sub?: string }> = [];
    const server = createServer((req, res) => {
      asked.push({ path: req.url, sub: verifyServiceToken(secret, (req.headers.authorization ?? "").replace("Bearer ", ""), "api")?.sub });
      res.writeHead(status, { "content-type": "application/json" }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => void server.close();
    return { asked, settings: { apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret } };
  }

  it("asks about the room with the runner's own token, and lets it start", async () => {
    const { asked, settings } = await api(200, '{"refusal":null}');
    await askToStart(settings, "AAAAAA");
    expect(asked).toEqual([{ path: "/api/internal/usage/sandboxes/AAAAAA", sub: "runner" }]);
  });

  it("refuses in the API's words", async () => {
    const { settings } = await api(200, '{"refusal":"The hours are used up."}');
    await expect(askToStart(settings, "AAAAAA")).rejects.toThrow(new SandboxUnavailableError("The hours are used up."));
  });

  it("starts anyway when the API fails, answers something else, or is away", async () => {
    for (const [status, body] of [[500, "{}"], [200, "{}"], [200, "not JSON"]] as const) {
      const { settings } = await api(status, body);
      await expect(askToStart(settings, "AAAAAA")).resolves.toBeUndefined();
      close();
    }
    await expect(askToStart({ apiUrl: "http://127.0.0.1:1", secret }, "AAAAAA")).resolves.toBeUndefined();
  });
});
