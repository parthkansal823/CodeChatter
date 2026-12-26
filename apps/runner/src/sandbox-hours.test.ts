import type { SandboxHoursReport } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import { SandboxHours } from "./sandbox-hours.js";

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
