import { DATABASE_KINDS } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import { hasOwnKernel, isUnknownRuntime, missingRuntime, ownKernelStats, processesOf, runtimeLimits, runtimeShape, serviceAddress, serviceHosts, servicePlace } from "./runtime.js";

const on = (SANDBOX_RUNTIME: string) => ({ SANDBOX_RUNTIME });

describe("what runs a room's containers", () => {
  it("changes nothing without the setting", () => {
    expect(runtimeLimits(on(""), 256)).toEqual({ PidsLimit: 256 });
    expect(runtimeShape(on(""))).toBe("");
    expect(hasOwnKernel(on(""))).toBe(false);
  });

  it("takes runc by name as Docker's own", () => {
    expect(runtimeLimits(on("runc"), 256)).toEqual({ Runtime: "runc", PidsLimit: 256 });
    expect(runtimeShape(on("runc"))).toBe("");
  });

  it("takes no other runtime for one with a kernel of its own", () => {
    for (const shared of ["crun", "nvidia", "youki"]) {
      expect(hasOwnKernel(on(shared))).toBe(false);
      // On a shared kernel, nproc would count one user's processes in every room.
      expect(runtimeLimits(on(shared), 256)).toEqual({ Runtime: shared, PidsLimit: 256 });
      expect(runtimeShape(on(shared))).toBe(`runtime-${shared}`);
    }
    for (const own of ["runsc", "runsc-debug", "gvisor", "kata", "kata-qemu"]) expect(hasOwnKernel(on(own))).toBe(true);
  });

  it("limits processes inside gVisor, where running out doesn't end the container", () => {
    const limits = runtimeLimits(on("runsc"), 256);
    expect(limits.Runtime).toBe("runsc");
    expect(limits.Ulimits).toEqual([{ Name: "nproc", Soft: 256, Hard: 256 }]);
    // Docker's own limit counts gVisor's threads, up to three for each process: far enough out never to be met first.
    expect(limits.PidsLimit).toBeGreaterThan(256 * 3);
    expect(runtimeShape(on("runsc"))).toBe("runtime-runsc");
  });

  it("says when Docker doesn't have the runtime", () => {
    expect(missingRuntime(on("runsc"), ["runc", "nvidia"])).toContain('"runsc"');
    expect(missingRuntime(on("runsc"), ["runc", "runsc"])).toBeNull();
    expect(missingRuntime(on(""), [])).toBeNull();
    expect(isUnknownRuntime(new Error("(HTTP code 400) bad parameter - unknown or invalid runtime name: runsc "))).toBe(true);
    expect(isUnknownRuntime(new Error("No such image"))).toBe(false);
    expect(isUnknownRuntime(undefined)).toBe(false);
  });
});

describe("the room's services at fixed addresses", () => {
  it("puts each in the room's own block, all different", () => {
    const hosts = serviceHosts("10.213.0.64/26");
    expect(hosts).toContain("postgres:10.213.0.114");
    expect(hosts).toContain("egress:10.213.0.124");
    expect(hosts).toHaveLength(DATABASE_KINDS.length + 1);
    expect(new Set(hosts.map((host) => host.split(":")[1])).size).toBe(hosts.length);
  });

  it("gives a service the same hardware address each time it starts, another one than its neighbours'", () => {
    expect(servicePlace("10.213.0.64/26", "postgres")).toEqual({ IPAMConfig: { IPv4Address: "10.213.0.114" }, MacAddress: "02:42:0a:d5:00:72" });
    expect(servicePlace("10.213.0.64/26", "egress").MacAddress).toBe("02:42:0a:d5:00:7c");
  });

  it("refuses a block without room for them", () => {
    expect(() => serviceAddress("10.213.0.0/28", "postgres")).toThrow();
    expect(() => serviceAddress("fd00::/64", "postgres")).toThrow();
  });
});

describe("a sandbox's use, from its own kernel", () => {
  const files = `0.00 0.00 0.00 1/62 72
MemTotal:         786432 kB
MemFree:          700000 kB
MemAvailable:     684032 kB
cpu  64 0 24 10802 0 0 0 0 0 0
cpu0 22 0 3 491 0 0 0 0 0 0
`;

  it("reads the processes, memory and CPU", () => {
    const stats = ownKernelStats(files, { SANDBOX_PIDS: 256, SANDBOX_MEMORY_MB: 768 });
    expect(stats.pids_stats).toEqual({ current: 62, limit: 256 });
    expect(stats.memory_stats).toEqual({ usage: 100 * 1024 * 1024, limit: 768 * 1024 * 1024, stats: {} });
    expect(stats.cpu_stats?.cpu_usage?.total_usage).toBe(0.88e9);
  });

  it("knows no number from an answer that isn't one", () => {
    expect(processesOf("0.00 0.00 0.00 1/62 72\n")).toBe(62);
    expect(processesOf("cat: /proc/loadavg: No such file or directory")).toBeNull();
    expect(ownKernelStats("", { SANDBOX_PIDS: 256, SANDBOX_MEMORY_MB: 768 }).pids_stats?.current).toBeUndefined();
  });
});
