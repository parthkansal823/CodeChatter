import { createHash, randomUUID } from "node:crypto";

import { signServiceToken } from "@codechatter/auth/service-token";
import { SANDBOX_BLOB_MAX_BYTES, typeForName, type AgentEvent, type BlobRef, type CheckpointReply, type CheckpointRequest } from "@codechatter/contracts";
import {
  filesDocName,
  flatten,
  isInitialised,
  listTree,
  maps,
  Places,
  setBlob,
  setFileText,
  textOf,
} from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

import type { AgentChannel, AgentRequest } from "./agent-channel.js";
import { log } from "./log.js";
import { waitForEdits } from "./state-vector.js";
import type { StoredFiles } from "./stored-files.js";

/** Transaction origin for changes that came from the sandbox (not echoed back to it). */
const FROM_SANDBOX = "sandbox";

/** Most of the sandbox's changes taken in at once. The rest wait until every other room has had its turn. */
const MOST_AT_ONCE = 500;

/**
 * The runner as a peer of the room's files document (plan §5 "Sync").
 *
 * Down: every change in the room is written into the sandbox, debounced, and
 *       only what differs from what the sandbox already has.
 * Up:   files that programs or the terminal change are written into the
 *       document, so they appear in everyone's editor.
 *
 * `written` mirrors the sandbox's text files and `writtenBlobs` its binary
 * ones (by SHA-256). Up-sync updates them too, so a change that came from the
 * sandbox never goes back into it.
 *
 * Binary files' bytes are the API's to keep (stored-files.ts): going down they're
 * fetched and sent base64; coming up they're stored and the file tree gets the
 * blob. Where a server keeps none, binary files stay out of the sandbox.
 */
export class DocSync {
  readonly doc = new Y.Doc();
  private readonly socket: HocuspocusProviderWebsocket;
  private readonly provider: HocuspocusProvider;
  private readonly syncedPromise: Promise<void>;
  private agent: AgentChannel | null = null;
  private written = new Map<string, string>();
  private writtenBlobs = new Map<string, string>();
  private dirs = new Set<string>();
  private treeDirty = true;
  private readonly dirtyTexts = new Set<string>();
  private pathById = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private pushing: Promise<void> = Promise.resolve();
  /** Changes from the sandbox that aren't in the document yet, in the order they came. */
  private readonly arrived: AgentEvent[] = [];
  private incoming: Promise<void> = Promise.resolve();
  private warnedNotKept = false;
  /** Folders being opened up now: many files can be refused at once. */
  private opening: Promise<void> | null = null;

