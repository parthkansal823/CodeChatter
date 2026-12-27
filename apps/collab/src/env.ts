import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  EXTRA_ORIGINS: z.string().optional().default(""),
  COLLAB_PORT: z.coerce.number().int().positive().default(4100),
  /** Private Prometheus scrape credential; production requires it, development may use loopback without it. */
  METRICS_TOKEN: z.string().trim().optional().default(""),
  DATABASE_URL: z.string().startsWith("postgres"),
  VALKEY_URL: z.string().startsWith("redis"),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Seals the code and chat in the database (packages/db vault.ts); the same as the API's. Production doesn't start without it. */
  DATA_KEY: z.string().trim().optional().default(""),
  /** Verifies the runner's service tokens (shared with api and runner). */
  SERVICE_SECRET: z.string().min(32),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === "production" && !env.DATA_KEY) ctx.addIssue({ code: "custom", path: ["DATA_KEY"], message: "isn't set. It encrypts the code, chat and keys in the database. Make one with: openssl rand -hex 32" });
});
export type Env = z.infer<typeof Env>;

export function loadEnv(): Env {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  return parsed.data;
}
