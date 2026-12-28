import { describe, expect, it } from "vitest";

import { network, SeenPlaces } from "./seen-places.js";

function store() {
  const sets = new Map<string, Set<string>>();
  return {
    scard: async (key: string) => sets.get(key)?.size ?? 0,
    sadd: async (key: string, ...values: string[]) => {
      const set = sets.get(key) ?? new Set<string>();
      const before = set.size;
      for (const value of values) set.add(value);
      sets.set(key, set);
      return set.size - before;
    },
    expire: async () => 1,
  } as unknown as ConstructorParameters<typeof SeenPlaces>[0];
}

describe("where someone has signed in from", () => {
  it("knows a network by the half of its address that stays", () => {
    expect(network("203.0.113.9")).toBe("203.0");
    expect(network("::ffff:203.0.113.9")).toBe("203.0");
    expect(network("2001:0db8:0001:2::9")).toBe("2001:db8:1");
    expect(network("2001:db8::1")).toBe("2001:db8:0");
    expect(network("::1")).toBe("0:0:0");
    expect(network("nonsense")).toBeNull();
    expect(network(null)).toBeNull();
  });

  it("says nothing the first time, then of a new browser or network once", async () => {
    const seen = new SeenPlaces(store());
    expect(await seen.isNew("ana", "Edge on Windows", "203.0.113.9")).toBe(false);
    expect(await seen.isNew("ana", "Edge on Windows", "203.0.200.1")).toBe(false);
    expect(await seen.isNew("ana", "Firefox on Linux", "203.0.113.9")).toBe(true);
    expect(await seen.isNew("ana", "Firefox on Linux", "203.0.113.9")).toBe(false);
    expect(await seen.isNew("ana", "Edge on Windows", "198.51.100.4")).toBe(true);
    expect(await seen.isNew("ben", "Safari on iOS", "198.51.100.4")).toBe(false);
  });

  it("stops keeping count of someone who has been everywhere", async () => {
    const seen = new SeenPlaces(store());
    for (let i = 0; i < 80; i += 1) await seen.isNew("ana", "Edge on Windows", `10.${i}.0.1`);
    expect(await seen.isNew("ana", "Edge on Windows", "11.1.0.1")).toBe(false);
  });
});
