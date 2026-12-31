import { z } from "zod";

import type { SandboxCommit } from "./room-events.js";

/**
 * The sandbox agent protocol: newline-delimited JSON over the room container's
 * attached stdin/stdout (sandbox/agent ↔ apps/runner). It works with the
 * container's network switched off, and no credential ever enters the box.
 */

/** Runner → agent. Every op carries an id, answered by "ok" or "error". */
export type AgentOp =
  /** A text file, or a binary one (`encoding: "base64"`, from the room's object store). */
  | { op: "write"; id: number; path: string; content: string; encoding?: "base64" }
  | { op: "mkdir"; id: number; path: string }
  | { op: "delete"; id: number; path: string }
  /** Remove every file and folder not listed (ignored folders like node_modules are kept). */
  | { op: "reconcile"; id: number; files: string[]; dirs: string[] }
  | { op: "ping"; id: number };

/**
 * TCP tunnel to a server inside the sandbox (live preview of dev servers),
 * over the same stdio: the container never gets a network. Not acknowledged
 * one by one; the connection's own close/error events report problems.
 */
export type TunnelOp =
  | { op: "tcp_open"; conn: number; port: number }
  | { op: "tcp_data"; conn: number; b64: string }
  /** Keep what the server sends next until tcp_resume: whoever asked isn't taking it as fast as it comes. */
  | { op: "tcp_pause"; conn: number }
  | { op: "tcp_resume"; conn: number }
  | { op: "tcp_close"; conn: number }
  // The AI gateway: connections code in the sandbox opened to the agent, the other way round from those above.
  | { op: "gw_data"; conn: number; b64: string }
  | { op: "gw_close"; conn: number };

/** Agent → runner. "file" and "removed" report changes made inside the sandbox. */
export type AgentEvent =
  | { ev: "ready"; pid: number; uid: number }
  | { ev: "ok"; id: number }
  | { ev: "error"; id?: number; message: string }
  | { ev: "file"; path: string; content: string }
  /** A binary file a program made or changed (up to SANDBOX_BLOB_MAX_BYTES), base64. */
  | { ev: "blob"; path: string; b64: string }
  | { ev: "removed"; path: string }
  | { ev: "skipped"; path: string; reason: "binary" | "too-large" }
  /** Ports something in the sandbox is listening on (sent when the set changes). */
  | { ev: "ports"; ports: number[] }
  | { ev: "tcp_connected"; conn: number }
  | { ev: "tcp_data"; conn: number; b64: string }
  | { ev: "tcp_closed"; conn: number; error?: string }
  | { ev: "gw_open"; conn: number }
  | { ev: "gw_data"; conn: number; b64: string }
  | { ev: "gw_closed"; conn: number }
  /** Commits made in the sandbox's git (/workspace/.git), read from its reflog as they're made: a room event for automations. */
  | { ev: "git"; branch: string | null; commits: SandboxCommit[] };

/** Live facts about a room's sandbox, for the Ports and resources panel. */
export type SandboxStatus = {
  running: boolean;
  ports: number[];
  cpuPercent: number | null;
  memory: { usedMb: number; limitMb: number } | null;
  processes: { current: number; limit: number } | null;
  /**
   * What the room's files and all it has installed take (null until they've been counted), and how
   * much a room may take. `full` says why nothing but a terminal starts, while it's over. Null on
   * Kubernetes, whose volumes have a size of their own.
   */
  disk: { usedMb: number | null; limitMb: number; full: string | null } | null;
  /** While the owner allows package installs: until when (ISO time), and who allowed them. */
  installs: { until: string; by: string } | null;
  /**
   * The sandbox image: which the room's owner picked (null is the server's default), and
   * whether this server offers the choice (it has both a base and a full image).
   */
  image: { choice: SandboxImage | null; offered: boolean };
  /** How large the sandbox is: the owner's pick, and this server's sizes (`large` is null where it has one for every room). Null when the runner can't be asked. */
  size: { choice: SandboxSize; usual: SizeLimits; large: SizeLimits | null } | null;
};

/**
 * The two sandbox images (sandbox/image/Dockerfile): base (Python, JavaScript, TypeScript,
 * C, C++, Java, Bash) and full (24 more languages, the Kubernetes playground, Java tooling).
 */
export const SANDBOX_IMAGES = ["base", "full"] as const;
export type SandboxImage = (typeof SANDBOX_IMAGES)[number];
/** The owner's pick for a room; "default" goes back to the server's. */
export const SandboxImageInput = z.object({ image: z.enum(["base", "full", "default"]) });

/** How large a room's sandbox is: a server's usual size, or its larger one, where it offers one (SANDBOX_LARGE_MEMORY_MB). */
export const SANDBOX_SIZES = ["usual", "large"] as const;
export type SandboxSize = (typeof SANDBOX_SIZES)[number];
export type SizeLimits = { memoryMb: number; cpus: number };
export const SandboxSizeInput = z.object({ size: z.enum(SANDBOX_SIZES) });

/**
 * What a room reaches while its owner allows package installs (ADR 0007): these
 * hosts over HTTPS, through the room's egress proxy, and nothing else.
 */
export const PACKAGE_REGISTRIES = [
  { name: "npm", hosts: ["registry.npmjs.org", "registry.yarnpkg.com", "repo.yarnpkg.com"] },
  { name: "PyPI", hosts: ["pypi.org", "files.pythonhosted.org"] },
  // The Go proxy sends larger modules' zips from its Cloud Storage bucket (signed links).
  { name: "Go modules", hosts: ["proxy.golang.org", "sum.golang.org", "storage.googleapis.com"] },
  { name: "crates.io", hosts: ["index.crates.io", "static.crates.io", "crates.io"] },
  { name: "RubyGems", hosts: ["rubygems.org", "index.rubygems.org"] },
  { name: "Maven Central", hosts: ["repo.maven.apache.org", "repo1.maven.org", "repo.clojars.org"] },
  // Maven Central sends requests for React Native's Android libraries on to here: a mirror of those and nothing else, that takes no uploads.
  { name: "React Native", hosts: ["repo.reactnative.dev"] },
  // Gradle's own releases aren't here: the proxy fetches those itself, as they're on GitHub (sandbox/agent/src/gradle.ts).
  { name: "Gradle plugins", hosts: ["plugins.gradle.org", "plugins-artifacts.gradle.org"] },
  // Android's libraries and build tools (Gradle's google() repository), and the Android SDK's own parts.
  { name: "Google's Maven", hosts: ["dl.google.com", "maven.google.com"] },
  // Packagist points Composer at GitHub for the code (zipballs from its API, sent on to codeload).
  { name: "Packagist", hosts: ["repo.packagist.org", "api.github.com", "codeload.github.com"] },
  { name: "NuGet", hosts: ["api.nuget.org"] },
  { name: "Hex", hosts: ["repo.hex.pm", "builds.hex.pm"] },
  // Dart's packages and Flutter's. Flutter itself comes from Google's Cloud Storage, as Go's larger modules do.
  { name: "pub.dev", hosts: ["pub.dev"] },
  { name: "CRAN", hosts: ["cloud.r-project.org"] },
  // Languages and tools the image doesn't have (room.json's "tools", and Run), through pixi.
  { name: "conda-forge", hosts: ["conda.anaconda.org"] },
] as const;

/** How long one "allow installs" lasts; the proxy stops by itself after it. */
export const INSTALLS_MINUTES = 60;
