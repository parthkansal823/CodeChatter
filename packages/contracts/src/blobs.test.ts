import { describe, expect, it } from "vitest";

import { asRoomText, BlobCopyInput, blobKey, blobMarker, BlobRef, blobView, markedBlob, TEXT_MAX_BYTES, typeForName } from "./blobs.js";

describe("blobs", () => {
  it("keys each room's blobs apart", () => {
    expect(blobKey("AB12CD", "f".repeat(64))).toBe(`rooms/AB12CD/${"f".repeat(64)}`);
  });

  it("guesses a type from the name, case-insensitively", () => {
    expect(typeForName("Logo.PNG")).toBe("image/png");
    expect(typeForName("doc.pdf")).toBe("application/pdf");
    expect(typeForName("noext")).toBe("application/octet-stream");
    expect(typeForName("archive.tar.gz")).toBe("application/gzip");
  });

  it("picks a view for each type", () => {
    expect(blobView("image/svg+xml")).toBe("image");
    expect(blobView("application/pdf")).toBe("pdf");
    expect(blobView("font/woff2")).toBe("font");
    expect(blobView("video/mp4")).toBe("video");
    expect(blobView("image/tiff")).toBe("other");
    expect(blobView("application/zip")).toBe("other");
  });

  it("validates refs and copy requests", () => {
    expect(BlobRef.safeParse({ sha256: "a".repeat(64), size: 1, type: "image/png" }).success).toBe(true);
    expect(BlobRef.safeParse({ sha256: "a".repeat(63), size: 1, type: "image/png" }).success).toBe(false);
    expect(BlobCopyInput.safeParse({ from: "AB12CD", sha256: [] }).success).toBe(false);
    expect(BlobCopyInput.safeParse({ from: "ab12cd", sha256: ["a".repeat(64)] }).success).toBe(false);
  });
});

describe("a binary file's marker", () => {
  const PNG = { sha256: "a".repeat(64), size: 10, type: "image/png" };

  it("stands for its blob, and is different for other bytes", () => {
    expect(markedBlob(blobMarker(PNG))).toEqual(PNG);
    expect(blobMarker({ ...PNG, sha256: "b".repeat(64) })).not.toBe(blobMarker(PNG));
  });

  it("is never taken from real text, or from one that isn't whole", () => {
    for (const text of [null, undefined, "", "plain", JSON.stringify(PNG), blobMarker(PNG).slice(1), blobMarker(PNG).slice(0, -1), blobMarker({ ...PNG, sha256: "../other" }), blobMarker({ ...PNG, size: -1 })]) {
      expect(markedBlob(text)).toBeNull();
    }
  });
});

describe("what a room edits as text", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it("is UTF-8, SVG too, without its byte order mark", () => {
    expect(asRoomText("src/app.ts", bytes("export {}\n"))).toBe("export {}\n");
    expect(asRoomText("logo.svg", bytes("<svg/>"))).toBe("<svg/>");
    expect(asRoomText("a.csv", bytes("\uFEFFa,b"))).toBe("a,b");
    expect(asRoomText("Makefile", bytes(""))).toBe("");
  });

  it("isn't other bytes, a NUL anywhere, a kind that's never text, or anything over a megabyte", () => {
    expect(asRoomText("latin1.txt", new Uint8Array([0x63, 0xe9]))).toBeNull();
    expect(asRoomText("late.txt", bytes(`${"x".repeat(9000)}\0`))).toBeNull();
    expect(asRoomText("logo.png", bytes("version https://git-lfs.github.com/spec/v1"))).toBeNull();
    expect(asRoomText("big.json", bytes("1".repeat(TEXT_MAX_BYTES + 1)))).toBeNull();
    expect(asRoomText("just.json", bytes("1".repeat(TEXT_MAX_BYTES)))).toHaveLength(TEXT_MAX_BYTES);
  });
});
