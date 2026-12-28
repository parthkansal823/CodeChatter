import type Docker from "dockerode";

import type { DatabaseKind } from "@codechatter/contracts";

import type { Env } from "./env.js";
import type { RoomSize } from "./room-size.js";
import type { ContainerStats } from "./sandbox.js";
import { parseCidr, toIp } from "./subnets.js";

/**
 * What runs the containers a room's own code can be in: its sandbox, its databases (SQL can start programs) and the ones hidden tests and "When did it
 * break?" run in. By default Docker's own runtime, runc, where they share the host's kernel. With SANDBOX_RUNTIME, another one: gVisor's "runsc" answers
 * their system calls itself, so a bug in the host's kernel is out of their reach (docs/security.md). On Kubernetes the setting is a RuntimeClass.
 *
 * A container with a kernel of its own differs in three ways, all handled here:
 * - Docker's process limit counts the runtime's own threads, and hitting it ends the whole container. So the room's limit is the kernel's own (`nproc`,
 *   which is per container there; on a shared kernel it would be per user, for every room at once), and Docker's is only a wide outer wall.
 * - Docker answers names ("postgres", "egress") on 127.0.0.11 inside the container, which a kernel of its own can't reach. So the room's services have
 *   fixed addresses, written in the sandbox's hosts file.
 * - Docker's process count is of those threads too, so the runner asks inside (sandbox.ts).
 */
type RuntimeEnv = Pick<Env, "SANDBOX_RUNTIME">;

/** gVisor's names, and Kata Containers'. Others (runc, crun, nvidia) share the host's kernel, and nothing may claim or assume otherwise. */
export const hasOwnKernel = (env: RuntimeEnv) => /runsc|gvisor|kata/i.test(env.SANDBOX_RUNTIME);

/** The runtime and process limit of a container that may run a room's code. */
export function runtimeLimits(env: RuntimeEnv, processes: number): Pick<Docker.HostConfig, "Runtime" | "PidsLimit" | "Ulimits"> {
  const runtime = env.SANDBOX_RUNTIME && { Runtime: env.SANDBOX_RUNTIME };
  if (!hasOwnKernel(env)) return { ...runtime, PidsLimit: processes };
  // gVisor takes two to three threads of the host's for each process, and some of its own.
  return { ...runtime, PidsLimit: processes * 4 + 64, Ulimits: [{ Name: "nproc", Soft: processes, Hard: processes }] };
}

/** Part of a container's shape label: one made for another runtime is made again. */
export const runtimeShape = (env: RuntimeEnv) => (env.SANDBOX_RUNTIME && env.SANDBOX_RUNTIME !== "runc" ? `runtime-${env.SANDBOX_RUNTIME}` : "");

/** A service's place in the room's block of addresses: at the top, as Docker hands out the others from the bottom. */
const PLACES: Record<DatabaseKind | "egress", number> = { postgres: 50, mysql: 51, mariadb: 52, mongo: 53, redis: 54, egress: 60 };
export type RoomService = keyof typeof PLACES;

/** Where a room's service is on its network (`subnet`, its /26). */
export function serviceAddress(subnet: string, service: RoomService): string {
  const range = parseCidr(subnet);
  if (!range || range.size <= PLACES[service]) throw new Error(`No address for ${service} in ${subnet}`);
  return toIp(range.start + PLACES[service]);
}

/**
 * A service's end of the room's network: its fixed address, and a hardware address made from it. Docker gives a container another hardware
 * address each time it starts, and gVisor goes on sending to the one it knew, so a sandbox couldn't reach a database that was stopped and started
 * for some 20 seconds.
 */
export function servicePlace(subnet: string, service: RoomService): { IPAMConfig: { IPv4Address: string }; MacAddress: string } {
  const address = serviceAddress(subnet, service);
  const parts = address.split(".").map((part) => Number(part).toString(16).padStart(2, "0"));
  return { IPAMConfig: { IPv4Address: address }, MacAddress: ["02", "42", ...parts].join(":") };
}

/** The sandbox's hosts file: every service it could have, whether or not it's up. */
export const serviceHosts = (subnet: string): string[] => (Object.keys(PLACES) as RoomService[]).map((service) => `${service}:${serviceAddress(subnet, service)}`);

/** Why containers can't be made with SANDBOX_RUNTIME on this Docker, or null when they can. */
export function missingRuntime(env: RuntimeEnv, known: string[]): string | null {
  if (!env.SANDBOX_RUNTIME || known.includes(env.SANDBOX_RUNTIME)) return null;
  return `This server runs sandboxes with "${env.SANDBOX_RUNTIME}" (SANDBOX_RUNTIME), which its Docker doesn't have. Whoever runs the server can install it: see "gVisor" in docs/deploy.md.`;
}

/** Docker refusing a runtime it doesn't know, which otherwise reads as a bad request. */
export const isUnknownRuntime = (error: unknown) => /unknown or invalid runtime/i.test((error as Error | undefined)?.message ?? "");

/** The processes and threads in a /proc/loadavg, as "0.00 0.00 0.00 1/62 72" has 62; null for anything else. */
export function processesOf(loadavg: string): number | null {
  const count = /^[\d.]+ [\d.]+ [\d.]+ \d+\/(\d+) /m.exec(loadavg)?.[1];
  return count === undefined ? null : Number(count);
}

/** What a kernel of its own says about a pod's use, where there are no cgroup files to read (kube-sandbox.ts). */
export const OWN_KERNEL_FILES = ["/proc/loadavg", "/proc/meminfo", "/proc/stat"];

export function ownKernelStats(text: string, size: Pick<RoomSize, "memoryMb" | "pids">): ContainerStats {
  const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text)?.[1] ?? 0);
  // Hundredths of a second: user, nice and system.
  const ticks = (/^cpu\s+(\d+) (\d+) (\d+)/m.exec(text) ?? []).slice(1).reduce((sum, n) => sum + Number(n), 0);
  return {
    pids_stats: { current: processesOf(text) ?? undefined, limit: size.pids },
    // CPU time against wall-clock time: one CPU busy is 100%.
    cpu_stats: { cpu_usage: { total_usage: ticks * 1e7 }, system_cpu_usage: Date.now() * 1e6, online_cpus: 1 },
    memory_stats: { usage: Math.max(0, kb("MemTotal") - kb("MemAvailable")) * 1024, limit: size.memoryMb * 1024 * 1024, stats: {} },
  };
}
