import { describe, expect, it } from "vitest";

import { requestUrl } from "./preview.js";

describe("requestUrl", () => {
  it.each(["/rooms/TEAM22/preview/3000/", "/rooms/TEAM22/preview/3000", "/rooms/TEAM22/preview/3000/a/../b?x=/../..", "/rooms/TEAM22/runs", "/healthz"])("reads %s", (raw) => {
    expect(requestUrl(raw)?.pathname).toBe(new URL(raw, "http://runner").pathname);
  });

  it.each([
    "/rooms/TEAM22/preview/3000/../../terminal?session=dev",
    "/rooms/TEAM22/preview/3000/%2e%2e/%2E%2E/runs",
    "/rooms/TEAM22/preview/3000/..\\..\\runs",
    "/rooms/TEAM22/preview/3000/../../../TEAM22",
    "/rooms/TEAM22/preview/3000/../3001/",
    "/rooms/TEAM22/preview/3000/../../../OTHER1/preview/3000/",
  ])("refuses %s", (raw) => {
    expect(requestUrl(raw)).toBeNull();
  });
});
