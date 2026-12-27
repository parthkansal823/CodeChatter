/**
 * How much disk a room may fill, and how much the server keeps free, on Docker (on Kubernetes its
 * volumes have a size). Docker's volumes have none, so the runner looks: at each room that's up,
 * and, more often, at the disk itself. A room over its limit stops, and starts again only to be
 * cleaned up: a terminal where files can be deleted and nothing can be written.
 */
import { statfs } from "node:fs/promises";
import { PassThrough } from "node:stream";

import { log, messageOf } from "./log.js";
import type { ContainerStats, RoomSandbox } from "./sandbox.js";

/** Between two looks at one room, and more for a room whose files take long to count. */
const LOOK_EVERY_MS = 20_000;
const SHARE_OF_TIME = 20;
/** A room that was over its limit is cleaned up once it's this far under it, so it doesn't go straight back. */
const CLEAN = 0.9;
/** The disk counts as roomy again a little above what's kept free: a fifth of that, and half a GB at most. */
const roomyFrom = (reserveMb: number) => reserveMb + Math.min(reserveMb / 5, 512);
/** Someone writing less than this in a second isn't who's filling the disk. */
const WRITING_BYTES = 4 * 1024 * 1024;

const gb = (mb: number) => `${(mb / 1024).toFixed(mb < 10_240 && mb % 1024 ? 1 : 0)} GB`;

/** What a room that's over its limit is told, wherever it tries to start something. */
export const roomFull = (usedMb: number, limitMb: number) =>
  `This room's files and what it has installed take ${gb(usedMb)}, and a room may take ${gb(limitMb)}. Open a terminal and delete what isn't needed: nothing else starts until it's under ${gb(limitMb * CLEAN)}.`;

/** What a room that was filling the server's disk is told, while still under its own limit. */
export const ROOM_FILLING = "The server's disk is nearly full, and this room was writing to it, so its sandbox stopped. A terminal opens to delete what isn't needed, and the rest starts again once the server has room.";

export const SERVER_FULL = "The server's disk is nearly full, so nothing can start for now. Tell whoever runs this CodeChatter.";

/**
 * For a terminal opened to clean up: what's above its prompt (terminal.ts), and an interactive bash
 * told again to ignore the signal, which it otherwise ends on however it was started (see readOnly).
 */
export const cleaningEnv = (why: string) => [`CC_NOTICE=${cleaningNotice(why)}`, "PROMPT_COMMAND=trap '' XFSZ"];

const cleaningNotice = (why: string) =>
  `${why}\n\nFiles can be deleted here, not written ("File too large"). What's biggest:\n  du -xhd1 /workspace ~ 2>/dev/null | sort -rh | head\nOnce there's room, the sandbox restarts by itself and this terminal closes.\n`;

/**
 * For a command in a room that's being cleaned up: it, and all it starts, can't make a file any
 * bigger. The signal is ignored, so a write fails with a message rather than ending the shell.
 */
export const readOnly = (cmd: string[]) => ["sh", "-c", 'trap "" XFSZ; ulimit -f 0; exec "$@"', "sh", ...cmd];

/** What the room's two volumes take, in MB, or null when that can't be told. */
export async function diskUse(sandbox: Pick<RoomSandbox, "exec">, timeoutMs = 60_000): Promise<number | null> {
  try {
    const handle = await sandbox.exec(["timeout", String(Math.round(timeoutMs / 1000)), "nice", "-n", "19", "du", "-sxm", "/workspace", "/home/ccuser"], { tty: false, stdin: false, whileFull: true });
    let out = "";
    const stdout = new PassThrough().on("data", (chunk: Buffer) => (out += chunk.toString()));
    handle.demux(stdout, new PassThrough().resume());
    await new Promise((resolve) => handle.stream.on("end", resolve).on("close", resolve).on("error", resolve));
    return usedMb(out);
  } catch {
    return null; // It stopped meanwhile, or is out of processes.
  }
}

