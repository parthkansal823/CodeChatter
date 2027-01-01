import type Docker from "dockerode";

import { WHEN_BROKE_LIMITS, type JudgeCase, type JudgeEvent, type SandboxSize, type SandboxStatus, type WhenBrokeEvent, type WhenBrokeRunnerInput } from "@codechatter/contracts";

import { databaseEnv, databasePassword, Databases, ended } from "./databases.js";
import { DockerDatabases } from "./docker-databases.js";
import { GatewayHub } from "./gateway.js";
import { KubeDatabases } from "./kube-databases.js";
import { diskUse, ROOM_FILLING, RoomDisk, roomFull, SERVER_FULL, ServerDisk, writtenBytes, type Writer } from "./disk-limit.js";
import { DocSync } from "./doc-sync.js";
import { Egress, LABEL_UNTIL, type PackageProxy } from "./egress.js";
import { judge } from "./judge.js";
import { JudgeBox } from "./judge-box.js";
import { JAIL, type RunContext } from "./plans.js";
import { KubeEgress } from "./kube-egress.js";
import type { Env } from "./env.js";
import { log, messageOf } from "./log.js";
import { PreviewPorts } from "./preview-ports.js";
import { RunManager } from "./runs.js";
import { KubeSandbox, roomNamespace, type Kube } from "./kube-sandbox.js";
import { DebugHub } from "./debug.js";
import { NotebookKernels } from "./notebooks.js";
import { sendCommits } from "./room-events.js";
import { sizeInfo, sizeOf, usualSize, type RoomSize } from "./room-size.js";
import { askToStart, SandboxHours, sendToApi } from "./sandbox-hours.js";
import { LABEL_MANAGED, LABEL_NAMESPACE, LABEL_ROLE, LABEL_ROOM, listWarm, Sandbox, SandboxUnavailableError, type RoomSandbox } from "./sandbox.js";
import { StoredFiles } from "./stored-files.js";
import { TunnelHub } from "./tunnel.js";
import { WarmIndex } from "./warm-cache.js";
import { VersionBox, type Trial } from "./when-broke-box.js";
import { searchBreak } from "./when-broke-search.js";

/**
 * Everything the runner holds for one room: the container, the live copy of
 * the room's files, the current run and open terminals. Created on first use,
 * closed after SANDBOX_IDLE_MINUTES with no run and no terminal.
 */
export class RoomSession {
  readonly sandbox: RoomSandbox;
  private readonly files: StoredFiles;
  readonly sync: DocSync;
  readonly runs: RunManager;
  readonly notebooks: NotebookKernels;
  readonly tunnels: TunnelHub;
  /** Which of its ports people who can't run code may open (preview-ports.ts). */
  readonly previewPorts: PreviewPorts;
  private readonly gateway: GatewayHub;
  get gatewayChats(): number {
    return this.gateway.chats;
  }
  /** Ports something in the sandbox listens on (reported by the agent). */
  ports: number[] = [];
  terminals = 0;
  /** Editors connected to a language server (lsp.ts): someone is working here. */
  languageServers = 0;
  /** The room's debugger (debug.ts), shared by everyone in it. */
  readonly debugger: DebugHub;
  /** A debug session is on: a paused program counts as work. */
  debugging = false;
  private readonly disk: RoomDisk;
  /** Stopped for filling the server's disk rather than for its own size, so it's over when the server has room. */
  private filling = false;
  private lastCpu: { total: number; system: number } | null = null;
  private lastActive = Date.now();
  private used = false;
  private searching = false;
  private readying: Promise<void> | null = null;

