import { describe, expect, it } from "vitest";

import { loadEnv } from "./env.js";

const GOOD = {
  APP_URL: "https://code.example.com",
  DATABASE_URL: "postgres://app@db/app",
  VALKEY_URL: "redis://valkey:6379",
  BETTER_AUTH_SECRET: "a".repeat(32),
  SERVICE_SECRET: "b".repeat(32),
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "465",
  MAIL_FROM: "CodeChatter <hello@example.com>",
};

describe("the API's settings", () => {
  it("starts with the required ones, and the AI, demo and files as they are by default", () => {
    const env = loadEnv(GOOD);
    expect(env.SMTP_PORT).toBe(465);
    expect(env.AI_PROVIDER).toBe("none");
    expect(env.S3_BUCKET).toBe("");
    expect(env.API_RATE_LIMIT).toBeGreaterThan(0);
    expect(env.API_ADDRESS_RATE_LIMIT).toBeGreaterThan(env.API_RATE_LIMIT);
  });

  it.each(Object.keys(GOOD))("won't start without %s, and names it", (name) => {
    expect(() => loadEnv({ ...GOOD, [name]: undefined })).toThrow(name);
  });

  it.each(["BETTER_AUTH_SECRET", "SERVICE_SECRET"])("won't take a short %s, and doesn't print it", (name) => {
    const message = (() => {
      try {
        loadEnv({ ...GOOD, [name]: "short-secret" });
        return "";
      } catch (error) {
        return String(error);
      }
    })();
    expect(message).toContain(name);
    expect(message).not.toContain("short-secret");
  });

  it("won't keep production's code and keys unencrypted, and lets development", () => {
    expect(() => loadEnv({ ...GOOD, NODE_ENV: "production" })).toThrow(/DATA_KEY: isn't set.*openssl rand/);
    expect(loadEnv({ ...GOOD, NODE_ENV: "production", DATA_KEY: "c".repeat(32) }).DATA_KEY).toHaveLength(32);
    expect(loadEnv(GOOD).DATA_KEY).toBe("");
  });

  it.each(["localhost", "127.0.0.1", "mailpit"])("won't send production's mail to %s, where it would vanish", (host) => {
    expect(() => loadEnv({ ...GOOD, NODE_ENV: "production", SMTP_HOST: host })).toThrow(/SMTP_HOST/);
    expect(() => loadEnv({ ...GOOD, NODE_ENV: "development", SMTP_HOST: host })).not.toThrow();
  });

  it("takes a limit of 0 as off, and refuses one below it", () => {
    expect(loadEnv({ ...GOOD, API_RATE_LIMIT: "0" }).API_RATE_LIMIT).toBe(0);
    expect(() => loadEnv({ ...GOOD, API_RATE_LIMIT: "-1" })).toThrow(/API_RATE_LIMIT/);
  });

  it("lets a bad AI setting turn into its default instead of stopping the app", () => {
    expect(loadEnv({ ...GOOD, AI_RATE_LIMIT: "lots", AI_CONTEXT_CHARS: "5" })).toMatchObject({ AI_RATE_LIMIT: 30, AI_CONTEXT_CHARS: undefined });
  });
});
