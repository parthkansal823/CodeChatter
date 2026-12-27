/**
 * An organisation's own AI account (Settings, AI account): the provider, the model and the key its rooms use in place of the server's, so its code goes to
 * a provider it chose and its use is on its own bill. The key is written and never read back: a page is only shown its last few characters.
 */
import { z } from "zod";

export const ORG_AI_PROVIDERS = ["anthropic", "openai", "compatible"] as const;
export type OrgAiProvider = (typeof ORG_AI_PROVIDERS)[number];

export const ORG_AI_PROVIDER_NAMES: Record<OrgAiProvider, string> = { anthropic: "Anthropic", openai: "OpenAI", compatible: "Another provider" };

const model = z.string().trim().min(1, "Say which model to use.").max(120, "That model's name is too long.").regex(/^[^\s\p{Cc}]+$/u, "A model's name has no spaces.");
const address = z
  .string()
  .trim()
  .max(500, "That address is too long.")
  .pipe(z.url({ protocol: /^https?$/, error: "Write the whole address, such as https://api.groq.com/openai/v1." }))
  .refine((raw) => {
    // Already refused above, with its own message.
    if (!URL.canParse(raw)) return true;
    const url = new URL(raw);
    return !url.username && !url.password && !url.search && !url.hash;
  }, "Leave the key, and anything after ? or #, out of the address.")
  .transform((raw) => raw.replace(/\/+$/, ""));

export const OrgAiInput = z
  .strictObject({
    provider: z.enum(ORG_AI_PROVIDERS),
    /** Where "compatible" listens: any server with OpenAI's API. The other two have one address. */
    baseUrl: address.nullable(),
    model,
    /** A quicker model for suggestions while typing, or null to use `model`. */
    completeModel: model.nullable(),
    /** Pasted images are sent to the model. */
    vision: z.boolean(),
    /** Left out to keep the one that's saved, which only goes where it already went. */
    key: z.string().trim().min(8, "That key looks too short.").max(400, "That key is too long.").regex(/^[\x21-\x7e]+$/, "A key has no spaces.").optional(),
  })
  .refine((input) => (input.provider === "compatible") === (input.baseUrl !== null), { path: ["baseUrl"], message: "Write the provider's address." });
export type OrgAiInput = z.infer<typeof OrgAiInput>;

/** GET orgs/:orgId/ai. */
export type OrgAiView = {
  /** Null while its rooms use the server's AI. */
  own: (Omit<OrgAiInput, "key"> & { keyHint: string; /** The server can't open the key any more (its secret changed), so it has to be entered again. */ unreadable: boolean; updatedBy: string | null; updatedAt: string }) | null;
  /** What its rooms use otherwise. */
  server: { configured: boolean; provider: string; model: string | null };
};

/** POST orgs/:orgId/ai/test: one short question to the model. */
export type OrgAiTest = { ok: boolean; message: string; ms: number };

/** The end of a key, to tell one from another: never enough to use, and nothing of a short one. */
export const keyHint = (key: string): string => (key.length >= 16 ? key.slice(-4) : "");

/** Whether a saved key may be used with these settings without being entered again: only when it goes to the same place. */
export const sameDestination = (a: Pick<OrgAiInput, "provider" | "baseUrl">, b: Pick<OrgAiInput, "provider" | "baseUrl">): boolean => a.provider === b.provider && a.baseUrl === b.baseUrl;