/** du's answer: a line for each volume. Folders it can't open aren't in it, so it's still one when du complains. */
export function usedMb(du: string): number | null {
  const sizes = [...du.matchAll(/^(\d+)\t\//gm)].map((match) => Number(match[1]));
  return sizes.length === 2 ? sizes[0]! + sizes[1]! : null;
}

/** What a container has written to the disk since it started. */
export const writtenBytes = (stats: Pick<ContainerStats, "blkio_stats"> | null): number | null =>
  stats?.blkio_stats?.io_service_bytes_recursive?.reduce((sum, one) => sum + (one.op.toLowerCase() === "write" ? one.value : 0), 0) ?? null;

/** One room's disk use, looked at now and then. */
export class RoomDisk {
  used: number | null = null;
  private nextAt = 0;
  private looking = false;

  constructor(
    readonly limitMb: number,
    private readonly measure: () => Promise<number | null>,
  ) {}

  /** "full" when a room has gone over its limit, "cleaned" when one that had is well under it again. */
  async look(full: boolean, clock: () => number = Date.now): Promise<"full" | "cleaned" | null> {
    const began = clock();
    if (this.looking || began < this.nextAt) return null;
    this.looking = true;
    try {
      const used = await this.measure();
      this.nextAt = clock() + Math.max(LOOK_EVERY_MS, (clock() - began) * SHARE_OF_TIME);
      if (used === null) return null;
      this.used = used;
      if (full) return used <= this.limitMb * CLEAN ? "cleaned" : null;
      return used > this.limitMb ? "full" : null;
    } finally {
      this.looking = false;
    }
  }

  /** Look again at the next chance. */
  soon(): void {
    this.nextAt = 0;
  }
}

/** Something of a room's that can write to the disk: its sandbox, a database, a container for tests. */
export type Writer = { name: string; writtenBytes: () => Promise<number | null>; stop: () => Promise<void> };

/** The disk Docker keeps rooms on: under what's kept free, nothing starts, and whoever is filling it stops. */
export class ServerDisk {
  low = false;
  freeMb: number | null = null;
  private relieving = false;
  private failed = false;

  constructor(
    private readonly reserveMb: number,
    private readonly free: () => Promise<number>,
    private readonly writers: () => Promise<Writer[]>,
    private readonly wait: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** The disk with this folder on it. */
  static freeAt(path: string): () => Promise<number> {
    return async () => {
      const disk = await statfs(path);
      return (disk.bavail * disk.bsize) / 1048576;
    };
  }

  async look(): Promise<void> {
    try {
      this.freeMb = await this.free();
      this.failed = false;
    } catch (error) {
      if (!this.failed) log.error("the server's disk can't be looked at (SANDBOX_DISK_PATH)", error);
      this.failed = true;
      this.freeMb = null;
      this.low = false;
      return;
    }
    const low = this.freeMb < (this.low ? roomyFrom(this.reserveMb) : this.reserveMb);
    if (low !== this.low) log.warn(low ? `the server's disk is nearly full (${gb(this.freeMb)} left, ${gb(this.reserveMb)} is kept free): no sandbox starts` : `the server's disk has room again (${gb(this.freeMb)} left)`);
    this.low = low;
    if (low) await this.relieve();
  }

  /** Stops whoever is writing most right now. Someone who isn't writing isn't the trouble, however much they have. */
  private async relieve(): Promise<void> {
    if (this.relieving) return;
    this.relieving = true;
    try {
      const writers = await this.writers();
      const before = await Promise.all(writers.map((one) => one.writtenBytes()));
      await this.wait(1_000);
      const after = await Promise.all(writers.map((one) => one.writtenBytes()));
      const most = writers
        .map((writer, i) => ({ writer, bytes: (after[i] ?? 0) - (before[i] ?? after[i] ?? 0) }))
        .sort((a, b) => b.bytes - a.bytes)[0];
      if (!most || most.bytes < WRITING_BYTES) return;
      log.warn(`${most.writer.name} wrote ${Math.round(most.bytes / 1048576)} MB in a second with the disk nearly full: stopping it`);
      await most.writer.stop();
    } catch (error) {
      log.warn(`looking for what fills the disk: ${messageOf(error)}`);
    } finally {
      this.relieving = false;
    }
  }
}
