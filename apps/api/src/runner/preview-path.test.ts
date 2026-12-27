import { describe, expect, it } from "vitest";

import { previewPath } from "./preview-path.js";

const inPreview = (path: string) => previewPath("TEAM22", 3000, path);

describe("previewPath", () => {
  it.each(["/", "/index.html?next=/../x", "/a..b/..c", "/a/b/../c", "/@fs/%2Fhome%2F..%2Fx.js", "//cdn/x.js", "/नमस्ते", "/x?y=http://a/../..", "/../3000/x"])("passes %s on as it is", (path) => {
    expect(inPreview(path)).toBe(`/rooms/TEAM22/preview/3000${path}`);
  });

  it.each([
    "/..",
    "/../../terminal?session=dev",
    "/../../../TEAM22",
    "/%2e%2e/%2E%2E/terminal",
    "/.%2e/%2e./runs",
    "/..\\..\\terminal",
    "/x/../../../runs",
    "/.\t./.\t./terminal",
    "/../3001/",
    "/../30000/",
    "/../../../OTHER1/files",
  ])("refuses %s", (path) => {
    expect(inPreview(path)).toBeNull();
  });
});
