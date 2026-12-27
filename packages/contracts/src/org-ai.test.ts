import { describe, expect, it } from "vitest";

import { keyHint, OrgAiInput, sameDestination } from "./org-ai.js";

const input = { provider: "anthropic", baseUrl: null, model: "claude-sonnet-5", completeModel: null, vision: true };
const mistake = (value: object) => OrgAiInput.safeParse({ ...input, ...value }).error?.issues[0]?.message;

describe("an organisation's own AI", () => {
  it("takes a provider, a model and a key, or no key to keep the saved one", () => {
    expect(OrgAiInput.parse({ ...input, key: " sk-ant-0123456789 " }).key).toBe("sk-ant-0123456789");
    expect(OrgAiInput.parse(input).key).toBeUndefined();
    expect(mistake({ model: "" })).toMatch(/which model/);
    expect(mistake({ model: "two words" })).toMatch(/no spaces/);
    expect(mistake({ key: "sk 0123456789" })).toMatch(/no spaces/);
  });

  it("needs an address for another provider, and only for that", () => {
    const other = { provider: "compatible", baseUrl: "https://api.groq.com/openai/v1/" };
    expect(OrgAiInput.parse({ ...input, ...other }).baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(mistake({ provider: "compatible" })).toBe("Write the provider's address.");
    expect(mistake({ baseUrl: "https://elsewhere.example" })).toBe("Write the provider's address.");
    for (const baseUrl of ["api.groq.com", "ftp://x.example", "javascript:alert(1)"]) expect(mistake({ ...other, baseUrl })).toMatch(/whole address/);
    for (const baseUrl of ["https://me:secret@x.example", "https://x.example/v1?key=abc", "https://x.example/#a"]) expect(mistake({ ...other, baseUrl })).toMatch(/out of the address/);
  });

  it("shows only the end of a long key", () => {
    expect(keyHint("sk-ant-api03-abcdefgh1234")).toBe("1234");
    expect(keyHint("short-key")).toBe("");
  });

  it("keeps a saved key for the address it was given for", () => {
    const groq = { provider: "compatible" as const, baseUrl: "https://api.groq.com/openai/v1" };
    expect(sameDestination(groq, { ...groq })).toBe(true);
    expect(sameDestination(groq, { ...groq, baseUrl: "https://evil.example/v1" })).toBe(false);
    expect(sameDestination(groq, { provider: "openai", baseUrl: null })).toBe(false);
  });
});