  constructor(
    private readonly roomId: string,
    private readonly options: { collabUrl: string; secret: string; files: StoredFiles; openFolders?: () => Promise<void> },
  ) {
    const name = filesDocName(roomId);
    this.socket = new HocuspocusProviderWebsocket({ url: options.collabUrl, WebSocketPolyfill: WebSocket as never });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.socket,
      name,
      document: this.doc,
      // Fresh on every (re)connect; valid for this one document only.
      token: () => signServiceToken(options.secret, { aud: "collab", sub: name }, 300),
    });
    this.provider.attach();
    this.syncedPromise = new Promise((resolve) => this.provider.on("synced", () => resolve()));

    const { nodes, contents } = maps(this.doc);
    nodes.observeDeep(() => {
      this.treeDirty = true;
      this.schedule();
    });
    contents.observeDeep((events) => {
      for (const event of events) {
        if (event.target === contents) this.treeDirty = true;
        else if (typeof event.path[0] === "string") this.dirtyTexts.add(event.path[0]);
      }
      this.schedule();
    });
  }

  /** Resolves once the room's current files have arrived from the collab server. */
  async synced(timeoutMs = 15_000): Promise<void> {
    await Promise.race([
      this.syncedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("could not load the room's files")), timeoutMs)),
    ]);
    if (!isInitialised(this.doc)) throw new Error("the room's files are not ready yet");
  }

  /**
   * Asks the agent to change the workspace. A program can make a folder only it may write in (`mkdir -m 755`), and the agent is another
   * user: the room's own user opens it up (openFolders), and the agent tries once more, so one folder can't stop the room's sync.
   */
  private async ask(agent: AgentChannel, op: AgentRequest, timeoutMs?: number): Promise<void> {
    try {
      await agent.request(op, timeoutMs);
    } catch (error) {
      if (!this.options.openFolders || !agent.alive || !(error instanceof Error) || !/\b(EACCES|EPERM)\b/.test(error.message)) throw error;
      this.opening ??= this.options.openFolders().finally(() => (this.opening = null));
      await this.opening;
      await agent.request(op, timeoutMs);
    }
  }

  /** Point at a (new) sandbox agent and bring its workspace in line with the room. */
  async attach(agent: AgentChannel): Promise<void> {
    await this.synced();
    const filled = this.pushing.then(() => this.fill(agent));
    this.pushing = filled.catch(() => undefined);
    await filled;
    // Only now is it the room's: one that couldn't be filled isn't, and the next to ask for the sandbox fills it.
    this.agent = agent;
    if (this.treeDirty || this.dirtyTexts.size) await this.flush();
  }

  private async fill(agent: AgentChannel): Promise<void> {
    // The files, and the note of what the sandbox has, from one moment: an edit made while they're on their way is still to push.
    const { files, blobs, dirs } = this.snapshot();
    this.written = new Map(files);
    this.writtenBlobs = new Map([...blobs].map(([path, blob]) => [path, blob.sha256]));
    this.dirs = new Set(dirs);
    this.dirtyTexts.clear();
    this.treeDirty = false;
    await this.ask(agent, { op: "reconcile", files: [...files.keys(), ...blobs.keys()], dirs: [...dirs] }, 60_000);
    // Sent back to back; the agent applies them in order.
    await Promise.all([
      ...[...dirs].sort().map((path) => this.ask(agent, { op: "mkdir", path })),
      ...[...files].map(([path, content]) => this.ask(agent, { op: "write", path, content })),
      ...[...blobs].map(([path, blob]) => this.writeBlob(agent, path, blob)),
    ]);
  }

  isAttachedTo(agent: AgentChannel | null): boolean {
    return agent !== null && this.agent === agent && agent.alive;
  }

  /**
   * Wait until this peer has every edit the caller had when they pressed Run
   * (their Yjs state vector). False if some never arrived (e.g. the caller is
   * offline); the run then uses what the server has.
   */
  waitFor(stateVectorBase64: string, timeoutMs = 4000): Promise<boolean> {
    return waitForEdits(this.doc, stateVectorBase64, timeoutMs);
  }

  /** Has History keep the files as they are now, before an agent changes them (nothing is kept twice: collab compares). */
  async checkpoint(timeoutMs = 10_000): Promise<void> {
    const request = randomUUID();
    let onAnswer: ((event: { payload: string }) => void) | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("History didn't answer.")), timeoutMs);
        onAnswer = ({ payload }) => {
          let answer: Partial<CheckpointReply>;
          try {
            answer = JSON.parse(payload) as Partial<CheckpointReply>;
          } catch {
            return;
          }
          if (answer.type !== "checkpoint" || answer.request !== request) return;
          if (answer.ok) resolve();
          else reject(new Error("error" in answer ? answer.error : "History couldn't save a checkpoint."));
        };
        this.provider.on("stateless", onAnswer);
        this.provider.sendStateless(JSON.stringify({ type: "checkpoint", request, kind: "pre_ai" } satisfies CheckpointRequest));
      });
    } finally {
      clearTimeout(timer);
      if (onAnswer) this.provider.off("stateless", onAnswer);
    }
  }

  /** Push pending changes now and wait until the sandbox has them. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pushing = this.pushing.then(() => this.push()).catch((error) => log.error("sync to sandbox failed", error));
    return this.pushing;
  }

  /** A change reported by the sandbox agent (a program or the terminal wrote a file). */
  applyFromSandbox(event: AgentEvent): void {
    this.arrived.push(event);
    // One of these for each change, and each takes in at least one: whoever waits for the last has them all.
    this.incoming = this.incoming.then(() => this.takeIn()).catch((error) => log.error("sync from sandbox failed", error));
  }

  /** Resolves when every change the sandbox has reported so far is in the document. */
  settled(): Promise<void> {
    return this.incoming;
  }

  destroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.provider.destroy();
    this.socket.destroy();
    this.doc.destroy();
  }

  /**
   * Those that came together are taken in together, as one edit. A program can make thousands of files, and where everything is in the room is found once
   * for all of them: finding it again for each kept the runner, which is every room's, busy for a minute and a half with 3,000.
   */
  private async takeIn(): Promise<void> {
    const events = this.arrived.splice(0, MOST_AT_ONCE);
    if (events.length === 0) return;
    const failed = (event: AgentEvent, error: unknown) => log.error(`sync from sandbox failed for ${"path" in event ? event.path : event.ev}`, error);
    // Binary files' bytes first: storing them takes a moment.
    const stored = new Map<AgentEvent, BlobRef>();
    for (const event of events) {
      if (event.ev !== "blob") continue;
      const blob = await this.store(event.path, Buffer.from(event.b64, "base64")).catch((error: unknown) => failed(event, error));
      if (blob) stored.set(event, blob);
    }
    const places = new Places(this.doc);
    this.doc.transact(() => {
      for (const event of events) {
        try {
          this.fromSandbox(event, places, stored.get(event));
        } catch (error) {
          failed(event, error);
        }
      }
    }, FROM_SANDBOX);
    await new Promise((resolve) => setImmediate(resolve));
  }

  private fromSandbox(event: AgentEvent, places: Places, blob?: BlobRef): void {
    if (event.ev === "file") {
      this.written.set(event.path, event.content);
      this.writtenBlobs.delete(event.path);
      const there = this.fileFor(event.path, event.content, places);
      if (there) setFileText(this.doc, there, event.content);
    } else if (event.ev === "blob" && blob) {
      this.written.delete(event.path);
      this.writtenBlobs.set(event.path, blob.sha256);
      const there = this.fileFor(event.path, blob, places);
      if (there) setBlob(this.doc, there, blob);
    } else if (event.ev === "removed") {
      this.written.delete(event.path);
      this.writtenBlobs.delete(event.path);
      const place = places.find(event.path);
      // A folder goes too, unless someone has put a file in it since.
      if (place?.kind === "file" || place?.files === 0) places.trash(event.path);
      // With the folders that were in it: still on the list, the next push would remove them from under whatever the program makes there now.
      if (place?.kind === "folder" && place.files === 0) for (const dir of this.dirs) if (dir === event.path || dir.startsWith(`${event.path}/`)) this.dirs.delete(dir);
    } else if (event.ev === "skipped") {
      log.info(`${event.path} stays in the sandbox only (${event.reason})`);
    }
  }

  /** The room's file for one of the sandbox's, made with this in it if there's none. Null where the room has a folder. */
  private fileFor(path: string, content: string | BlobRef, places: Places): string | null {
    this.addParents(path);
    const place = places.find(path) ?? places.called(path);
    if (place) return place.kind === "file" ? place.id : null;
    return places.create(path, content);
  }

  /** Keeps the bytes of a binary a program made. Null when they aren't kept. */
  private async store(path: string, bytes: Buffer): Promise<BlobRef | null> {
    if (bytes.byteLength > SANDBOX_BLOB_MAX_BYTES) return null;
    const blob: BlobRef = { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.byteLength, type: typeForName(path) };
    if (await this.options.files.put(blob, bytes)) return blob;
    this.warnNotKept(path);
    return null;
  }

  private addParents(path: string): void {
    for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) this.dirs.add(path.slice(0, i));
  }

  private warnNotKept(path: string): void {
    if (this.warnedNotKept) return;
    this.warnedNotKept = true;
    log.warn(`room ${this.roomId}: binary files need an object store (S3_*, in the API's settings); ${path} and others stay out of sync`);
  }

  /** Fetch a binary file's bytes and write them, unless the room has moved on by the time they arrive. */
  private async writeBlob(agent: AgentChannel, path: string, blob: BlobRef): Promise<void> {
    const bytes = await this.options.files.get(blob.sha256).catch((error: unknown) => {
      log.error(`could not fetch ${path} for the sandbox`, error);
      return undefined;
    });
    if (bytes === "not kept") return this.warnNotKept(path);
    if (bytes === null) log.warn(`room ${this.roomId}: ${path}'s bytes are missing from the object store`);
    if (!bytes) return;
    if (this.writtenBlobs.get(path) !== blob.sha256 || !agent.alive) return;
    await this.ask(agent, { op: "write", path, content: bytes.toString("base64"), encoding: "base64" }, 60_000);
  }

  /** Every file of the room as bytes (binary ones from where they're kept), for a copy outside the sandbox. */
  async exportFiles(): Promise<Array<{ path: string; data: Buffer }>> {
    const { files, blobs } = this.snapshot();
    const out: Array<{ path: string; data: Buffer }> = [...files].map(([path, text]) => ({ path, data: Buffer.from(text, "utf8") }));
    for (const [path, blob] of blobs) {
      const data = await this.options.files.get(blob.sha256).catch(() => null);
      if (Buffer.isBuffer(data)) out.push({ path, data });
    }
    return out;
  }

  private schedule(): void {
    if (!this.agent) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 80);
  }

  /** Every live text file (path → text), binary file (path → blob) and folder, as the room shows them. */
  private snapshot(): { files: Map<string, string>; blobs: Map<string, BlobRef>; dirs: Set<string> } {
    const files = new Map<string, string>();
    const blobs = new Map<string, BlobRef>();
    const dirs = new Set<string>();
    this.pathById = new Map();
    for (const node of flatten(listTree(this.doc))) {
      this.pathById.set(node.id, node.path);
      if (node.kind === "folder") dirs.add(node.path);
      else if (node.blob) blobs.set(node.path, node.blob);
      else files.set(node.path, textOf(this.doc, node.id)?.toString() ?? "");
    }
    return { files, blobs, dirs };
  }

  private async push(): Promise<void> {
    const agent = this.agent;
    if (!agent?.alive) return;
    const ops: Promise<void>[] = [];

    if (!this.treeDirty) {
      // Only text changed: rewrite just those files.
      for (const id of this.dirtyTexts) {
        const path = this.pathById.get(id);
        const content = textOf(this.doc, id)?.toString();
        if (path === undefined || content === undefined || this.written.get(path) === content) continue;
        this.written.set(path, content);
        ops.push(this.ask(agent, { op: "write", path, content }));
      }
      this.dirtyTexts.clear();
      await Promise.all(ops);
      return;
    }

    this.treeDirty = false;
    this.dirtyTexts.clear();
    const { files, blobs, dirs } = this.snapshot();
    // Removals first (a folder renamed to a file name must be gone first), deepest paths first.
    // A file that only switched between text and binary is overwritten, not removed.
    for (const path of [...this.written.keys()]) {
      if (files.has(path)) continue;
      this.written.delete(path);
      if (!blobs.has(path)) ops.push(this.ask(agent, { op: "delete", path }));
    }
    for (const path of [...this.writtenBlobs.keys()]) {
      if (blobs.has(path)) continue;
      this.writtenBlobs.delete(path);
      if (!files.has(path)) ops.push(this.ask(agent, { op: "delete", path }));
    }
    for (const dir of [...this.dirs].sort().reverse()) {
      if (dirs.has(dir)) continue;
      this.dirs.delete(dir);
      ops.push(this.ask(agent, { op: "delete", path: dir }));
    }
    for (const dir of [...dirs].sort()) {
      if (this.dirs.has(dir)) continue;
      this.dirs.add(dir);
      ops.push(this.ask(agent, { op: "mkdir", path: dir }));
    }
    for (const [path, content] of files) {
      if (this.written.get(path) === content) continue;
      this.written.set(path, content);
      ops.push(this.ask(agent, { op: "write", path, content }));
    }
    for (const [path, blob] of blobs) {
      if (this.writtenBlobs.get(path) === blob.sha256) continue;
      this.writtenBlobs.set(path, blob.sha256);
      ops.push(this.writeBlob(agent, path, blob));
    }
    await Promise.all(ops);
  }
}
