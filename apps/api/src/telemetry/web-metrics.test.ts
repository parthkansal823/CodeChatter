import { beforeEach, describe, expect, it } from "vitest";

import { forLog, recordWebTelemetry, webErrors, webLayoutShift, webVitals } from "./web-metrics.js";

beforeEach(() => {
  webVitals.reset();
  webLayoutShift.reset();
  webErrors.reset();
});

describe("what browsers report, as metrics", () => {
  it("is in seconds, but for the layout's score", async () => {
    recordWebTelemetry({ page: "/dashboard", vitals: [{ name: "LCP", value: 1500 }, { name: "CLS", value: 0.04 }], errors: [] });
    const sum = async (metric: typeof webVitals | typeof webLayoutShift) => (await metric.get()).values.filter((value) => value.metricName?.endsWith("_sum")).map(({ labels, value }) => ({ ...labels, value }));
    expect(await sum(webVitals)).toEqual([{ name: "LCP", page: "/dashboard", value: 1.5 }]);
    expect(await sum(webLayoutShift)).toEqual([{ page: "/dashboard", value: 0.04 }]);
  });
  it("counts what broke", async () => {
    recordWebTelemetry({ page: "/rooms/[roomId]", vitals: [], errors: [{ message: "a" }, { message: "b" }] });
    expect((await webErrors.get()).values).toEqual([{ labels: { page: "/rooms/[roomId]" }, value: 2 }]);
  });
});

describe("an error in the log", () => {
  it("is one line, without what an address may hide", () => {
    expect(forLog("Failed at https://a.test/x.js?token=secret#k:1:2)\n  at f (https://a.test/y.js:3:4)\u2028end")).toBe("Failed at https://a.test/x.js) at f (https://a.test/y.js:3:4) end");
  });
});