  constructor(
    private readonly docker: Docker,
    readonly roomId: string,
    private readonly env: Env,
    private readonly databases: Databases,
    private readonly kube: Kube | null,
    /** The image this room's sandbox runs now (the owner's pick, or the server's default). */
    private readonly image: () => string = () => env.SANDBOX_IMAGE,
    /** How large it is, the owner's pick too. */
    private readonly size: () => RoomSize = () => usualSize(env),
    /** Whether the server's disk is nearly full. */
    private readonly serverFull: () => boolean = () => false,
  ) {
    const mayStart = async () => {
      // One that's being cleaned up can't write, and may be what frees it.
      if (this.serverFull() && !this.sandbox.full) throw new SandboxUnavailableError(SERVER_FULL);
      await askToStart({ apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }, roomId);
    };
    // Kubernetes takes the room's settings from its Secret (kube-sandbox.ts); Docker gets them with each exec.
    this.sandbox = kube ? new KubeSandbox(kube, roomId, env, image, size, mayStart) : new Sandbox(docker, roomId, env, databaseEnv(databasePassword(env.SERVICE_SECRET, roomId)), image, size, mayStart);
    this.disk = new RoomDisk(env.SANDBOX_STORAGE_GB * 2 * 1024, () => diskUse(this.sandbox));
    this.files = new StoredFiles({ apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }, roomId);
    this.sync = new DocSync(roomId, { collabUrl: env.COLLAB_INTERNAL_URL, secret: env.SERVICE_SECRET, files: this.files, openFolders: () => this.openFolders() });
    this.runs = new RunManager(this.sandbox, env.RUN_TIMEOUT_MINUTES * 60_000);
    this.notebooks = new NotebookKernels(this.sandbox, this.sync.doc, this.sync.synced(60_000).catch(() => {}));
    this.tunnels = new TunnelHub(() => this.sandbox.agent);
    this.previewPorts = new PreviewPorts(this.sandbox);
    this.gateway = new GatewayHub(roomId, { apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }, () => this.sandbox.agent);
    this.debugger = new DebugHub(this);
    this.sandbox.onAgentEvent = (event) => {
      if (event.ev === "ports") {
        this.ports = event.ports;
        this.previewPorts.forget();
      } else if (event.ev === "tcp_connected" || event.ev === "tcp_data" || event.ev === "tcp_closed") this.tunnels.handle(event);
      else if (event.ev === "gw_open" || event.ev === "gw_data" || event.ev === "gw_closed") this.gateway.handle(event);
      else if (event.ev === "git") sendCommits({ apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }, roomId, event);
      else this.sync.applyFromSandbox(event);
    };
    this.sandbox.onAgentClosed = () => {
      this.tunnels.closeAll();
      this.gateway.closeAll();
      this.ports = [];
      this.previewPorts.forget();
    };
  }

  /** Lets the sync agent write in every folder of the room that a program made for itself alone. What isn't synced is left as it is. */
  private async openFolders(): Promise<void> {
    const script = "find /workspace \\( -name node_modules -o -name .git \\) -prune -o -type d -user \"$(id -u)\" ! -perm -2070 -exec chmod g+rwxs {} +";
    const handle = await this.sandbox.exec([JAIL, "sh", "-c", script], { tty: false });
    handle.stream.resume();
    await ended(handle.stream);
  }

  /**
   * Run tests in a throwaway container with a copy of the room's files (judge-box.ts), so
   * inputs the room mustn't see leave nothing behind. Docker only, so far.
   */
  async *judgeIsolated(path: string, cases: JudgeCase[], timeLimitMs: number, context?: RunContext): AsyncGenerator<JudgeEvent> {
    if (this.kube) {
      yield { type: "error", message: "Hidden tests need the Docker driver for now: this server runs sandboxes on Kubernetes." };
      return;
    }
    const box = await JudgeBox.open(this.docker, this.env, this.roomId, this.image(), await this.sync.exportFiles());
    try {
      yield* judge(box, path, cases, timeLimitMs, context);
    } finally {
      await box.close();
    }
  }

