import type { AgentEvent } from "@codechatter/contracts";
import type Docker from "dockerode";
import { createHash } from "node:crypto";
import { PassThrough, type Duplex, type Writable } from "node:stream";

import { AgentChannel } from "./agent-channel.js";
import { connectAgent } from "./agent-connect.js";
import { devScriptMounts } from "./dev-scripts.js";
import { readOnly } from "./disk-limit.js";
import type { Env } from "./env.js";
import { log } from "./log.js";
import { countStart } from "./metrics.js";
import { shareEnv, sizeShape, usualSize, type RoomSize } from "./room-size.js";
import { hasOwnKernel, isUnknownRuntime, missingRuntime, processesOf, runtimeLimits, runtimeShape, serviceHosts } from "./runtime.js";
import { freeSubnets } from "./subnets.js";
import { WARM_MOUNT, warmVolume } from "./warm-cache.js";

export const LABEL_ROOM = "codechatter.room";
export const LABEL_MANAGED = "codechatter.managed";
export const LABEL_NAMESPACE = "codechatter.namespace";
/** What a container is to its room, when it isn't the sandbox: "egress" or "database". */
export const LABEL_ROLE = "codechatter.role";
/** Bumped when a container's shape changes (mounts, limits), so older ones are recreated. */
export const LABEL_CONFIG = "codechatter.config";
const CONTAINER_CONFIG = "3";

/** The agent's relay to the room's egress proxy (sandbox/agent/src/relay.ts). */
const PROXY = "http://127.0.0.1:3128";
/** The agent's door to the AI gateway (sandbox/agent/src/gateway.ts). */
const AI_GATEWAY = "http://127.0.0.1:3129/v1";
/**
 * The only environment user code sees (spike S2: no server secrets, no image
 * ENV). Package managers go through the agent's relay (ADR 0007) and install
 * into the room's home volume, so `pip install` and `npm install -g` work
 * without root, and their caches make repeat installs fast.
 */
export const USER_ENV = [
  "PATH=/usr/local/bin:/usr/bin:/bin:/home/ccuser/.local/bin:/home/ccuser/.cargo/bin:/home/ccuser/go/bin:/home/ccuser/.cc-tools/bin",
  "HOME=/home/ccuser",
  "LANG=C.UTF-8",
  "TERM=xterm-256color",
  ...["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"].map((name) => `${name}=${PROXY}`),
  ...["NO_PROXY", "no_proxy"].map((name) => `${name}=localhost,127.0.0.1,::1`),
  // Java doesn't read those. Maven has them in its settings and Gradle in its own (sandbox/image/maven-settings.xml and gradle); this is Scala's sbt.
  "SBT_OPTS=-Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=3128",
  // Where an Android project's SDK goes, once the room's owner has accepted its licence (android.ts), for gradle and gradlew alike.
  "ANDROID_HOME=/home/ccuser/.android-sdk",
  // The room's model, for real SDKs and tools. The value isn't a secret: SDKs refuse to start without one, and the gateway ignores it.
  ...["OPENAI_BASE_URL", "OPENAI_API_BASE"].map((name) => `${name}=${AI_GATEWAY}`),
  "OPENAI_API_KEY=not-needed-in-this-room",
  // MLflow's runs go with the room's lakehouse (sandbox/image/lakehouse.py), not into its files. It complains when there's no git to read a version from.
  "MLFLOW_TRACKING_URI=file:///home/ccuser/lakehouse/mlruns",
  "GIT_PYTHON_REFRESH=quiet",
  // Debian marks its Python as managed by apt; with a read-only root, pip installs for the user.
  "PIP_BREAK_SYSTEM_PACKAGES=1",
  "npm_config_prefix=/home/ccuser/.local",
];
/** In the environment of whatever is started in a sandbox that isn't the room's own program (ExecOptions.program), and so of all that comes of it. */
export const OURS = "CC_SERVICE=1";
const USER = "10001";
const AGENT_USER = "10002";
/** Each room network is a /26 of SANDBOX_SUBNET: the sandbox, the room's services and room to spare. */
const ROOM_SUBNET_BITS = 26;

export class SandboxUnavailableError extends Error {}

/** Asked before a sandbox that isn't up starts: throws a SandboxUnavailableError when it may not, as when its organisation's hours are used up. */
export type MayStart = () => Promise<void>;

