import type { Readable } from "node:stream";

import { signServiceToken } from "@codechatter/auth/service-token";
import type { AndroidAccept, AndroidLicence, AndroidStatus, AutomationRunnerInput, LighthouseInput } from "@codechatter/contracts";
import type { DatabaseKind, DatabaseStatus, CodebaseHits, DataSummary, DataSummaryInput, DevServerStatus, EvalInput, FlowInput, PipelineRunnerInput, LatexInput, AutomationInput, GitResponse, GitRunnerRequest, JudgeRunnerInput, KubeRequest, KubeResponse, LakehouseInput, McpInput, WerkInput, McpOutput, RoomAnalysis,
  RagRunnerInput, RoomCheck, RoomExportPage, RoomFilesOutput, RunnerEvent, RunnerRunInput, RunSnapshot, SandboxSize, SandboxStatus, WhenBrokeRunnerInput } from "@codechatter/contracts";
import { BadRequestException, ConflictException, HttpException, Inject, Injectable, Optional, ServiceUnavailableException } from "@nestjs/common";
import type { Redis } from "ioredis";

import type { FilesRequest } from "../agents/agent-tools.js";
import { ConnectionsVault } from "../automations/connections-vault.js";
import { resumeBase } from "../automations/resume-address.js";
import type { Env } from "../config/env.js";
import { heldBody } from "../common/held-body.js";
import { ENV, VALKEY } from "../infra/tokens.js";

/** Rooms that ran automations lately, by when: the automations' timer asks them which runs are waiting (automation-triggers.service.ts). */
export const RECENT_AUTOMATION_ROOMS = "automations:recent-rooms";

export type RunnerUser = { id: string; name: string };

export class RunnerUnavailableError extends Error {
  constructor() {
    super("Run isn't available right now: the runner service isn't reachable. In development, keep `pnpm dev` running with Docker Desktop started.");
  }
}

/** What a room's owner picked for its sandbox: the image ("default" is the server's) and the size. */
export type RoomSandbox = { image: "base" | "full" | "default"; size: SandboxSize };

/**
 * The API's client for apps/runner. The runner trusts nothing from browsers:
 * every call carries a 60-second service token for one room and one person,
 * minted here after the API has checked that person's room permissions.
 */
