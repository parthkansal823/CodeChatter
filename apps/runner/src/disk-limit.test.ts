import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";

import { diskUse, readOnly, RoomDisk, roomFull, ServerDisk, usedMb, writtenBytes, type Writer } from "./disk-limit.js";

describe("what a room takes on the disk", () => {
  it("adds up its two volumes, also when du couldn't open every folder", () => {
    expect(usedMb("120\t/workspace\n1400\t/home/ccuser\n")).toBe(1520);
    expect(usedMb("du: cannot read directory '/workspace/x': Permission denied\n120\t/workspace\n1400\t/home/ccuser\n")).toBe(1520);
  });

  it("isn't known from half an answer: a count that ran out of time isn't a small room", () => {
    expect(usedMb("120\t/workspace\n")).toBeNull();
    expect(usedMb("")).toBeNull();
  });

  it("isn't known when the sandbox can't be asked", async () => {
    expect(await diskUse({ exec: () => Promise.reject(new Error("no more processes")) })).toBeNull();
    const stream = Readable.from([]);
    const cut = { stream: stream as never, demux: () => void stream.resume(), resize: async () => {}, exitCode: async () => 137 };
    expect(await diskUse({ exec: async () => cut })).toBeNull();
  });
});

describe("a room's limit", () => {
  /** A clock that goes on by what each count is said to take. */
  function room(limitMb: number, takesMs = 100) {
    let now = 1_000_000;
    let used: number | null = 0;
    let counts = 0;
    const disk = new RoomDisk(limitMb, async () => {
      counts += 1;
      now += takesMs;
      return used;
    });
    return { disk, look: (full: boolean) => disk.look(full, () => now), wait: (ms: number) => (now += ms), uses: (mb: number | null) => (used = mb), counts: () => counts };
  }

  it("says when a room goes over, and when it's well under again, not just under", async () => {
    const { look, wait, uses, disk } = room(1000);
    uses(1000);
    expect(await look(false)).toBeNull();
    wait(20_000);
    uses(1001);
    expect(await look(false)).toBe("full");
    expect(disk.used).toBe(1001);
    wait(20_000);
    uses(990);
    expect(await look(true)).toBeNull();
    wait(20_000);
    uses(900);
    expect(await look(true)).toBe("cleaned");
  });

  it("waits between counts, longer for a room that takes long to count, unless told to look soon", async () => {
    const quick = room(1000);
    await quick.look(false);
    quick.wait(19_000);
    await quick.look(false);
    expect(quick.counts()).toBe(1);
    quick.wait(1_000);
    await quick.look(false);
    expect(quick.counts()).toBe(2);
    quick.disk.soon();
    await quick.look(false);
    expect(quick.counts()).toBe(3);

    const slow = room(1000, 10_000);
    await slow.look(false);
    slow.wait(100_000);
    await slow.look(false);
    expect(slow.counts()).toBe(1);
    slow.wait(100_000);
    await slow.look(false);
    expect(slow.counts()).toBe(2);
  });

  it("keeps what it knew when a count fails, and stops nobody for it", async () => {
    const { look, wait, uses, disk } = room(1000);
    uses(400);
    await look(false);
    wait(20_000);
    uses(null);
    expect(await look(false)).toBeNull();
    expect(await look(true)).toBeNull();
    expect(disk.used).toBe(400);
  });

  it("says how much is too much in GB", () => {
    expect(roomFull(10_752, 10_240)).toContain("take 11 GB, and a room may take 10 GB");
    expect(roomFull(1_536, 1_024)).toContain("take 1.5 GB, and a room may take 1 GB");
  });
});

describe("a room being cleaned up", () => {
  const sh = (script: string) => spawnSync(readOnly(["sh", "-c", script])[0]!, readOnly(["sh", "-c", script]).slice(1), { cwd: tmpdir(), encoding: "utf8" });

  // Git Bash's ulimit doesn't limit files, so this is Linux's to show (and test/disk-limit.e2e.mjs, in a sandbox).
  it.runIf(process.platform === "linux")("can delete, not write, and a shell that tries goes on", () => {
    const { stdout, stderr } = sh('d=$(mktemp -d); echo hello > "$d/file" || echo refused; rm -r "$d" && echo deleted');
    expect(stdout).toBe("refused\ndeleted\n");
    // What it's called depends on the shell: bash says the file is too large, Ubuntu's dash "I/O error".
    expect(stderr).toMatch(/File too large|I\/O error/i);
  });

  it("passes the command on as it was", () => {
    expect(readOnly(["tmux", "a b", '"$1"'])).toEqual(["sh", "-c", 'trap "" XFSZ; ulimit -f 0; exec "$@"', "sh", "tmux", "a b", '"$1"']);
  });
});

describe("the server's disk", () => {
  const MB = 1024 * 1024;
  /** Rooms that write so many MB a second, and who was stopped. */
  function server(free: number | Error, writes: Record<string, number | null>) {
    const stopped: string[] = [];
    let seconds = 0;
    const state = { free };
    const writers = Object.entries(writes).map(([name, mb]): Writer => ({ name, writtenBytes: async () => (mb === null ? null : 5_000 * MB + seconds * mb * MB), stop: async () => void stopped.push(name) }));
    const disk = new ServerDisk(3_000, async () => { if (state.free instanceof Error) throw state.free; return state.free; }, async () => writers, async () => (seconds += 1));
    return { disk, stopped, state };
  }

  it("with room on it, nobody is asked anything", async () => {
    const { disk, stopped } = server(3_001, { busy: 500 });
    await disk.look();
    expect(disk.low).toBe(false);
    expect(stopped).toEqual([]);
  });

  it("nearly full, whoever writes most right now stops, not who has written most", async () => {
    const { disk, stopped } = server(2_900, { quiet: 0, some: 20, most: 200, gone: null });
    await disk.look();
    expect(disk.low).toBe(true);
    expect(stopped).toEqual(["most"]);
  });

  it("nearly full with nobody writing, nobody stops", async () => {
    const { disk, stopped } = server(2_900, { quiet: 0, log: 1 });
    await disk.look();
    expect(disk.low).toBe(true);
    expect(stopped).toEqual([]);
  });

  it("counts as roomy again only some way above what's kept free", async () => {
    const { disk, state } = server(2_900, {});
    await disk.look();
    state.free = 3_100;
    await disk.look();
    expect(disk.low).toBe(true);
    state.free = 3_700;
    await disk.look();
    expect(disk.low).toBe(false);
  });

  it("that can't be looked at stops nothing from starting", async () => {
    const { disk, state } = server(2_900, {});
    await disk.look();
    state.free = new Error("ENOENT");
    await disk.look();
    expect(disk).toMatchObject({ low: false, freeMb: null });
  });

  it("is the one a folder is on", async () => {
    expect(await ServerDisk.freeAt(tmpdir())()).toBeGreaterThan(0);
    await expect(ServerDisk.freeAt("/no/such/folder")()).rejects.toThrow();
  });

  it("a container's writes are read from Docker's stats, however it spells them", () => {
    const one = (op: string, value: number) => ({ op, value });
    expect(writtenBytes({ blkio_stats: { io_service_bytes_recursive: [one("Read", 9), one("Write", 5), one("write", 7)] } })).toBe(12);
    expect(writtenBytes({ blkio_stats: { io_service_bytes_recursive: null } })).toBeNull();
    expect(writtenBytes(null)).toBeNull();
  });
});