/** A room's Docker network (ADR 0007): its sandbox, databases and package proxy are on it. */
export const roomNetwork = (namespace: string, roomId: string) => `cc-${namespace}-net-${roomId.toLowerCase()}`;

export type ExecOptions = {
  tty: boolean;
  cols?: number;
  rows?: number;
  env?: string[];
  stdin?: boolean;
  /** Also in a room that's over its disk limit, where it can delete and not write (disk-limit.ts). Everything else is refused there. */
  whileFull?: boolean;
  /**
   * The room's own: a Run, a terminal, its dev server. What it listens on is a page for everyone who can open the room. Anything else is marked (OURS), and
   * what it listens on is only for people who can run code here (preview-ports.ts).
   */
  program?: boolean;
};

/**
 * What a room needs from its sandbox, whichever driver runs it: Docker (this
 * file) or Kubernetes (kube-sandbox.ts).
 */
export interface RoomSandbox {
  readonly roomId: string;
  agent: AgentChannel | null;
  /** Set while the room is over its disk limit: why nothing but a terminal starts, in words for people. */
  full: string | null;
  /** Called for each change the agent reports from inside the sandbox. */
  onAgentEvent: (event: AgentEvent) => void;
  /** Called when the agent connection ends (stop, reset, crash). */
  onAgentClosed: () => void;
  /** Start (or reconnect to) it and its agent. Safe to call concurrently. */
  ensure(whileFull?: boolean): Promise<void>;
  /**
   * What the room's services (databases, package proxy) need before they start, without
   * starting the sandbox: its network on Docker, its namespace on Kubernetes.
   */
  ensureRoom(): Promise<void>;
  /** Run a process as the sandbox user, in /workspace, with the room's environment. */
  exec(cmd: string[], options: ExecOptions): Promise<ExecHandle>;
  /** Start it again from nothing but its volumes (out of processes, stuck). */
  reset(): Promise<void>;
  /** Stop it (idle), or `atOnce`, without asking. The volumes, and so the files, stay. */
  stop(atOnce?: boolean): Promise<void>;
  stats(): Promise<ContainerStats | null>;
  processes(): Promise<{ current: number; limit: number } | null>;
}

/**
 * A process started in the sandbox, whichever driver runs it. With a TTY,
 * `stream` is the terminal both ways; without one, write its input to
 * `stream` and read its output with `demux`.
 */
export type ExecHandle = {
  stream: Duplex;
  demux(stdout: Writable, stderr: Writable): void;
  resize(cols: number, rows: number): Promise<void>;
  /** Its exit code once it has ended; null while it runs, or when that can't be told. */
  exitCode(): Promise<number | null>;
  /** After `exitCode`: the whole sandbox ran out of memory and ended with it. */
  outOfMemory?(): boolean;
};

/** An exec's exit code, once its stream has ended: the code can be recorded a moment after. */
export async function exitCodeOnceEnded(handle: ExecHandle): Promise<number | null> {
  let code = await handle.exitCode().catch(() => null);
  for (let i = 0; i < 20 && code === null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    code = await handle.exitCode().catch(() => null);
  }
  return code;
}

/** The parts of Docker's container stats the runner reads. */
export type ContainerStats = {
  pids_stats?: { current?: number; limit?: number };
  cpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number; online_cpus?: number };
  memory_stats?: { usage?: number; limit?: number; stats?: { inactive_file?: number } };
  blkio_stats?: { io_service_bytes_recursive?: { op: string; value: number }[] | null };
};

/** What gVisor gives as the exit code of a program whose sandbox ended under it. */
const GONE_WITH_IT = 128;

const isUp = async (container: Docker.Container) => (await container.inspect().catch(missingAsNull))?.State.Running === true;

/**
 * One room's container (ADR 0003): created on first use, on the room's own
 * network (ADR 0007), read-only root, no capabilities, PID/memory/CPU limits,
 * and named volumes for /workspace and the home folder that outlive it.
 */
export class Sandbox implements RoomSandbox {
  readonly name: string;
  readonly volume: string;
  readonly home: string;
  readonly network: string;
  agent: AgentChannel | null = null;
  full: string | null = null;
  /** Called for each change the agent reports from inside the sandbox. */
  onAgentEvent: (event: AgentEvent) => void = () => {};
  /** Called when the agent connection ends (stop, reset, crash). */
  onAgentClosed: () => void = () => {};
  private container: Docker.Container | null = null;
  private starting: Promise<void> | null = null;
  /** Up a moment ago and being started again (reset), which nobody has to allow. */
  private restarting = false;