@Injectable()
export class RunnerClient {
  /** Each room's sandbox, as its settings say (RoomsService notes it on every check of a room). */
  private readonly sandboxes = new Map<string, Partial<RoomSandbox>>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(VALKEY) private readonly redis?: Redis,
    @Optional() private readonly vault?: ConnectionsVault,
  ) {}

  noteSandbox(roomId: string, sandbox: Partial<RoomSandbox>): void {
    this.sandboxes.set(roomId, { ...this.sandboxes.get(roomId), ...sandbox });
  }

  /** `mayRun`: for a preview, that they may run code here (ServiceClaims.run). */
  headers(roomId: string, user: RunnerUser, { mayRun = false }: { mayRun?: boolean } = {}): Record<string, string> {
    // The room's image and size go with every call: the runner starts its sandbox from them.
    const { image: img, size } = this.sandboxes.get(roomId) ?? {};
    const token = signServiceToken(this.env.SERVICE_SECRET, { aud: "runner", sub: roomId, uid: user.id, name: user.name, img, size, ...(mayRun && { run: true }) });
    return { authorization: `Bearer ${token}`, "content-type": "application/json" };
  }

  terminalUrl(roomId: string, session: string, cols: number, rows: number): string {
    const url = new URL(`/rooms/${roomId}/terminal`, this.env.RUNNER_URL.replace(/^http/, "ws"));
    url.search = new URLSearchParams({ session, cols: String(cols), rows: String(rows) }).toString();
    return url.toString();
  }

  /** A language server for one editor (the runner's lsp.ts). */
  lspUrl(roomId: string, language: string): string {
    const url = new URL(`/rooms/${roomId}/lsp`, this.env.RUNNER_URL.replace(/^http/, "ws"));
    url.searchParams.set("language", language);
    return url.toString();
  }

  /** The room's shared debug session; `drive` lets this person start, step and evaluate. */
  debugUrl(roomId: string, drive: boolean): string {
    const url = new URL(`/rooms/${roomId}/debug`, this.env.RUNNER_URL.replace(/^http/, "ws"));
    url.searchParams.set("mode", drive ? "drive" : "watch");
    return url.toString();
  }

  /** Start a run; yields the runner's events until the run exits. */
  async *start(roomId: string, user: RunnerUser, body: RunnerRunInput): AsyncGenerator<RunnerEvent> {
    const response = await this.call(`/rooms/${roomId}/runs`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (!response.ok || !response.body) throw new RunnerUnavailableError();
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      for (let i = buffer.indexOf("\n"); i !== -1; i = buffer.indexOf("\n")) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (line.trim()) yield JSON.parse(line) as RunnerEvent;
      }
    }
  }

  async stop(roomId: string, user: RunnerUser): Promise<void> {
    await this.call(`/rooms/${roomId}/runs/stop`, { method: "POST", headers: this.headers(roomId, user), body: "{}" });
  }

  async input(roomId: string, user: RunnerUser, runId: string, data: string): Promise<boolean> {
    const response = await this.call(`/rooms/${roomId}/runs/input`, {
      method: "POST",
      headers: this.headers(roomId, user),
      body: JSON.stringify({ runId, data }),
    });
    return response.ok;
  }

  /** End someone's terminal sessions in the room's sandbox, if it's running. */
  async closeTerminals(roomId: string, user: RunnerUser, sessionPrefix: string): Promise<void> {
    await this.call(`/rooms/${roomId}/terminals/close`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify({ sessionPrefix }) });
  }

  async snapshot(roomId: string, user: RunnerUser): Promise<RunSnapshot> {
    const response = await this.call(`/rooms/${roomId}/runs/current`, { headers: this.headers(roomId, user) });
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as RunSnapshot;
  }

  /** Run test cases; the response body streams NDJSON JudgeEvents. */
  async judge(roomId: string, user: RunnerUser, input: JudgeRunnerInput): Promise<AsyncIterable<Uint8Array>> {
    const response = await this.call(`/rooms/${roomId}/judge`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (!response.ok || !response.body) throw new RunnerUnavailableError();
    return heldBody(response);
  }

  async whenBroke(roomId: string, user: RunnerUser, input: WhenBrokeRunnerInput, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>> {
    const response = await this.call(`/rooms/${roomId}/when-broke`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input), signal });
    if (!response.ok || !response.body) throw new RunnerUnavailableError();
    return heldBody(response);
  }

  async status(roomId: string, user: RunnerUser): Promise<SandboxStatus> {
    const response = await this.call(`/rooms/${roomId}/sandbox`, { headers: this.headers(roomId, user) });
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as SandboxStatus;
  }

  async restart(roomId: string, user: RunnerUser): Promise<void> {
    const response = await this.call(`/rooms/${roomId}/sandbox/restart`, { method: "POST", headers: this.headers(roomId, user), body: "{}" });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error);
    if (!response.ok) throw new RunnerUnavailableError();
  }

  /** Let the room's sandbox reach package registries for `minutes` (ADR 0007). */
  async allowInstalls(roomId: string, user: RunnerUser, minutes: number): Promise<NonNullable<SandboxStatus["installs"]>> {
    const response = await this.call(`/rooms/${roomId}/sandbox/installs`, { method: "PUT", headers: this.headers(roomId, user), body: JSON.stringify({ minutes }) });
    // The runner explains a proxy that can't start; pass that on.
    if (response.status === 503) throw new ServiceUnavailableException(((await response.json().catch(() => ({}))) as { error?: string }).error);
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as NonNullable<SandboxStatus["installs"]>;
  }

  /** The room's databases, with their connections (the caller decides who sees those). */
  async databases(roomId: string, user: RunnerUser): Promise<DatabaseStatus[]> {
    const response = await this.call(`/rooms/${roomId}/databases`, { headers: this.headers(roomId, user) });
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as DatabaseStatus[];
  }

  /** Start, stop, reset or delete one of the room's databases; answers with all of them. */
  async changeDatabase(roomId: string, user: RunnerUser, kind: DatabaseKind, change: "start" | "stop" | "reset" | "delete"): Promise<DatabaseStatus[]> {
    const path = `/rooms/${roomId}/databases/${kind}${change === "stop" || change === "reset" ? `/${change}` : ""}`;
    const response = await this.call(path, { method: change === "delete" ? "DELETE" : "POST", headers: this.headers(roomId, user), ...(change !== "delete" && { body: "{}" }) });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error);
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as DatabaseStatus[];
  }

  /**
   * The query console and table browser for one database. A database that
   * isn't running, or a request it can't take, comes back as the runner's own
   * words.
   */
  async databaseTool<T>(roomId: string, user: RunnerUser, kind: DatabaseKind, action: "query" | "tables" | "schema" | "preview" | "change" | "nearest" | "meaning", body?: unknown): Promise<T> {
    const response = await this.call(`/rooms/${roomId}/databases/${kind}/${action}`, {
      method: body === undefined ? "GET" : "POST",
      headers: this.headers(roomId, user),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as T;
  }

  /**
   * Backups out and files in, streamed: the runner's own response, or what
   * went wrong in its words.
   */
  async databaseStream(roomId: string, user: RunnerUser, kind: DatabaseKind, action: string, init: RequestInit & { duplex?: "half" }): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/databases/${kind}/${action}`, { ...init, headers: { ...this.headers(roomId, user), ...(init.headers as Record<string, string>) } });
    if ([400, 404, 409, 411, 413].includes(response.status)) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw new HttpException(message ?? "The database couldn't do that.", response.status);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return response;
  }

  /** The dev server from .codechatter/room.json: its status (GET), (re)start it (POST) or stop it (DELETE). */
  async dev(roomId: string, user: RunnerUser, method: "GET" | "POST" | "DELETE"): Promise<DevServerStatus> {
    const response = await this.call(`/rooms/${roomId}/dev`, { method, headers: this.headers(roomId, user), ...(method === "POST" && { body: "{}" }) });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error);
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as DevServerStatus;
  }

  /**
   * A notebook's kernel: run cells, interrupt, restart or shut down. Answers with the
   * kernel's status; the cells' outputs arrive in the room's files document.
   */
  async notebook(roomId: string, user: RunnerUser, fileId: string, action: "run" | "interrupt" | "restart" | "shutdown", body: object = {}): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/notebooks/${fileId}/${action}`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** A file's text through its language's formatter in the sandbox; a formatter's refusal comes back in its words. */
  async format(roomId: string, user: RunnerUser, body: { path: string; language: string; text: string; tabSize: number; insertSpaces: boolean }): Promise<{ text: string }> {
    const response = await this.call(`/rooms/${roomId}/format`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as { text: string };
  }

  /** The room's SQLite or DuckDB files (runner: sqlite.ts, duckdb.ts): the list, or a file's tables, what they're made of, a query, a page of rows or a change to them. */
  async fileDatabase<T>(engine: "sqlite" | "duckdb", roomId: string, user: RunnerUser, action: "files" | "tables" | "schema" | "query" | "preview" | "change", body?: unknown): Promise<T> {
    const response = await this.call(`/rooms/${roomId}/${engine}${action === "files" ? "" : `/${action}`}`, {
      method: body === undefined ? "GET" : "POST",
      headers: this.headers(roomId, user),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as T;
  }

  /** A SQLite or DuckDB file's backup, table download or load, streamed as for the servers' (`action` carries its query string). */
  async fileDatabaseStream(engine: "sqlite" | "duckdb", roomId: string, user: RunnerUser, action: string, init: RequestInit & { duplex?: "half" }): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/${engine}/${action}`, { ...init, headers: { ...this.headers(roomId, user), ...(init.headers as Record<string, string>) } });
    if ([400, 404, 409, 411, 413].includes(response.status)) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw new HttpException(message ?? "The database couldn't do that.", response.status);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return response;
  }

  /** The Analysis tool's report on the whole room, from real tools in its sandbox (runner: analysis.ts). */
  /** A room's Delta tables and MLflow runs (apps/runner/src/lakehouse.ts). */
  async lakehouse(roomId: string, input: LakehouseInput, user: RunnerUser): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/lakehouse`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "It couldn't read the lakehouse.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** A room's dbt project (apps/runner/src/flow.ts). */
  async flow(roomId: string, input: FlowInput, user: RunnerUser): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/flow`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "It couldn't read the project.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** A room's pipelines (apps/runner/src/pipelines.ts). */
  async pipelines(roomId: string, input: PipelineRunnerInput, user: RunnerUser): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/pipelines`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "It couldn't read the pipelines.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** What a pipeline's step kept: a zip, to pass on (sandbox/send-download.ts). */
  async pipelineKept(roomId: string, run: string, step: string, user: RunnerUser): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/pipelines/kept?${new URLSearchParams({ run, step })}`, { headers: this.headers(roomId, user) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "Its files couldn't be read.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response;
  }

  /** A flow run by Activepieces' engine in the sandbox (apps/runner/src/automations.ts). */
  async automations(roomId: string, input: AutomationInput | AutomationRunnerInput, user: RunnerUser): Promise<unknown> {
    // Where a run that waits for a call is carried on from: the API's own address, whatever a browser sent. And the room's connections, opened here for
    // this run only (automations/connections.ts): what a browser sent as connections is never used.
    // And the hosts its owner turned on for them, which the room's proxy lets through (the runner sees to it), and the room's variables.
    const given = input.op === "run" || input.op === "resume" || input.op === "poll" || input.op === "test-connection" ? ((await this.vault?.forRun(roomId)) ?? { connections: {}, internet: [], variables: {} }) : null;
    const body =
      input.op === "run" || input.op === "poll"
        ? { ...input, resumeBase: resumeBase(this.env, roomId), connections: given!.connections, internet: given!.internet, variables: given!.variables }
        : input.op === "resume"
          ? { ...input, connections: given!.connections, internet: given!.internet, variables: given!.variables }
          : input.op === "test-connection"
            ? { ...input, internet: given!.internet }
            : input;
    if (input.op === "run" || input.op === "resume") void this.redis?.zadd(RECENT_AUTOMATION_ROOMS, Date.now(), roomId).catch(() => {});
    const response = await this.call(`/rooms/${roomId}/automations`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "It couldn't reach the automation.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** The hosts the room's automations may reach, now: the room's proxy follows (apps/runner/src/egress.ts). */
  async internet(roomId: string, hosts: string[], user: RunnerUser): Promise<void> {
    const response = await this.call(`/rooms/${roomId}/sandbox/services`, { method: "PUT", headers: this.headers(roomId, user), body: JSON.stringify({ hosts }) });
    if (!response.ok) throw new RunnerUnavailableError();
  }

  /** The Android SDK's licence in the room (apps/runner/src/android.ts): whether it's accepted, what it says, and accepting it. */
  androidStatus(roomId: string, user: RunnerUser): Promise<AndroidStatus> {
    return this.android(roomId, user, "", { method: "GET" });
  }
  androidLicence(roomId: string, user: RunnerUser): Promise<AndroidLicence> {
    return this.android(roomId, user, "/licence", { method: "GET" });
  }
  acceptAndroid(roomId: string, input: AndroidAccept, user: RunnerUser): Promise<AndroidStatus> {
    return this.android(roomId, user, "/licence", { method: "PUT", body: JSON.stringify(input) });
  }
  /** One of the apps builds have made, as it's read. */
  androidApp(roomId: string, path: string, user: RunnerUser): Promise<Response> {
    return this.askAndroid(roomId, user, `/app?${new URLSearchParams({ path })}`, { method: "GET" });
  }
  private async android<T>(roomId: string, user: RunnerUser, path: string, init: RequestInit): Promise<T> {
    return (await (await this.askAndroid(roomId, user, path, init)).json()) as T;
  }
  private async askAndroid(roomId: string, user: RunnerUser, path: string, init: RequestInit): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/sandbox/android${path}`, { ...init, headers: this.headers(roomId, user) });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The Android SDK couldn't be looked at.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response;
  }

  /** Lighthouse on one of the room's servers (apps/runner/src/lighthouse.ts). */
  async lighthouse(roomId: string, input: LighthouseInput, user: RunnerUser): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/lighthouse`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "Lighthouse couldn't run.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** A .tex file built with TeX Live (apps/runner/src/latex.ts). */
  async latex(roomId: string, input: LatexInput, user: RunnerUser): Promise<unknown> {
    const response = await this.call(`/rooms/${roomId}/latex`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "It couldn't run LaTeX.");
    if (!response.ok) throw new RunnerUnavailableError();
    return response.json();
  }

  /** DuckDB's numbers for a table of results (apps/runner/src/data-summary.ts). */
  async dataSummary(roomId: string, input: DataSummaryInput, user: RunnerUser): Promise<DataSummary> {
    const response = await this.call(`/rooms/${roomId}/data-summary`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The numbers couldn't be worked out.");
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as DataSummary;
  }

  /** A call to an MCP server in the sandbox (apps/runner/src/mcp.ts). */
  async mcp(roomId: string, input: McpInput, user: RunnerUser): Promise<McpOutput> {
    const response = await this.call(`/rooms/${roomId}/mcp`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available.");
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as McpOutput;
  }

  /** What a search of the room's files found (apps/runner/src/rag.ts). */
  async retrieve(roomId: string, input: RagRunnerInput, user: RunnerUser): Promise<CodebaseHits> {
    const response = await this.call(`/rooms/${roomId}/rag`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 409 || response.status === 422) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The search couldn't run.");
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as CodebaseHits;
  }

  /** A prompt's evals; the response body streams NDJSON EvalEvents. */
  async evals(roomId: string, input: EvalInput, user: RunnerUser, signal: AbortSignal): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/evals`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input), signal });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available.");
    if (!response.ok || !response.body) throw new RunnerUnavailableError();
    return response;
  }

  /** A task for Werk in the room's sandbox (apps/runner/src/werk.ts); the response body streams NDJSON WerkEvents. */
  async werk(roomId: string, input: WerkInput, user: RunnerUser, signal: AbortSignal): Promise<Response> {
    const response = await this.call(`/rooms/${roomId}/werk`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input), signal });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available.");
    if (!response.ok || !response.body) throw new RunnerUnavailableError();
    return response;
  }

  /** What someone's own agent does with a room's files (runner: room-files.ts). */
  async files(roomId: string, input: FilesRequest, user: RunnerUser): Promise<RoomFilesOutput> {
    const response = await this.call(`/rooms/${roomId}/files`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(input) });
    if (response.status === 400 || response.status === 409) return { ok: false, text: ((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available." };
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as RoomFilesOutput;
  }

  /** A command's output as it prints, as LiveCommandLines, until it ends or `signal` stops it. Or why it couldn't start. */
  async liveCommand(roomId: string, input: Extract<FilesRequest, { op: "command" }>, user: RunnerUser, signal: AbortSignal): Promise<RoomFilesOutput | Readable> {
    const response = await this.call(`/rooms/${roomId}/files`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify({ ...input, live: true }), signal });
    if (response.headers.get("content-type")?.includes("ndjson")) return heldBody(response);
    if (response.status === 400 || response.status === 409) return { ok: false, text: ((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available." };
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as RoomFilesOutput;
  }

  /** A page of a room's files in full, or `only` the ones that hold secrets, from its live document: the runner neither starts nor keeps up a sandbox for it. */
  async exportFiles(roomId: string, after: string | undefined, user: RunnerUser, signal: AbortSignal, only?: "private"): Promise<RoomExportPage> {
    const response = await this.call(`/rooms/${roomId}/files`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify({ op: "export", after, only }), signal });
    const page = response.ok ? ((await response.json()) as RoomFilesOutput).data?.export : undefined;
    if (!page) throw new RunnerUnavailableError();
    return page;
  }

  async analysis(roomId: string, user: RunnerUser): Promise<RoomAnalysis> {
    const response = await this.call(`/rooms/${roomId}/analysis`, { method: "POST", headers: this.headers(roomId, user), body: "{}" });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The sandbox isn't available.");
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as RoomAnalysis;
  }

  /** Check the whole room with the project-wide checkers in its sandbox (runner: check.ts). */
  async check(roomId: string, user: RunnerUser): Promise<RoomCheck> {
    const response = await this.call(`/rooms/${roomId}/check`, { method: "POST", headers: this.headers(roomId, user), body: "{}" });
    if (response.status === 409) throw new ConflictException(((await response.json().catch(() => ({}))) as { error?: string }).error);
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as RoomCheck;
  }

  /** Git in the room's sandbox (runner: git.ts). */
  async git(roomId: string, user: RunnerUser, body: GitRunnerRequest): Promise<GitResponse> {
    const response = await this.call(`/rooms/${roomId}/git`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as GitResponse;
  }

  /** The Kubernetes panel's requests, to the playground in the room's sandbox (runner: kube.ts). */
  async kube(roomId: string, user: RunnerUser, body: KubeRequest): Promise<KubeResponse> {
    const response = await this.call(`/rooms/${roomId}/kube`, { method: "POST", headers: this.headers(roomId, user), body: JSON.stringify(body) });
    if (response.status === 400 || response.status === 409) {
      const message = ((await response.json().catch(() => ({}))) as { error?: string }).error;
      throw response.status === 400 ? new BadRequestException(message) : new ConflictException(message);
    }
    if (!response.ok) throw new RunnerUnavailableError();
    return (await response.json()) as KubeResponse;
  }

  /** The room was deleted: the runner removes its containers, volumes and network. */
  async destroyRoom(roomId: string, user: RunnerUser): Promise<void> {
    const response = await this.call(`/rooms/${roomId}`, { method: "DELETE", headers: this.headers(roomId, user) });
    if (!response.ok) throw new RunnerUnavailableError();
  }

  /** Housekeeping: the rooms that exist, so the runner removes what's left of any others. Answers with the rooms it cleared. */
  async prune(rooms: string[]): Promise<string[]> {
    const token = signServiceToken(this.env.SERVICE_SECRET, { aud: "runner", sub: "maintenance" });
    const response = await this.call("/maintenance/prune", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ rooms }),
    });
    if (!response.ok) throw new RunnerUnavailableError();
    return ((await response.json()) as { removed: string[] }).removed;
  }

  async stopInstalls(roomId: string, user: RunnerUser): Promise<void> {
    const response = await this.call(`/rooms/${roomId}/sandbox/installs`, { method: "DELETE", headers: this.headers(roomId, user) });
    if (!response.ok) throw new RunnerUnavailableError();
  }

  private async call(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(new URL(path, this.env.RUNNER_URL), init);
    } catch {
      throw new RunnerUnavailableError();
    }
  }
}