  /**
   * Find the edit after which a command or a file stopped working (when-broke-search.ts), in a throwaway container: the room's sandbox
   * neither starts nor changes. One at a time for a room. Aborting removes the container, whatever is running in it.
   */
  async whenBroke(input: WhenBrokeRunnerInput, trial: Trial, signal: AbortSignal, say: (event: WhenBrokeEvent) => void): Promise<void> {
    if (this.kube) return say({ type: "error", message: "Finding what broke needs the Docker driver for now: this server runs sandboxes on Kubernetes." });
    if (this.searching) return say({ type: "error", message: "Someone in this room is already looking for what broke. Try again when they're done." });
    this.searching = true;
    try {
      await this.mayStart();
      const workspace = `cc-${this.env.SANDBOX_NAMESPACE}-ws-${this.roomId.toLowerCase()}`;
      const home = `cc-${this.env.SANDBOX_NAMESPACE}-home-${this.roomId.toLowerCase()}`;
      await searchBreak(
        input,
        {
          signal,
          blob: async (sha256) => {
            const bytes = await this.files.get(sha256).catch(() => null);
            return Buffer.isBuffer(bytes) ? bytes : null;
          },
          open: async () => {
            const box = await VersionBox.open(this.docker, this.env, { id: this.roomId, image: this.image(), workspace, home }, WHEN_BROKE_LIMITS.totalSeconds + 120);
            let closing: Promise<void> | null = null;
            const close = () => (closing ??= box.close());
            if (signal.aborted) await close();
            else signal.addEventListener("abort", () => void close(), { once: true });
            return { run: (files, seconds) => box.run(files, trial, seconds), close };
          },
        },
        say,
      );
    } finally {
      this.searching = false;
    }
  }

  /**
   * Container running, agent connected, and its files equal to the room's.
   * A sandbox that is (nearly) out of processes, e.g. after a fork bomb that
   * escaped with setsid, is reset first: otherwise the next exec would fail.
   * One over its disk limit gets ready for a terminal only (`whileFull`).
   */
  async ready(whileFull = false): Promise<void> {
    this.touch();
    if (this.sandbox.full && !whileFull) throw new SandboxUnavailableError(this.sandbox.full);
    const processes = await this.sandbox.processes();
    if (processes && processes.current >= processes.limit - 8) {
      log.warn(`room ${this.roomId}: ${processes.current}/${processes.limit} processes in use`);
      await this.sandbox.reset();
    } else if (this.sandbox.agent && this.sync.isAttachedTo(this.sandbox.agent)) {
      return;
    }
    this.readying ??= (async () => {
      await this.sync.synced();
      await this.sandbox.ensure(true); // whether it may be is said above
      // A new agent (first start or after a reset) gets the full file set,
      // and databases that slept with the sandbox wake up.
      if (!this.sync.isAttachedTo(this.sandbox.agent)) {
        await this.sync.attach(this.sandbox.agent!);
        if (!this.sandbox.full) void this.databases.resume(this.roomId);
        this.disk.soon();
      }
    })().finally(() => (this.readying = null));
    return this.readying;
  }

  /** Every so often, while its sandbox is up (Docker): stops one over its limit, and one that has been cleaned up, which then starts as usual. */
  async lookAtDisk(): Promise<void> {
    if (this.filling) {
      if (!this.serverFull()) await this.cleaned();
      return;
    }
    if (!this.sandbox.agent?.alive) return;
    const change = await this.disk.look(this.sandbox.full !== null);
    if (change === "full") await this.stopForDisk();
    else if (change === "cleaned") await this.cleaned();
  }

  /** What's open in it could only delete: it stops, and the next thing someone opens starts it as usual. */
  private async cleaned(): Promise<void> {
    log.info(`room ${this.roomId}: there's room on the disk again`);
    this.filling = false;
    this.sandbox.full = null;
    if (this.sandbox.agent?.alive) await this.sandbox.stop(true);
  }

