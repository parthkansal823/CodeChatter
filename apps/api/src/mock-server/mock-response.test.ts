import type { MockAnswer } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import { mockResponse } from "./mock-response.js";

const call = { method: "GET", path: "/pets" };
const saved = (headers: Array<[string, string]>, body = "", { status = 200, base64 = false } = {}) =>
  mockResponse({ kind: "example", request: "Pets", example: { name: "OK", status, headers, body, base64, waitMs: 0 } }, call);
const type = (given: string, body = "x", base64 = false) => saved(given ? [["Content-Type", given]] : [], body, { base64 }).headers["content-type"];

describe("an example's type", () => {
  it.each([
    ["application/json", "application/json; charset=utf-8"],
    ["application/problem+json; charset=latin1", "application/problem+json; charset=utf-8"],
    ["TEXT/CSV", "text/csv; charset=utf-8"],
    ["image/svg+xml", "image/svg+xml; charset=utf-8"],
    ["text/html", "text/plain; charset=utf-8"],
    ["application/xhtml+xml", "text/plain; charset=utf-8"],
    ["text/javascript", "text/plain; charset=utf-8"],
    ["application/javascript", "text/plain; charset=utf-8"],
    ["text/css", "text/plain; charset=utf-8"],
    ["text/xsl", "text/plain; charset=utf-8"],
    ["multipart/x-mixed-replace; boundary=a", "text/plain; charset=utf-8"],
    ["", "text/plain; charset=utf-8"],
  ])("%s", (given, sent) => {
    expect(type(given)).toBe(sent);
  });

  it("is JSON when nothing says and it looks like it", () => {
    expect(type("", ' {"a": 1}')).toBe("application/json; charset=utf-8");
    expect(type("text/html", "[1]")).toBe("text/plain; charset=utf-8");
  });

  it("is a file's own only when it can't run", () => {
    expect(type("image/png", "AAAA", true)).toBe("image/png");
    expect(type("application/pdf", "AAAA", true)).toBe("application/pdf");
    for (const other of ["text/html", "application/wasm", "application/x-shockwave-flash", "text/javascript", ""]) expect(type(other, "AAAA", true)).toBe("application/octet-stream");
  });
});

describe("an example's headers", () => {
  it("are those that tell the frontend something", () => {
    const { headers } = saved([["X-Total-Count", "12"], ["ETag", '"a"'], ["Link", "</pets?page=2>; rel=next"], ["Retry-After", "5"]], "{}");
    expect(headers).toMatchObject({ "x-total-count": "12", etag: '"a"', link: "</pets?page=2>; rel=next", "retry-after": "5", "x-mock-request": "Pets" });
    expect(headers["access-control-expose-headers"]).toBe("x-total-count, etag, link, retry-after, x-mock-request, x-mock-example");
  });

  it("never change what a browser or a proxy does with it", () => {
    const { headers } = saved(
      [
        ["Set-Cookie", "a=b"], ["Location", "https://example.org"], ["Refresh", "0;url=https://example.org"], ["Content-Security-Policy", "none"], ["Access-Control-Allow-Origin", "https://example.org"],
        ["Clear-Site-Data", '"cookies"'], ["Strict-Transport-Security", "max-age=0"], ["Service-Worker-Allowed", "/"], ["X-Accel-Redirect", "/etc/passwd"], ["X-Sendfile", "/etc/passwd"], ["X-Frame-Options", "ALLOWALL"],
        ["X-Content-Type-Options", "sniff"], ["Content-Length", "9999"], ["Content-Encoding", "gzip"], ["Transfer-Encoding", "chunked"], ["Connection", "close"], ["x-mock-request", "Other"],
      ],
      "{}",
    );
    expect(Object.keys(headers).sort()).toEqual(["access-control-expose-headers", "content-type", "x-mock-example", "x-mock-request"]);
  });

  it("with something that can't be in one are left out", () => {
    expect(Object.keys(saved([["X-A", "one\r\nSet-Cookie: a=b"], ["X-B", "नमस्ते"], ["X C", "1"], ["X-D\r\nX-E", "1"], ["X-F", "y".repeat(3000)]]).headers)).toEqual(["content-type", "x-mock-request", "x-mock-example", "access-control-expose-headers"]);
    expect(mockResponse({ kind: "example", request: "पालतू\r\nX: y", example: { name: "रेक्स \ud83d", status: 200, headers: [], body: "", base64: false, waitMs: 0 } }, call).headers).toMatchObject({ "x-mock-request": expect.stringMatching(/^[\w%.-]+$/), "x-mock-example": expect.stringMatching(/^[\w%.-]+$/) });
  });

  it("can link to the next page, and to nothing a browser would connect to", () => {
    expect(saved([["Link", '<https://api.example.org/pets?page=2>; rel="next", </pets?page=9,1>; rel=last']]).headers.link).toBeDefined();
    for (const link of ["<https://example.org>; rel=preconnect", '</pets?page=2>; rel="next", <https://example.org>; rel=preconnect', "</a>; rel=next; rel=preload", '<//example.org>; rel="next preconnect"', "x"]) expect(saved([["Link", link]]).headers.link).toBeUndefined();
  });

  it("say where something new is, and nowhere else", () => {
    expect(saved([["Location", "/pets/7"]], "{}", { status: 201 }).headers.location).toBe("/pets/7");
    expect(saved([["Location", "https://example.org"]], "", { status: 302 }).headers.location).toBeUndefined();
  });
});

describe("an example's body", () => {
  it("goes as it was saved", () => {
    expect(saved([], '{"name":"रेक्स"}').body).toBe('{"name":"रेक्स"}');
    expect(saved([["Content-Type", "image/png"]], "iVBORw==", { base64: true }).body).toEqual(Buffer.from("iVBORw==", "base64"));
  });

  it("isn't sent where there is none", () => {
    for (const status of [204, 205, 304]) {
      const { body, headers } = saved([["Content-Type", "application/json"]], "{}", { status });
      expect(body).toBe("");
      expect(headers["content-type"]).toBeUndefined();
    }
  });
});

describe("a call that no example answers", () => {
  it.each<[MockAnswer, number, RegExp]>([
    [{ kind: "no-example", request: "Pets" }, 404, /“Pets” has no example response yet/],
    [{ kind: "too-large", request: "Pets" }, 500, /example of “Pets” is too large/],
    [{ kind: "wrong-method", allow: ["DELETE", "POST"] }, 405, /No saved request is GET \/pets\. At this path there's DELETE, POST\./],
    [{ kind: "unknown", known: ["GET /cats"] }, 404, /No saved request is GET \/pets\./],
  ])("%j", (answer, status, says) => {
    const response = mockResponse(answer, call);
    expect(response.status).toBe(status);
    expect(response.headers["content-type"]).toContain("application/json");
    expect((JSON.parse(response.body as string) as { error: string }).error).toMatch(says);
  });

  it("lists what there is", () => {
    expect(JSON.parse(mockResponse({ kind: "unknown", known: ["GET /cats"] }, call).body as string)).toMatchObject({ requests: ["GET /cats"] });
    expect(mockResponse({ kind: "wrong-method", allow: ["POST"] }, call).headers.allow).toBe("POST");
  });
});
