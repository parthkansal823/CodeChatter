import { z } from "zod";

const production = process.env.NODE_ENV === "production";

/** Compose passes a setting that isn't set as an empty one. */
const emptyIsUnset = (value: unknown) => (value === "" ? undefined : value);

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  RUNNER_PORT: z.coerce.number().int().positive().default(4200),
  /** Private Prometheus scrapes use this bearer token; unset is loopback-only outside production. */
  METRICS_TOKEN: z.string().trim().optional().default(""),
  /** Only the API talks to the runner: localhost in dev, the private network in production. */
  RUNNER_HOST: z.string().default(production ? "0.0.0.0" : "127.0.0.1"),
  /** Shared by api, collab and runner to sign service tokens. */
  SERVICE_SECRET: z.string().min(32, "SERVICE_SECRET must be at least 32 characters"),
  /** Where the runner joins room documents as a peer (Hocuspocus, not through Caddy). */
  COLLAB_INTERNAL_URL: z.string().startsWith("ws").default("ws://127.0.0.1:4100"),
  /** The API, not through Caddy: calls to the AI from code in a sandbox, rooms' binary files, and sandbox hours. */
  API_INTERNAL_URL: z.string().startsWith("http").default("http://127.0.0.1:4000"),
  SANDBOX_IMAGE: z.string().default("codechatter-sandbox:dev"),
  /**
   * Development only: the repo's sandbox/image folder, whose automation scripts are mounted over the image's (dev-scripts.ts), so changing them
   * needs no image build. Relative to the runner's folder; "off" for the image's own. Never used in production.
   */
  SANDBOX_DEV_SCRIPTS: z.string().default(production ? "off" : "../../sandbox/image"),
  /**
   * The base and full images a room's owner can pick between (Ports panel), when both are
   * set; a room that hasn't picked runs SANDBOX_IMAGE.
   */
  SANDBOX_IMAGE_BASE: z.string().optional(),
  SANDBOX_IMAGE_FULL: z.string().optional(),
  /**
   * Separates sandboxes of different deployments on one Docker host (dev and a
   * local production test, or staging and prod): in container names, volume
   * names and labels. Each runner only manages its own namespace.
   */
  SANDBOX_NAMESPACE: z.string().regex(/^[a-z0-9-]{1,20}$/).default(production ? "prod" : "dev"),
  SANDBOX_MEMORY_MB: z.coerce.number().int().min(128).default(768),
  SANDBOX_CPUS: z.coerce.number().positive().default(1),
  SANDBOX_PIDS: z.coerce.number().int().min(32).default(256),
  /**
   * A larger size a room's owner can pick in the Ports panel, for work that needs it, like building Android apps (1536 or more). Empty: every room
   * is the usual size. Its processors and processes are never fewer than the usual size's.
   */
  SANDBOX_LARGE_MEMORY_MB: z.preprocess(emptyIsUnset, z.coerce.number().int().min(128).optional()),
  SANDBOX_LARGE_CPUS: z.preprocess(emptyIsUnset, z.coerce.number().positive().optional()),
  SANDBOX_LARGE_PIDS: z.preprocess(emptyIsUnset, z.coerce.number().int().min(32).default(512)),
  /**
   * What runs the containers a room's code can be in (runtime.ts): empty for Docker's own,
   * or "runsc" for gVisor, once Docker has it. On Kubernetes, a RuntimeClass.
   */
  SANDBOX_RUNTIME: z
    .string()
    .trim()
    .regex(/^([a-zA-Z0-9][\w.-]*)?$/, "SANDBOX_RUNTIME must be a runtime's name, like runsc")
    .default(""),
  /**
   * Each room's private network is a /26 of this range (1,024 rooms in a /16). Room
   * networks have no address on the host, so the range only has to stay clear of other
   * Docker networks.
   */
  SANDBOX_SUBNET: z
    .string()
    .regex(/^(\d{1,3}\.){3}\d{1,3}\/(8|9|1\d|2[0-6])$/, "SANDBOX_SUBNET must be an IPv4 range of /26 or larger, like 10.213.0.0/16")
    .default("10.213.0.0/16"),
  /**
   * Where rooms run: "docker" (one container per room, the light default for
   * development) or "kubernetes" (a namespace per room; kube-sandbox.ts), using
   * KUBE_CONTEXT, or the kubeconfig's current context, or the cluster the
   * runner runs in.
   */
  RUNNER_DRIVER: z.enum(["docker", "kubernetes"]).default("docker"),
  KUBE_CONTEXT: z.string().optional(),
  /**
   * The size of each of a room's two volumes: its files, and its home folder with what it installs.
   * On Docker they share twice this (disk-limit.ts).
   */
  SANDBOX_STORAGE_GB: z.coerce.number().positive().default(5),
  /**
   * Docker: a folder on the disk Docker keeps volumes on, and how much of that disk is kept free.
   * Under it no sandbox starts, and whoever is filling it stops. Unset: nobody looks.
   */
  SANDBOX_DISK_PATH: z.string().optional(),
  SANDBOX_DISK_RESERVE_GB: z.coerce.number().positive().default(3),
  /** Kubernetes: those volumes' storage class (the cluster's default if unset). */
  SANDBOX_STORAGE_CLASS: z.string().optional(),
  /**
   * Kubernetes: when a pod looks for a newer sandbox image. "Always" (the default) picks up
   * `pnpm sandbox:build` at the next start, as the tag stays the same; "IfNotPresent" suits a
   * pinned version from a registry.
   */
  SANDBOX_IMAGE_PULL: z.enum(["Always", "IfNotPresent"]).default("Always"),
  /** Kubernetes: the size of each one-click database's volume claim. */
  DATABASE_STORAGE_GB: z.coerce.number().int().min(1).default(2),
  /** Stop a room's container after this long with no run and no open terminal. */
  SANDBOX_IDLE_MINUTES: z.coerce.number().positive().default(15),
  RUN_TIMEOUT_MINUTES: z.coerce.number().positive().default(30),
});
export type Env = z.infer<typeof Env>;

export function loadEnv(): Env {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n")}`);
  }
  return parsed.data;
}