  /** Over its limit, or filling the server's disk: it stops now, and starts again only to be cleaned up. */
  async stopForDisk(): Promise<void> {
    const { used, limitMb } = this.disk;
    log.warn(`room ${this.roomId}: stopped for its disk use (${used ?? "?"} of ${limitMb} MB)`);
    this.filling = used === null || used <= limitMb;
    this.sandbox.full = this.filling ? ROOM_FILLING : roomFull(used!, limitMb);
    this.runs.endsWith(this.sandbox.full);
    this.disk.soon();
    await this.sandbox.stop(true);
    this.notebooks.closeAll(this.sandbox.full);
    await this.databases.pause(this.roomId).catch(() => {});
  }

  /** Before something of the room's starts beside its sandbox (a database): allowed while that's up, else when it could start itself. */
  async mayStart(): Promise<void> {
    if (this.sandbox.full) throw new SandboxUnavailableError(this.sandbox.full);
    if (this.serverFull()) throw new SandboxUnavailableError(SERVER_FULL);
    if (!this.sandbox.agent?.alive) await askToStart({ apiUrl: this.env.API_INTERNAL_URL, secret: this.env.SERVICE_SECRET }, this.roomId);
  }

  /** Ports, CPU, memory and processes for the Ports and resources panel. */
  async status(): Promise<Omit<SandboxStatus, "installs" | "image" | "size">> {
    const stats = await this.sandbox.stats();
    const { used, limitMb } = this.disk;
    const disk = this.kube ? null : { usedMb: used, limitMb, full: this.sandbox.full };
    if (!stats) return { running: false, ports: [], cpuPercent: null, memory: null, processes: null, disk };
    // CPU% needs two samples; one-shot stats have no "previous", so keep our own.
    let cpuPercent: number | null = null;
    const total = stats.cpu_stats?.cpu_usage?.total_usage;
    const system = stats.cpu_stats?.system_cpu_usage;
    if (typeof total === "number" && typeof system === "number") {
      if (this.lastCpu && system > this.lastCpu.system) {
        const cpus = stats.cpu_stats?.online_cpus ?? 1;
        cpuPercent = Math.max(0, Math.min(100 * cpus, ((total - this.lastCpu.total) / (system - this.lastCpu.system)) * cpus * 100));
      }
      this.lastCpu = { total, system };
    }
    const usage = stats.memory_stats?.usage;
    const limit = stats.memory_stats?.limit;
    const cache = stats.memory_stats?.stats?.inactive_file ?? 0;
    return {
      running: true,
      ports: this.ports,
      cpuPercent: cpuPercent === null ? null : Math.round(cpuPercent * 10) / 10,
      memory: typeof usage === "number" && typeof limit === "number" ? { usedMb: Math.round((usage - cache) / 1048576), limitMb: Math.round(limit / 1048576) } : null,
      processes: typeof stats.pids_stats?.current === "number" ? { current: stats.pids_stats.current, limit: stats.pids_stats.limit ?? this.size().pids } : null,
      disk,
    };
  }

  touch(): void {
    this.lastActive = Date.now();
    this.used = true;
  }

  /** Nobody has worked here since it was made: only its files were read. */
  get onlyRead(): boolean {
    return !this.used && !this.sandbox.agent && !this.runs.running && !this.notebooks.busy && this.terminals === 0 && this.languageServers === 0 && !this.debugging && !this.searching;
  }

  isIdle(now = Date.now()): boolean {
    return (
      !this.runs.running &&
      !this.notebooks.busy &&
      this.terminals === 0 &&
      this.languageServers === 0 &&
      !this.debugging &&
      now - this.lastActive > this.env.SANDBOX_IDLE_MINUTES * 60_000
    );
  }

  async close(): Promise<void> {
    await this.runs.stop("stopped").catch(() => {});
    this.notebooks.closeAll("The room was idle, so its sandbox stopped. Run a cell to start a new kernel.");
    await this.databases.pause(this.roomId).catch(() => {});
    await this.sandbox.stop();
    this.sync.destroy();
  }
}

const GLANCE_MS = 30_000;
/** How often rooms are asked whether it's time to count their files, and how often the server's disk is looked at: a program can write gigabytes in seconds. */
const ROOM_DISKS_MS = 5_000;
const SERVER_DISK_MS = 2_000;