  constructor(
    private readonly docker: Docker,
    readonly roomId: string,
    private readonly env: Env,
    /** The room's own settings for every terminal and Run: its database connections (databases.ts). */
    private readonly roomEnv: string[] = [],
    /** The image to run: the room's owner can pick (room-session.ts). */
    private readonly image: () => string = () => env.SANDBOX_IMAGE,
    /** How large it is: the owner's pick too, where the server has a larger size (room-size.ts). */
    private readonly size: () => RoomSize = () => usualSize(env),
    private readonly mayStart: MayStart = async () => {},
  ) {
    const id = roomId.toLowerCase();
    this.name = `cc-${env.SANDBOX_NAMESPACE}-room-${id}`;
    this.volume = `cc-${env.SANDBOX_NAMESPACE}-ws-${id}`;
    this.home = `cc-${env.SANDBOX_NAMESPACE}-home-${id}`;
    this.network = roomNetwork(env.SANDBOX_NAMESPACE, roomId);
  }

  async ensureRoom(): Promise<void> {
    await this.ensureNetwork();
  }

  /** Start (or reconnect to) the container and its agent. Safe to call concurrently. */
  ensure(whileFull = false): Promise<void> {
    if (this.agent?.alive && this.container) return Promise.resolve();
    if (this.full && !whileFull) return Promise.reject(new SandboxUnavailableError(this.full));
    this.starting ??= countStart(this.start()).finally(() => (this.starting = null));
    return this.starting;
  }

  /** Run a process as the sandbox user. TTY for terminals and runs, so programs behave interactively. */
  async exec(cmd: string[], options: ExecOptions): Promise<ExecHandle> {
    const stdin = options.stdin ?? true;
    if (this.full && !options.whileFull) throw new SandboxUnavailableError(this.full);
    await this.ensure(options.whileFull);
    const size: [number, number] | undefined = options.tty ? [options.rows ?? 24, options.cols ?? 80] : undefined;
    const container = this.container!;
    let outOfMemory = false;
    const exec = await container.exec({
      Cmd: this.full ? readOnly(cmd) : cmd,
      User: USER,
      WorkingDir: "/workspace",
      Env: [...USER_ENV, ...shareEnv(this.size().cpus), ...this.roomEnv, ...(options.program ? [] : [OURS]), ...(options.env ?? [])],
      AttachStdin: stdin,
      AttachStdout: true,
      AttachStderr: true,
      Tty: options.tty,
      ...(size && { ConsoleSize: size }),
    });
    const stream = (await exec.start({ hijack: true, stdin, Tty: options.tty, ...(size && { ConsoleSize: size }) })) as Duplex;
    return {
      stream,
      // Without a TTY, Docker multiplexes stdout and stderr with 8-byte frame headers.
      demux: (stdout, stderr) => this.docker.modem.demuxStream(stream, stdout, stderr),
      resize: async (cols, rows) => {
        await exec.resize({ h: rows, w: cols });
      },
      exitCode: async () => {
        const info = await exec.inspect().catch(() => null);
        const code = info && !info.Running ? (info.ExitCode ?? null) : null;
        if (code === GONE_WITH_IT && hasOwnKernel(this.env)) outOfMemory = (await this.endedWith(container))?.OOMKilled ?? false;
        return code;
      },
      outOfMemory: () => outOfMemory,
    };
  }

