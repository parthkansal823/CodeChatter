import { describe, expect, it } from "vitest";

import { logRequest, logUrl } from "./log-request.js";

const token = "k3J9_xQ7aZ2mN8pL4vR6tY1wB5cD0eF";

describe("what the log keeps of a request", () => {
  it("leaves out the part of an address that is a key", () => {
    expect(logUrl(`/api/interview-invites/${token}/claim`)).toBe("/api/interview-invites/[hidden]/claim");
    expect(logUrl("/api/published/ABC123/01a2b849-9ab1-7249-ba01-433b4ff0b494/0123456789abcdef0123456789abcdef")).toBe("/api/published/ABC123/01a2b849-9ab1-7249-ba01-433b4ff0b494/[hidden]");
    expect(logUrl(`/api/auth/reset-password/${token}?callbackURL=%2Freset`)).toBe("/api/auth/reset-password/[hidden]?callbackURL=[hidden]");
  });

  it("keeps what helps to find a problem: the route, rooms' codes, ids and names", () => {
    for (const url of ["/api/me", "/api/rooms/TEAM22/messages", "/api/joinable-organisation/confirm", "/api/orgs/01a2b849-9ab1-7249-ba01-433b4ff0b494/audit"]) expect(logUrl(url)).toBe(url);
  });

  it("keeps the names after the ?, not what they're set to", () => {
    expect(logUrl("/api/auth/sso/callback/sso-1?code=abc&state=x?y&code=2")).toBe("/api/auth/sso/callback/sso-1?code=[hidden]&state=[hidden]&code=[hidden]");
  });

  it("has nothing of it a second time, in the params, the query or where they came from", () => {
    const logged = logRequest({ id: 7, method: "GET", url: `/api/interview-invites/${token}`, params: { splat: ["interview-invites", token] }, query: { token }, headers: { host: "example.com", referer: `https://example.com/interview/${token}` } });
    expect(logged).toEqual({ id: 7, method: "GET", url: "/api/interview-invites/[hidden]", headers: { host: "example.com" } });
  });
});
