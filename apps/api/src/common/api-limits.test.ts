import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

import { addressKey, addressLimit, isInternalAddress, PersonLimit } from "./api-limits.js";

/** Enough of Valkey to count with. */
function counter() {
  const counts = new Map<string, number>();
  const redis = {
    decr: async (key: string) => void counts.set(key, (counts.get(key) ?? 0) - 1),
    multi: () => {
      const results: Array<[null, unknown]> = [];
      const chain = {
        get: (key: string) => (results.push([null, counts.has(key) ? String(counts.get(key)) : null]), chain),
        incr: (key: string) => (counts.set(key, (counts.get(key) ?? 0) + 1), results.push([null, counts.get(key)]), chain),
        pexpire: () => (results.push([null, 1]), chain),
        exec: async () => results,
      };
      return chain;
    },
  };
  return redis as never;
}
const broken = { multi: () => { throw new Error("away"); }, decr: async () => 0 } as never;
const reply = () => {
  const response = { headers: {} as Record<string, string>, code: 200, body: undefined as unknown, setHeader(name: string, value: string) { this.headers[name] = value; return this; }, status(code: number) { this.code = code; return this; }, type() { return this; }, json(body: unknown) { this.body = body; return this; } };
  return response as typeof response & Response;
};

describe("addresses", () => {
  it("knows the server's own network", () => {
    for (const ip of [undefined, "127.0.0.1", "::1", "::ffff:172.18.0.4", "10.0.0.9", "192.168.1.5", "fd00::1"]) expect(isInternalAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2001:db8::1", "::ffff:203.0.113.7"]) expect(isInternalAddress(ip)).toBe(false);
    // One that only has an inside address in it isn't one: it would have no limit.
    for (const ip of ["8.127.0.1", "210.0.0.9", "8.10.0.1", "8.192.168.1", "172.15.0.1", "2001:fd00::1", "::ffff:8.8.8.8"]) expect(isInternalAddress(ip), ip).toBe(false);
    for (const ip of ["172.16.0.1", "172.20.0.1", "172.29.9.9", "172.31.255.1", "FD12::1"]) expect(isInternalAddress(ip), ip).toBe(true);
  });

  it("counts an IPv6 /64 as one, however it's written", () => {
    expect(addressKey("2001:db8:1:2::1")).toBe(addressKey("2001:0db8:0001:0002:ffff:1:2:3"));
    expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0");
    expect(addressKey("2001:db8:1:2::1")).not.toBe(addressKey("2001:db8:1:3::1"));
    expect(addressKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(addressKey("203.0.113.7")).toBe("203.0.113.7");
    expect(addressKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
    expect(addressKey("::1")).toBe("0:0:0:0");
    expect(addressKey("2001:db8:1:2:3:4:5::")).toBe("2001:db8:1:2");
    expect(addressKey("2001::1:2:3:4:5:6")).toBe("2001:0:1:2");
  });
});

describe("addressLimit", () => {
  const ask = async (limit: ReturnType<typeof addressLimit>, ip: string) => {
    const response = reply();
    const next = vi.fn();
    await limit({ ip, originalUrl: "/api/meta" } as Request, response, next as NextFunction);
    return { response, passed: next.mock.calls.length === 1 };
  };

  it("answers 429 past the limit, for that address only", async () => {
    const limit = addressLimit(counter(), 2);
    expect((await ask(limit, "203.0.113.7")).passed).toBe(true);
    expect((await ask(limit, "203.0.113.7")).passed).toBe(true);
    const { response, passed } = await ask(limit, "203.0.113.7");
    expect(passed).toBe(false);
    expect(response.code).toBe(429);
    expect(Number(response.headers["Retry-After"])).toBeGreaterThan(0);
    expect((await ask(limit, "203.0.113.8")).passed).toBe(true);
  });

  it("lets the server's own calls through, and everyone when it's off or Valkey is away", async () => {
    const limit = addressLimit(counter(), 1);
    for (let i = 0; i < 3; i++) expect((await ask(limit, "172.18.0.4")).passed).toBe(true);
    for (const open of [addressLimit(counter(), 0), addressLimit(broken, 1)]) for (let i = 0; i < 3; i++) expect((await ask(open, "203.0.113.7")).passed).toBe(true);
  });
});

describe("PersonLimit", () => {
  it("stops one person, not the next, and says when to come back", async () => {
    const limit = new PersonLimit(counter(), 1);
    await limit.check("ana", reply());
    const response = reply();
    await expect(limit.check("ana", response)).rejects.toMatchObject({ status: 429 });
    expect(Number(response.headers["Retry-After"])).toBeGreaterThan(0);
    await expect(limit.check("ben", reply())).resolves.toBeUndefined();
  });

  it("is off at 0, and open when Valkey is away", async () => {
    for (const limit of [new PersonLimit(counter(), 0), new PersonLimit(broken, 1)]) for (let i = 0; i < 3; i++) await expect(limit.check("ana", reply())).resolves.toBeUndefined();
  });
});