  /**
   * Out of memory, a sandbox with a kernel of its own may end whole instead of losing one program. Docker notices a moment later, and whatever is
   * started in between fails. So this waits for Docker and lets go of the container, and the next use starts it again. How the container ended,
   * or null if it's still up (a program may well give that exit code itself: git does).
   */
  private async endedWith(container: Docker.Container): Promise<{ OOMKilled?: boolean } | null> {
    if (this.container === container && (await this.countInside()) !== null) return null;
    const until = Date.now() + 5000;
    for (;;) {
      const state = (await container.inspect().catch(missingAsNull))?.State;
      if (!state?.Running) {
        if (this.container === container) {
          log.warn(`${this.name}: the sandbox ended with the program in it${state?.OOMKilled ? ", out of memory" : ""}`);
          this.agent?.close(new Error("sandbox ended"));
          this.agent = null;
          this.container = null;
        }
        return state ?? {};
      }
      if (this.container !== container || Date.now() > until) return null;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /**
   * A fork bomb fills the PID limit and then even `docker exec` fails, so the
   * only way out is a restart (ADR 0003 finding 1). The order matters:
   * kill, wait for the old run to end, attach, then start.
   */
  async reset(): Promise<void> {
    log.warn(`${this.name}: resetting the sandbox`);
    const container = this.container ?? this.docker.getContainer(this.name);
    this.restarting = await isUp(container);
    this.agent?.close(new Error("sandbox reset"));
    this.agent = null;
    await container.kill().catch(() => {});
    await container.wait().catch(() => {});
    this.container = null;
    await this.ensure(true).finally(() => (this.restarting = false));
  }

  /** Docker's stats for the container, or null if it isn't running. */
  async stats(): Promise<ContainerStats | null> {
    const stats = await this.dockerStats();
    if (!stats || !hasOwnKernel(this.env)) return stats;
    return { ...stats, pids_stats: { current: (await this.countInside()) ?? undefined, limit: this.size().pids } };
  }

  /** No exec needed. */
  private async dockerStats(): Promise<ContainerStats | null> {
    if (!this.container || !this.agent?.alive) return null;
    // "one-shot" answers at once instead of waiting for a second CPU sample.
    return (await this.container.stats({ stream: false, "one-shot": true } as { stream: false }).catch(() => null)) as ContainerStats | null;
  }

  /**
   * Processes in use (still works when the sandbox is out of processes, when
   * exec fails). Null if the container isn't up.
   */
  async processes(): Promise<{ current: number; limit: number } | null> {
    const stats = await this.dockerStats();
    const current = stats?.pids_stats?.current;
    if (typeof current !== "number") return null;
    if (!hasOwnKernel(this.env)) return { current, limit: stats?.pids_stats?.limit ?? this.size().pids };
    // Docker counts the runtime's threads, at least one for each process: only a high count is worth asking about inside.
    const limit = this.size().pids;
    return { current: current < limit - 8 ? current : ((await this.countInside()) ?? limit), limit };
  }

  /**
   * How many processes (and threads) a sandbox with a kernel of its own has, from that kernel. The agent's user asks, who isn't the one that ran out.
   * Null if it doesn't answer in a few seconds.
   */
  private async countInside(): Promise<number | null> {
    const ask = async () => {
      const exec = await this.container!.exec({ Cmd: ["cat", "/proc/loadavg"], User: AGENT_USER, AttachStdout: true, AttachStderr: true });
      const stream = (await exec.start({ hijack: true, stdin: false })) as Duplex;
      let text = "";
      const out = new PassThrough().on("data", (chunk: Buffer) => (text += chunk.toString()));
      this.docker.modem.demuxStream(stream, out, new PassThrough().resume());
      await new Promise((resolve) => stream.on("end", resolve).on("error", resolve));
      return processesOf(text);
    };
    return Promise.race([ask().catch(() => null), new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref())]);
  }

  /** Stop the container (idle). The volume, and so the files, stay. */
  async stop(atOnce = false): Promise<void> {
    this.agent?.close(new Error("sandbox stopped"));
    this.agent = null;
    const container = this.container ?? this.docker.getContainer(this.name);
    this.container = null;
    await (atOnce ? container.kill() : container.stop({ t: 3 })).catch(() => {});
  }

  private async start(): Promise<void> {
    const imageName = this.image();
    const image = await this.docker
      .getImage(imageName)
      .inspect()
      .catch(() => {
        throw new SandboxUnavailableError(`The sandbox image ${imageName} is missing. Build it with: pnpm sandbox:build${imageName.endsWith(":full") ? ":full" : ""}`);
      });

    let container = this.docker.getContainer(this.name);
    // One that's up (the runner restarted) is only reconnected to.
    if (!this.restarting && !(await isUp(container))) await this.mayStart();
    const networkId = await this.ensureNetwork();
    let info = await container.inspect().catch(missingAsNull);
    // A rebuilt image (pnpm sandbox:build), a new room network, another size
    // or a new container shape replaces old containers (a stopped one would still point
    // at the network it was made with, and fail to start); files live on the
    // volumes.
    if (
      info &&
      (info.Image !== image.Id ||
        info.NetworkSettings.Networks[this.network]?.NetworkID !== networkId ||
        info.Config.Labels?.[LABEL_CONFIG] !== this.config())
    ) {
      log.info(`${this.name}: sandbox image, network, size or shape changed, recreating the container`);
      await container.remove({ force: true }).catch(() => {});
      info = null;
    }
    if (!info) container = await this.create();
    const running = info?.State.Running ?? false;

    // Attach before start, or the agent's "ready" line is missed (ADR 0003 finding 2).
    const target = container;
    const agent = await connectAgent(
      () => this.attach(target),
      running ? null : async () => void (await target.start()),
      (why) => log.warn(`${this.name}: no answer from the sandbox's agent (${why}), connecting again`),
    );
    agent.onClose(() => {
      if (this.agent === agent) this.agent = null;
      this.onAgentClosed();
    });
    this.container = container;
    this.agent = agent;
    log.info(`${this.name}: sandbox ${running ? "reconnected" : "started"}`);
  }

  private async attach(container: Docker.Container): Promise<AgentChannel> {
    const stream = (await container.attach({ stream: true, stdin: true, stdout: true, stderr: true, hijack: true })) as Duplex;
    // docker-modem also sends the attach options as a JSON request body, and on
    // a hijacked connection the engine sometimes hands those bytes to stdin
    // (seen on the Linux socket: '{"stream":true,...}{"op":"reconcile",...}').
    // A newline first puts any such bytes on a line of their own, which the
    // agent ignores. (An empty body instead leaves Node's request unflushed.)
    stream.write("\n");
    return new AgentChannel(stream, (stdout, stderr) => this.docker.modem.demuxStream(stream, stdout, stderr), (event) => this.onAgentEvent(event));
  }

  /**
   * The room's own network (ADR 0007): internal, with no address on the host
   * (gateway mode "isolated"). The sandbox and the room's services reach each
   * other by name; the host, other rooms and the internet are out of reach
   * (test/network.e2e.mjs). Docker's default address pools hold only about 30
   * networks, so each room takes a block of SANDBOX_SUBNET instead.
   */
  async ensureNetwork(): Promise<string> {
    const existing = await this.docker.getNetwork(this.network).inspect().catch(missingAsNull);
    if (existing) return existing.Id as string;
    const taken = (await this.docker.listNetworks()).flatMap((n) => (n.IPAM?.Config ?? []).map((c) => c.Subnet ?? ""));
    for (const subnet of freeSubnets(this.env.SANDBOX_SUBNET, ROOM_SUBNET_BITS, taken)) {
      try {
        const network = await this.docker.createNetwork({
          Name: this.network,
          Driver: "bridge",
          Internal: true,
          IPAM: { Driver: "default", Config: [{ Subnet: subnet }] },
          Options: { "com.docker.network.bridge.gateway_mode_ipv4": "isolated" },
          Labels: { [LABEL_MANAGED]: "1", [LABEL_NAMESPACE]: this.env.SANDBOX_NAMESPACE, [LABEL_ROOM]: this.roomId },
        });
        log.info(`${this.network}: created on ${subnet}`);
        return network.id;
      } catch (error) {
        // Made meanwhile by another caller (installs allowed while the sandbox starts).
        if ((error as { statusCode?: number }).statusCode === 409) {
          const made = await this.docker.getNetwork(this.network).inspect().catch(missingAsNull);
          if (made) return made.Id as string;
        }
        // Another network took this block since the list (Docker refuses overlaps): try the next.
        if (!/overlap/i.test((error as Error).message)) throw error;
      }
    }
    throw new SandboxUnavailableError(`No room left in SANDBOX_SUBNET (${this.env.SANDBOX_SUBNET}) for another room network.`);
  }

  private async create(): Promise<Docker.Container> {
    const { memoryMb, cpus, pids } = this.size();
    const mb = memoryMb * 1024 * 1024;
    const hosts = hasOwnKernel(this.env) ? serviceHosts(await roomSubnet(this.docker, this.network)) : [];
    return createWithRuntime(this.docker, this.env, {
      name: this.name,
      Image: this.image(),
      User: AGENT_USER,
      Env: ["PATH=/usr/local/bin:/usr/bin:/bin", "LANG=C.UTF-8"],
      WorkingDir: "/workspace",
      OpenStdin: true,
      StdinOnce: false,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Labels: {
        [LABEL_MANAGED]: "1",
        [LABEL_NAMESPACE]: this.env.SANDBOX_NAMESPACE,
        [LABEL_ROOM]: this.roomId,
        [LABEL_CONFIG]: this.config(),
      },
      HostConfig: {
        NetworkMode: this.network,
        ReadonlyRootfs: true,
        // exec: compiled C/C++ programs run from /tmp.
        Tmpfs: { "/tmp": "rw,exec,nosuid,nodev,size=256m,mode=1777" },
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        ...runtimeLimits(this.env, pids),
        ...(hosts.length > 0 && { ExtraHosts: hosts }),
        Memory: mb,
        MemorySwap: mb,
        NanoCpus: Math.round(cpus * 1e9),
        Init: true,
        IpcMode: "private",
        // A new home volume starts as the image's /home/ccuser: owned by ccuser, mode 700.
        Mounts: [
          { Type: "volume", Source: this.volume, Target: "/workspace" },
          { Type: "volume", Source: this.home, Target: "/home/ccuser" },
          // Pre-warmed template installs (warm-cache.ts), shared by every room and read-only.
          { Type: "volume", Source: warmVolume(this.env.SANDBOX_NAMESPACE), Target: WARM_MOUNT, ReadOnly: true },
          // In development, the automation scripts from the repo, read-only (dev-scripts.ts).
          ...devScriptMounts(this.env),
        ],
      },
    });
  }

  /** The container's shape: another for each runtime and size, and with the repo's scripts mounted (development), for each list of them, so a script added makes it again. */
  private config(): string {
    const mounts = devScriptMounts(this.env);
    const scripts = mounts.length ? `dev-${createHash("sha256").update(mounts.map((mount) => mount.Target).join(",")).digest("hex").slice(0, 8)}` : "";
    return [CONTAINER_CONFIG, sizeShape(this.size()), scripts, runtimeShape(this.env)].filter(Boolean).join("-");
  }
}

/** A room network's block of addresses. */
export async function roomSubnet(docker: Docker, network: string): Promise<string> {
  const subnet = (await docker.getNetwork(network).inspect()).IPAM?.Config?.[0]?.Subnet as string | undefined;
  if (!subnet) throw new Error(`${network} has no addresses`);
  return subnet;
}

/** Make a container that may run a room's code, saying it plainly when Docker doesn't have SANDBOX_RUNTIME. It's never made with another runtime instead. */
export function createWithRuntime(docker: Docker, env: Env, options: Docker.ContainerCreateOptions): Promise<Docker.Container> {
  return docker.createContainer(options).catch((error: unknown) => {
    throw isUnknownRuntime(error) ? new SandboxUnavailableError(missingRuntime(env, []) ?? (error as Error).message) : error;
  });
}

/** For Docker inspects: null when the object doesn't exist. */
/** The warm volume's archive names (warm-cache.ts), read by a throwaway container of the sandbox image with no network. */
export async function listWarm(docker: Docker, env: Env): Promise<string[]> {
  let out = "";
  const stdout = new PassThrough().on("data", (chunk: Buffer) => (out += chunk.toString()));
  const [result, container] = (await docker.run(env.SANDBOX_IMAGE, [], [stdout, new PassThrough().resume()], {
    Entrypoint: ["ls", "-1", WARM_MOUNT],
    User: USER,
    // dockerode's run gives the container a terminal unless told not to, which ends lines in \r\n.
    Tty: false,
    // Ours, so the sweep removes one left behind if the runner stops mid-listing.
    Labels: { [LABEL_MANAGED]: "1", [LABEL_NAMESPACE]: env.SANDBOX_NAMESPACE },
    HostConfig: {
      Mounts: [{ Type: "volume", Source: warmVolume(env.SANDBOX_NAMESPACE), Target: WARM_MOUNT, ReadOnly: true }],
      NetworkMode: "none",
    },
  })) as [{ StatusCode: number }, Docker.Container];
  await container.remove({ force: true }).catch(() => {});
  if (result.StatusCode !== 0) throw new Error(`Listing the warm volume failed (${result.StatusCode}).`);
  return out.split(/\s+/).filter((name) => name.endsWith(".tar"));
}

function missingAsNull(error: { statusCode?: number }): null {
  if (error.statusCode === 404) return null;
  throw error;
}
