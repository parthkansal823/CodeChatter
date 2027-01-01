import { describe, expect, it } from "vitest";

import { largeSize, shareEnv, sizeInfo, sizeOf, sizeShape, usualSize } from "./room-size.js";

const server = { SANDBOX_MEMORY_MB: 768, SANDBOX_CPUS: 1, SANDBOX_PIDS: 256, SANDBOX_LARGE_MEMORY_MB: undefined, SANDBOX_LARGE_CPUS: undefined, SANDBOX_LARGE_PIDS: 512 };
const offering = { ...server, SANDBOX_LARGE_MEMORY_MB: 3072, SANDBOX_LARGE_CPUS: 2 };

describe("a room's size", () => {
  it("is the usual one, whatever the room asks for, where the server offers no other", () => {
    expect(largeSize(server)).toBeNull();
    expect(sizeOf(server, "large")).toEqual({ memoryMb: 768, cpus: 1, pids: 256 });
    expect(sizeInfo(server, "large")).toEqual({ choice: "usual", usual: { memoryMb: 768, cpus: 1 }, large: null });
  });

  it("is the larger one for a room whose owner picked it", () => {
    expect(sizeOf(offering, "large")).toEqual({ memoryMb: 3072, cpus: 2, pids: 512 });
    expect(sizeOf(offering, "usual")).toEqual(usualSize(offering));
    expect(sizeInfo(offering, "large")).toEqual({ choice: "large", usual: { memoryMb: 768, cpus: 1 }, large: { memoryMb: 3072, cpus: 2 } });
  });

  it("never gets less of anything by being large", () => {
    expect(largeSize({ ...offering, SANDBOX_CPUS: 4, SANDBOX_PIDS: 1024 })).toEqual({ memoryMb: 3072, cpus: 4, pids: 1024 });
    expect(largeSize({ ...offering, SANDBOX_LARGE_CPUS: undefined })).toEqual({ memoryMb: 3072, cpus: 1, pids: 512 });
  });

  it("isn't offered where it wouldn't be larger", () => {
    expect(largeSize({ ...offering, SANDBOX_MEMORY_MB: 3072 })).toBeNull();
    expect(largeSize({ ...offering, SANDBOX_MEMORY_MB: 4096 })).toBeNull();
  });

  it("is told to programs that would count the server's processors, as whole ones and never none", () => {
    const told = (cpus: number) => Object.fromEntries(shareEnv(cpus).map((line) => line.split("=")));
    expect(told(1)).toMatchObject({ OMP_NUM_THREADS: "1", PYTHON_CPU_COUNT: "1", GOMAXPROCS: "2", BUNDLE_JOBS: "2" });
    expect(told(0.5).OMP_NUM_THREADS).toBe("1");
    expect(told(2.5)).toMatchObject({ OMP_NUM_THREADS: "3", CMAKE_BUILD_PARALLEL_LEVEL: "3", GOMAXPROCS: "3", BUNDLE_JOBS: "4" });
  });

  it("changes a container's shape, in letters a Kubernetes label may have", () => {
    expect(sizeShape(sizeOf(offering, "large"))).not.toBe(sizeShape(sizeOf(offering, "usual")));
    expect(sizeShape({ memoryMb: 768, cpus: 0.5, pids: 256 })).toMatch(/^[a-zA-Z0-9][\w.-]*[a-zA-Z0-9]$/);
  });
});
