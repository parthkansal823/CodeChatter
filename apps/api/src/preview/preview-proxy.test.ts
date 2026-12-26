import { describe, expect, it } from "vitest";

import { framedHeaders, PreviewHosts, withBridge } from "./preview-proxy.js";

describe("the bridge in a previewed page", () => {
  const tag = '<script src="/__cc/bridge.js"></script>';
  it.each([
    ["a page with a head", "<html><head><title>x</title></head></html>", `<html><head>${tag}<title>x</title></head></html>`],
    ["a head with attributes, in capitals", '<HEAD data-a="1"><script>go()</script>', `<HEAD data-a="1">${tag}<script>go()</script>`],
    ["no head", '<html lang="en"><body>x', `<html lang="en">${tag}<body>x`],
    ["neither", "<p>x", `${tag}<p>x`],
    ["a header that isn't the head", "<body><header>x</header>", `${tag}<body><header>x</header>`],
  ])("comes before %s's own scripts", (_name, page, expected) => {
    expect(withBridge(page)).toBe(expected);
  });

  it("keeps a page's $ signs as they are", () => {
    expect(withBridge("<head></head>$& $1 $$")).toBe(`<head>${tag}</head>$& $1 $$`);
  });
});

describe("who may frame a previewed page", () => {
  const app = "https://code.example.com";
  it("is the app, and nobody else, whatever the page says", () => {
    const out = framedHeaders({ "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; frame-ancestors 'none'; img-src *", "content-type": "text/html" }, app);
    expect(out).toEqual({ "content-type": "text/html", "content-security-policy": `default-src 'self'; img-src *; frame-ancestors ${app}` });
  });

  it("holds for a page that has no policy, or only that rule", () => {
    expect(framedHeaders({}, app)["content-security-policy"]).toBe(`frame-ancestors ${app}`);
    expect(framedHeaders({ "content-security-policy": "FRAME-ANCESTORS *" }, app)["content-security-policy"]).toBe(`frame-ancestors ${app}`);
    expect(framedHeaders({ "content-security-policy-report-only": "frame-ancestors 'none'" }, app)).not.toHaveProperty("content-security-policy-report-only");
  });

  it("leaves the headers it was given alone", () => {
    const given = { "x-frame-options": "DENY" };
    framedHeaders(given, app);
    expect(given).toEqual({ "x-frame-options": "DENY" });
  });
});

describe("preview addresses", () => {
  const hosts = new PreviewHosts("https://preview.example.net");
  it("gives each room and port one of its own, and reads it back", () => {
    const url = new URL(hosts.url({ roomId: "TEAM22", port: 5173 }, "/a?b=1"));
    expect(url.href).toBe("https://p5173-team22.preview.example.net/a?b=1");
    expect(hosts.parse(url.host)).toEqual({ roomId: "TEAM22", port: 5173 });
    expect(hosts.parse(url.host.toUpperCase())).toEqual({ roomId: "TEAM22", port: 5173 });
  });

  it.each([undefined, "", "preview.example.net", "p5173-team22.example.net", "p5173-team22.preview.example.net.evil.test", "x.p5173-team22.preview.example.net", "p99999-team22.preview.example.net", "p5173-team222.preview.example.net", "p5173-team22.preview.example.net:8080"])(
    "doesn't take %s for one",
    (host) => expect(hosts.parse(host)).toBeNull(),
  );

  it("has none when previews are off", () => {
    const off = new PreviewHosts(undefined);
    expect(off.enabled).toBe(false);
    expect(off.parse("p5173-team22.preview.example.net")).toBeNull();
    expect(() => off.url({ roomId: "TEAM22", port: 1234 })).toThrow(/PREVIEW_ORIGIN/);
  });
});