export class RoomRegistry {
  readonly egress: PackageProxy;
  readonly databases: Databases;
  /** The pre-warmed installs, for rooms whose sandbox isn't up to look (none on Kubernetes). */
  readonly warm: WarmIndex;
  private readonly sessions = new Map<string, RoomSession>();
  /** Sessions made only to read a room's files, and when each goes. */
  private readonly glances = new Map<string, NodeJS.Timeout>();
  private readonly images = new Map<string, "base" | "full">();
  /** The rooms whose owner picked the larger size. */
  private readonly large = new Set<string>();
  private readonly sweeper: NodeJS.Timeout;
  /** Docker only, and the server's own when SANDBOX_DISK_PATH says where to look. */
  readonly disk: ServerDisk | null;
  private readonly diskTimers: NodeJS.Timeout[] = [];
  private readonly hours: SandboxHours;

  constructor(
    private readonly docker: Docker,
    private readonly env: Env,
    /** Set when rooms run on Kubernetes (RUNNER_DRIVER=kubernetes). */
    readonly kube: Kube | null = null,
  ) {
    this.egress = kube ? new KubeEgress(kube, env) : new Egress(docker, env);
    this.databases = new Databases(kube ? new KubeDatabases(kube, env) : new DockerDatabases(docker, env), env);
    this.warm = new WarmIndex(kube ? null : () => listWarm(docker, env));
    this.hours = new SandboxHours(sendToApi({ apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }));
    this.sweeper = setInterval(() => void this.sweep(), 60_000);
    this.disk = kube || !env.SANDBOX_DISK_PATH ? null : new ServerDisk(env.SANDBOX_DISK_RESERVE_GB * 1024, ServerDisk.freeAt(env.SANDBOX_DISK_PATH), () => this.writers());
    if (!kube) this.diskTimers.push(setInterval(() => this.lookAtRooms(), ROOM_DISKS_MS));
    if (this.disk) {
      void this.disk.look();
      this.diskTimers.push(setInterval(() => void this.disk!.look(), SERVER_DISK_MS));
    }
  }

  private lookAtRooms(): void {
    for (const [roomId, session] of this.sessions) void session.lookAtDisk().catch((error: unknown) => log.warn(`room ${roomId}: looking at its disk use: ${messageOf(error)}`));
  }

