/**
 * How much memory, how many processors and how many processes a room's sandbox gets: the server's usual size, or its larger one, where it
 * offers one (SANDBOX_LARGE_MEMORY_MB) and the room's owner picked it in the Ports panel, for work that needs more, like building an Android app.
 */
import type { SandboxSize, SandboxStatus } from "@codechatter/contracts";

import type { Env } from "./env.js";

export type RoomSize = { memoryMb: number; cpus: number; pids: number };
type Settings = Pick<Env, "SANDBOX_MEMORY_MB" | "SANDBOX_CPUS" | "SANDBOX_PIDS" | "SANDBOX_LARGE_MEMORY_MB" | "SANDBOX_LARGE_CPUS" | "SANDBOX_LARGE_PIDS">;

export function usualSize(env: Settings): RoomSize {
  return { memoryMb: env.SANDBOX_MEMORY_MB, cpus: env.SANDBOX_CPUS, pids: env.SANDBOX_PIDS };
}

/** Never less of anything than the usual one, and null where it wouldn't be larger. */
export function largeSize(env: Settings): RoomSize | null {
  const usual = usualSize(env);
  if (!env.SANDBOX_LARGE_MEMORY_MB || env.SANDBOX_LARGE_MEMORY_MB <= usual.memoryMb) return null;
  return {
    memoryMb: env.SANDBOX_LARGE_MEMORY_MB,
    cpus: Math.max(usual.cpus, env.SANDBOX_LARGE_CPUS ?? 0),
    pids: Math.max(usual.pids, env.SANDBOX_LARGE_PIDS),
  };
}

export function sizeOf(env: Settings, pick: SandboxSize): RoomSize {
  return (pick === "large" && largeSize(env)) || usualSize(env);
}

/**
 * For programs that count the server's processors, which is all a container shows them, and start that much work at once: 22 compilers in a room with one
 * processor are slower than one, and take 22 times the memory. Node, Java, Rust and .NET read the room's share themselves. A program, or the room's .env,
 * can still say otherwise.
 */
export function shareEnv(cpus: number): string[] {
  const share = Math.max(1, Math.ceil(cpus));
  return [
    // `nproc` answers with it, so `make -j$(nproc)` does too, and it's read by the maths under numpy, pandas and PyTorch.
    `OMP_NUM_THREADS=${share}`,
    `PYTHON_CPU_COUNT=${share}`,
    `PYTEST_XDIST_AUTO_NUM_WORKERS=${share}`,
    `CMAKE_BUILD_PARALLEL_LEVEL=${share}`,
    // Two at least, as Go does by itself from 1.25: one is waiting while another works. Gems are fetched by the same workers that compile them.
    `GOMAXPROCS=${Math.max(2, share)}`,
    `BUNDLE_JOBS=${share + 1}`,
  ];
}

/** For the Ports panel: the room's pick, and what this server's sizes are. */
export function sizeInfo(env: Settings, pick: SandboxSize): NonNullable<SandboxStatus["size"]> {
  const shown = ({ memoryMb, cpus }: RoomSize) => ({ memoryMb, cpus });
  const large = largeSize(env);
  return { choice: large ? pick : "usual", usual: shown(usualSize(env)), large: large && shown(large) };
}

/** Part of a container's shape (its label), so one made in another size is made again when it next starts. */
export function sizeShape({ memoryMb, cpus, pids }: RoomSize): string {
  return `${memoryMb}m-${cpus}c-${pids}p`;
}
