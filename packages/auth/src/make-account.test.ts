import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";

import { makeAccountPlugin } from "./make-account.js";
import { verifyPassword } from "./password.js";

const ORIGIN = "http://localhost:8080";
const PERSON = { name: "Guest", email: "Guest-1@demo.example.test", password: "unit-only-password" };

function setUp() {
  const records: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [] };
  // What sso.ts sets, and what made an account outside an endpoint impossible.
  const validateUserInfo = vi.fn(async () => undefined);
  const auth = betterAuth({ baseURL: ORIGIN, secret: "unit-only-secret-that-is-long-enough-for-this", database: memoryAdapter(records), logger: { disabled: true }, emailAndPassword: { enabled: true }, user: { validateUserInfo }, plugins: [makeAccountPlugin()] });
  return { auth, records, validateUserInfo };
}

describe("an account the server makes", () => {
  it("is verified, has its password, and is checked as a new person", async () => {
    const { auth, records, validateUserInfo } = setUp();
    const user = await auth.api.makeAccount({ body: PERSON });
    expect(user).toMatchObject({ name: "Guest", email: "guest-1@demo.example.test", emailVerified: true });
    expect(records.user).toHaveLength(1);
    expect(records.account).toMatchObject([{ userId: user.id, providerId: "credential" }]);
    expect(await verifyPassword({ hash: String(records.account![0]!.password), password: PERSON.password })).toBe(true);
    expect(validateUserInfo).toHaveBeenCalledOnce();
  });

  it("can't be asked for from outside", async () => {
    const { auth, records } = setUp();
    for (const path of ["make-account", "makeAccount", "make-account/make-account", ":virtual", "undefined"]) {
      const response = await auth.handler(new Request(`${ORIGIN}/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(PERSON) }));
      expect(response.status, path).toBe(404);
    }
    expect(records.user).toHaveLength(0);
  });
});