  /** Every container of a room's that runs, for when the server's disk is filling. */
  private async writers(): Promise<Writer[]> {
    const filters = { label: [`${LABEL_MANAGED}=1`, `${LABEL_NAMESPACE}=${this.env.SANDBOX_NAMESPACE}`] };
    return (await this.docker.listContainers({ filters })).map((info) => {
      const container = this.docker.getContainer(info.Id);
      const session = info.Labels[LABEL_ROLE] ? undefined : this.sessions.get(info.Labels[LABEL_ROOM] ?? "");
      return {
        name: info.Names[0]?.replace(/^\//, "") ?? info.Id,
        writtenBytes: async () => writtenBytes(await container.stats({ stream: false, "one-shot": true } as { stream: false }).catch(() => null)),
        stop: async () => (session ? session.stopForDisk() : container.kill()),
      };
    });
  }

  /**
   * The image and size a room's owner picked, as the API says with each call (its service token's
   * `img` and `size`); remembered while the runner runs, and a room no call has named runs the defaults.
   */
  noteSandbox(roomId: string, { img: image, size }: { img?: "base" | "full" | "default"; size?: SandboxSize }): void {
    if (size === "large") this.large.add(roomId);
    else if (size === "usual") this.large.delete(roomId);
    if (image === "base" || image === "full") this.images.set(roomId, image);
    else if (image === "default") this.images.delete(roomId);
  }

  /** The image for a room: its pick, when this server has that image, else SANDBOX_IMAGE. */
  imageFor(roomId: string): string {
    const choice = this.images.get(roomId);
    return (choice === "base" ? this.env.SANDBOX_IMAGE_BASE : choice === "full" ? this.env.SANDBOX_IMAGE_FULL : undefined) ?? this.env.SANDBOX_IMAGE;
  }

  private pickOf(roomId: string): SandboxSize {
    return this.large.has(roomId) ? "large" : "usual";
  }

  /** For the Ports panel: how large the room's sandbox is, and this server's sizes. */
  sizeInfo(roomId: string): SandboxStatus["size"] {
    return sizeInfo(this.env, this.pickOf(roomId));
  }

  /** For the Ports panel: the room's pick, and whether this server offers one (it has both images). */
  imageInfo(roomId: string): { choice: "base" | "full" | null; offered: boolean } {
    return { choice: this.images.get(roomId) ?? null, offered: Boolean(this.env.SANDBOX_IMAGE_BASE && this.env.SANDBOX_IMAGE_FULL) };
  }

  get(roomId: string): RoomSession {
    let session = this.sessions.get(roomId);
    if (!session) {
      session = new RoomSession(this.docker, roomId, this.env, this.databases, this.kube, () => this.imageFor(roomId), () => sizeOf(this.env, this.pickOf(roomId)), () => this.disk?.low ?? false);
      this.sessions.set(roomId, session);
    }
    return session;
  }

  /**
   * For reading a room's files and nothing else. A session made for that goes again half a minute after the last look, unless
   * someone has started to work in it, and one that was there isn't kept awake. Its sandbox is neither started nor stopped.
   */
  glance(roomId: string): RoomSession {
    const known = this.sessions.get(roomId);
    if (known && !this.glances.has(roomId)) return known;
    clearTimeout(this.glances.get(roomId));
    const session = known ?? this.get(roomId);
    const timer = setTimeout(() => {
      this.glances.delete(roomId);
      if (this.sessions.get(roomId) !== session || !session.onlyRead) return;
      this.sessions.delete(roomId);
      session.sync.destroy();
    }, GLANCE_MS);
    timer.unref();
    this.glances.set(roomId, timer);
    return session;
  }

  peek(roomId: string): RoomSession | undefined {
    return this.sessions.get(roomId);
  }

  /**
   * Everything Docker holds for a deleted room, gone: its containers (sandbox,
   * databases, package proxy), volumes and network. Its files live on in the
   * room's document, so the workspace volume is only the sandbox's copy.
   */
  async destroy(roomId: string): Promise<void> {
    const session = this.sessions.get(roomId);
    this.sessions.delete(roomId);
    if (session) {
      await session.runs.stop("stopped").catch(() => {});
      session.sync.destroy();
    }
    const ns = this.env.SANDBOX_NAMESPACE;
    // On Kubernetes, everything the room had is in its namespace.
    if (this.kube) {
      await this.kube.core.deleteNamespace({ name: roomNamespace(ns, roomId) }).catch(() => {});
    }
    const filters = { label: [`${LABEL_ROOM}=${roomId}`, `${LABEL_NAMESPACE}=${ns}`] };
    for (const info of await this.docker.listContainers({ all: true, filters }).catch(() => [])) {
      await this.docker.getContainer(info.Id).remove({ force: true }).catch(() => {});
    }
    // Database volumes carry labels; the workspace and home volumes are made by name.
    const labelled = ((await this.docker.listVolumes({ filters }).catch(() => null))?.Volumes ?? []).map((volume) => volume.Name);
    const id = roomId.toLowerCase();
    for (const name of new Set([...labelled, `cc-${ns}-ws-${id}`, `cc-${ns}-home-${id}`])) {
      await this.docker.getVolume(name).remove().catch(() => {});
    }
    for (const network of await this.docker.listNetworks({ filters }).catch(() => [])) {
      await this.docker.getNetwork(network.Id).remove().catch(() => {});
    }
    log.info(`room ${roomId}: deleted, and its containers, volumes and network with it`);
  }

  /**
   * Remove what's left of rooms that no longer exist: everything in this
   * namespace for a room not in `rooms` (the API sends the rooms it has). A
   * room with a live session is never touched, nor is anything when the list
   * is empty, which is more likely a mistake than an empty server.
   */
  async prune(rooms: string[]): Promise<string[]> {
    if (rooms.length === 0) return [];
    const keep = new Set(rooms);
    const ns = this.env.SANDBOX_NAMESPACE;
    const ours = { label: [`${LABEL_MANAGED}=1`, `${LABEL_NAMESPACE}=${ns}`] };
    const found = new Set<string>();
    for (const info of await this.docker.listContainers({ all: true, filters: ours })) found.add(info.Labels[LABEL_ROOM] ?? "");
    for (const network of await this.docker.listNetworks({ filters: ours })) found.add(network.Labels?.[LABEL_ROOM] ?? "");
    if (this.kube) {
      const namespaces = await this.kube.core.listNamespace({ labelSelector: `${LABEL_MANAGED}=1,${LABEL_NAMESPACE}=${ns}` });
      for (const namespace of namespaces.items) found.add(namespace.metadata?.labels?.[LABEL_ROOM] ?? "");
    }
    const byName = new RegExp(`^cc-${ns}-(?:ws|home|db-[a-z]+)-([a-z0-9]{6})$`);
    for (const volume of (await this.docker.listVolumes()).Volumes ?? []) {
      const match = byName.exec(volume.Name);
      if (match) found.add(match[1]!.toUpperCase());
    }
    const gone = [...found].filter((roomId) => /^[A-Z0-9]{6}$/.test(roomId) && !keep.has(roomId) && !this.sessions.has(roomId));
    for (const roomId of gone) await this.destroy(roomId);
    return gone;
  }

  async shutdown(): Promise<void> {
    clearInterval(this.sweeper);
    for (const timer of this.diskTimers) clearInterval(timer);
    await this.hours.flush(Date.now(), 2_000);
    // Containers keep running (a dev restart shouldn't kill terminals); the
    // next runner reconnects to them, and the sweep stops unclaimed ones.
    for (const session of this.sessions.values()) session.sync.destroy();
    this.sessions.clear();
  }

  /**
   * Every minute: close idle rooms, stop containers no session owns (left by
   * an earlier runner process), remove containers stopped for over a day and
   * egress proxies whose time is up, put to sleep the databases of rooms with
   * no session, then remove the networks of rooms left with no container.
   * Volumes (files, home folders, database data) are kept.
   */
  private async sweep(): Promise<void> {
    for (const [roomId, session] of this.sessions) {
      if (!session.isIdle()) continue;
      this.sessions.delete(roomId);
      log.info(`room ${roomId}: idle, stopping its sandbox`);
      await session.close().catch((error) => log.error(`closing ${roomId}`, error));
    }
    const ours = { label: [`${LABEL_MANAGED}=1`, `${LABEL_NAMESPACE}=${this.env.SANDBOX_NAMESPACE}`] };
    const containers = await this.docker.listContainers({ all: true, filters: ours }).catch(() => []);
    const dayAgo = Date.now() / 1000 - 24 * 3600;
    const withContainer = new Set<string>();
    // Rooms whose sandbox runs (those have no role label): their databases stay up, even
    // while a restarted runner has no session for them yet.
    const sandboxUp = new Set(containers.filter((info) => !info.Labels[LABEL_ROLE] && info.State === "running").map((info) => info.Labels[LABEL_ROOM]));
    /** For the organisation's Usage page (sandbox-hours.ts). */
    const up = new Set([...sandboxUp].map((room) => room ?? ""));
    for (const info of containers) {
      const roomId = info.Labels[LABEL_ROOM] ?? "";
      const container = this.docker.getContainer(info.Id);
      if (info.Labels[LABEL_ROLE] === "egress") {
        // Installs end on time: the proxy exits by itself, and goes here if it somehow hasn't.
        if (info.State !== "running" || !(Number(info.Labels[LABEL_UNTIL]) > Date.now())) {
          await container.remove({ force: true }).catch(() => {});
          continue;
        }
      } else if (info.Labels[LABEL_ROLE] === "database") {
        // A room's databases sleep with its sandbox (stopped, data kept) and wake with it.
        if (info.State === "running" && !this.sessions.has(roomId) && !sandboxUp.has(roomId)) await container.stop({ t: 15 }).catch(() => {});
      } else if (info.State === "running" && !this.sessions.has(roomId) && info.Created < Date.now() / 1000 - this.env.SANDBOX_IDLE_MINUTES * 60) {
        log.info(`stopping unclaimed sandbox ${info.Names[0] ?? info.Id}`);
        await container.stop({ t: 3 }).catch(() => {});
      } else if (info.State === "exited" && !this.sessions.has(roomId) && info.Created < dayAgo) {
        await container.remove().catch(() => {});
        continue;
      }
      withContainer.add(roomId);
    }
    // On Kubernetes: sandbox pods no session owns (left by an earlier runner) stop after the
    // idle time, and the databases of rooms whose sandbox isn't running sleep, as on Docker.
    if (this.kube) {
      const ours = `${LABEL_MANAGED}=1,${LABEL_NAMESPACE}=${this.env.SANDBOX_NAMESPACE}`;
      const pods = await this.kube.core.listPodForAllNamespaces({ labelSelector: `${ours},${LABEL_ROLE}=sandbox` }).catch(() => null);
      const running = new Set<string>();
      for (const pod of pods?.items ?? []) {
        const roomId = pod.metadata?.labels?.[LABEL_ROOM] ?? "";
        const started = pod.metadata?.creationTimestamp ? new Date(pod.metadata.creationTimestamp).getTime() : Date.now();
        if (this.sessions.has(roomId) || Date.now() - started < this.env.SANDBOX_IDLE_MINUTES * 60_000) {
          if (pod.status?.phase === "Running") running.add(roomId);
          if (pod.status?.phase === "Running") up.add(roomId);
          continue;
        }
        log.info(`stopping unclaimed sandbox pod in ${pod.metadata?.namespace}`);
        await this.kube.core.deleteNamespacedPod({ name: pod.metadata!.name!, namespace: pod.metadata!.namespace!, gracePeriodSeconds: 0 }).catch(() => {});
      }
      // Package proxies whose time is up exit by themselves; their pods go here.
      const proxies = await this.kube.core.listPodForAllNamespaces({ labelSelector: `${ours},${LABEL_ROLE}=egress` }).catch(() => null);
      for (const pod of proxies?.items ?? []) {
        if (pod.status?.phase === "Running" && Number(pod.metadata?.annotations?.[LABEL_UNTIL]) > Date.now()) continue;
        await this.kube.core.deleteNamespacedPod({ name: pod.metadata!.name!, namespace: pod.metadata!.namespace!, gracePeriodSeconds: 0 }).catch(() => {});
      }
      const sets = await this.kube.apps.listStatefulSetForAllNamespaces({ labelSelector: `${ours},${LABEL_ROLE}=database` }).catch(() => null);
      const sleepy = new Set((sets?.items ?? []).filter((set) => set.spec?.replicas).map((set) => set.metadata?.labels?.[LABEL_ROOM] ?? ""));
      for (const roomId of sleepy) if (roomId && !this.sessions.has(roomId) && !running.has(roomId)) await this.databases.pause(roomId).catch(() => {});
    }
    this.hours.look(up);
    await this.hours.sendDue();
    // The next start makes a room's network again.
    const networks = await this.docker.listNetworks({ filters: ours }).catch(() => []);
    for (const network of networks) {
      // Room networks only: the proxies' shared way out has no room.
      const roomId = network.Labels?.[LABEL_ROOM];
      if (!roomId || this.sessions.has(roomId) || withContainer.has(roomId)) continue;
      await this.docker
        .getNetwork(network.Id)
        .remove()
        .then(() => log.info(`removed the unused network ${network.Name}`))
        .catch(() => {});
    }
  }
}
