import { verifyServiceToken, type ServiceClaims } from "@codechatter/auth/service-token";
import {
  DATA_LIMITS,
  DATABASE_KINDS,
  DataSummaryInput,
  DuckdbChangeInput,
  DuckdbPreviewInput,
  DuckdbQueryInput,
  DuckdbTarget,
  EVAL_LIMITS,
  EvalInput,
  GitRunnerRequest,
  INSTALLS_MINUTES,
  JudgeRunnerInput,
  KubeRequest,
  AutomationRunnerInput,
  FlowInput,
  LakehouseInput,
  LatexInput,
  LighthouseInput,
  PipelineRunId,
  PipelineRunnerInput,
  PipelineStepId,
  McpInput,
  RoomFilesInput,
  AGENT_LIMITS,
  WerkInput,
  type WerkEvent,
  QueryInput,
  RagRunnerInput,
  RoomCode,
  RunInput,
  RunnerRunInput,
  RowChangeInput,
  SqliteChangeInput,
  SqlitePreviewInput,
  SqliteQueryInput,
  SqliteTarget,
  TablePreviewInput,
  MeaningRunnerInput,
  NearestRunnerInput,
  AndroidAccept,
  AndroidAppFile,
  type AndroidStatus,
  type EvalEvent,
  type PipelineRun,
  type PipelineStatus,
  type JudgeEvent,
  type RunnerEvent,
  type SandboxStatus,
  type TableView,
  WhenBrokeRunnerInput,
  WHEN_BROKE_LIMITS,
  type WhenBrokeEvent,
  RUN_WITH_OLDER_FILES,
} from "@codechatter/contracts";
import { findByPath, textOf } from "@codechatter/workspace-model";
import type Docker from "dockerode";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable, type Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";

import { analyseRoom } from "./analysis.js";
import { checkRoom } from "./check.js";
import { devStatus, runContext, startDev, stopDev } from "./dev-server.js";
import { GitError, runGit } from "./git.js";
import type { Download } from "./databases.js";
import { duckdbChange, duckdbFiles, duckdbPreview, duckdbQuery, duckdbSchema, duckdbTables, openDuckdbDump, openDuckdbExport } from "./duckdb.js";
import type { Env } from "./env.js";
import { judge } from "./judge.js";
import { log, messageOf } from "./log.js";
import { embedder, makeSearchable, MeaningError, nearest } from "./meaning.js";
import { configureRunnerCollectors, serveMetrics } from "./metrics.js";
import { DataSummaryError, summarizeData } from "./data-summary.js";
import { EvalError, runEvals } from "./evals.js";
import { askAutomations, AutomationError } from "./automations.js";
import { askFlow, FlowError } from "./flow.js";
import { askPipelines, openKept, PipelineError, PipelineWatch } from "./pipelines.js";
import { sendPipelineEnd } from "./room-events.js";
import { askLakehouse, LakehouseError } from "./lakehouse.js";
import { acceptAndroid, AndroidError, androidLicence, androidStatus, openApp } from "./android.js";
import { askLatex, LatexError } from "./latex.js";
import { askLighthouse, LighthouseError } from "./lighthouse.js";
import { callMcp } from "./mcp.js";
import { runWerk, WerkError } from "./werk.js";
import { trialOf } from "./when-broke-box.js";
import { liveCommand, roomFiles } from "./room-files.js";
import { RagError, searchCodebase } from "./rag.js";
import { PREVIEW_PATH, proxyPreviewHttp, proxyPreviewUpgrade, requestUrl } from "./preview.js";
import type { RoomRegistry } from "./room-session.js";
import { placeBlock, readPageBlock } from "./page-blocks.js";
import { RunError } from "./runs.js";
import { hasOwnKernel } from "./runtime.js";
import { FormatError, formatText, MAX_FORMAT_BYTES } from "./format.js";
import { KubeError, kubeApply, kubeCheck, kubeDelete, kubeObject, kubePower, kubeResources, kubeStatus } from "./kube.js";
import { LANGUAGE_SERVERS, MAX_LSP_MESSAGE, openLanguageServer } from "./lsp.js";
import { NotebookError } from "./notebooks.js";
import { SandboxUnavailableError } from "./sandbox.js";
import { LABEL_MANAGED, LABEL_NAMESPACE, LABEL_ROLE, LABEL_ROOM } from "./sandbox.js";
import { FileDatabaseError, loadIntoSqlite, openSqliteDump, openSqliteExport, sqliteChange, sqliteFiles, sqlitePreview, sqliteQuery, sqliteSchema, sqliteTables } from "./sqlite.js";
import { RowChangeError } from "./table-sql.js";
import { closeTerminals, openTerminal } from "./terminal.js";

/**
 * Internal HTTP API, called only by apps/api (never by browsers). Every call
 * carries a service token minted for exactly one room and one person
 * (aud "runner", sub = room id, uid = user); the API has already checked the
 * person's room permissions.
 *
 *   GET  /healthz                   { status, driver, namespace, runtime, ownKernel, disk }
 *   DELETE /rooms/:id               the room was deleted: its containers, volumes and network go
 *   POST /maintenance/prune         { rooms } the rooms that exist (a "maintenance" token); the rest are removed
 *   POST /rooms/:id/runs            start; streams NDJSON RunnerEvents
 *   POST /rooms/:id/runs/stop
 *   POST /rooms/:id/runs/input      { runId, data }
 *   GET  /rooms/:id/runs/current    RunSnapshot
 *   POST /rooms/:id/judge           run test cases against a file; streams NDJSON JudgeEvents
 *   POST /rooms/:id/when-broke      find the edit after which a command stopped working; streams NDJSON WhenBrokeEvents
 *   GET  /rooms/:id/sandbox         SandboxStatus (ports, CPU, memory, processes, disk, installs)
 *   POST /rooms/:id/sandbox/restart
 *   POST /rooms/:id/terminals/close  { sessionPrefix }
 *   PUT  /rooms/:id/sandbox/installs  { minutes } allow package installs (ADR 0007)
 *   DELETE /rooms/:id/sandbox/installs
 *   GET  /rooms/:id/sandbox/android  AndroidStatus (its SDK's licence, what builds have downloaded, and the apps they made)
 *   GET|PUT /rooms/:id/sandbox/android/licence  what the licence says today; { hash } accepts it
 *   GET  /rooms/:id/sandbox/android/app?path=  one of those apps, as a download
 *   GET|POST|DELETE /rooms/:id/dev  the dev server from .codechatter/room.json: status, (re)start, stop
 *   GET  /rooms/:id/databases       DatabaseStatus[] (with connections; the API filters them)
 *   POST /rooms/:id/databases/:kind start one (returns at once; the list follows it)
 *   POST /rooms/:id/databases/:kind/stop    keeps its data
 *   DELETE /rooms/:id/databases/:kind       deletes its data
 *   POST /rooms/:id/databases/:kind/query   { query } QueryResult (the console)
 *   GET  /rooms/:id/databases/:kind/tables  DatabaseTable[] (the table browser)
 *   GET  /rooms/:id/databases/:kind/schema  DatabaseSchema: tables with columns, keys, indexes and rows (database-schema.ts)
 *   POST /rooms/:id/databases/:kind/change  { name, schema?, change } RowChangeResult: a row added, changed or deleted
 *   POST /rooms/:id/databases/postgres/nearest  { name, schema?, near, offset?, filters?, model } NearestResult: rows by meaning (meaning.ts)
 *   POST /rooms/:id/databases/postgres/meaning  { name, schema?, column, again?, model } MeaningProgress: one round of reading a text column
 *   POST /rooms/:id/lakehouse                LakehouseInput      a room's Delta tables and MLflow runs
 *   POST /rooms/:id/flow                     FlowInput           a room's dbt project: its graph, builds and data
 *   GET  /rooms/:id/pipelines/kept           ?run=&step= what a pipeline's step kept, as a zip
 *   POST /rooms/:id/pipelines                PipelineRunnerInput a room's pipelines: their files, runs, output, and answers to what they ask
 *   POST /rooms/:id/latex                    LatexInput          a .tex file built with TeX Live, its result and its PDF
 *   POST /rooms/:id/lighthouse               LighthouseInput     Lighthouse on one of the room's servers: scores, what failed, its report
 *   POST /rooms/:id/automations              AutomationRunnerInput  a flow run by Activepieces' engine, its progress and its history
 *   POST /rooms/:id/data-summary             DataSummaryInput    DataSummary (DuckDB's numbers for a table)
 *   POST /rooms/:id/mcp                      McpInput            McpOutput (the MCP Inspector in the sandbox)
 *   POST /rooms/:id/rag                      RagRunnerInput      CodebaseHits (a search of the room's files)
 *   POST /rooms/:id/evals                    EvalInput           NDJSON EvalEvents (promptfoo in the sandbox)
 *   POST /rooms/:id/werk                     WerkInput           NDJSON WerkEvents (n8n's Werk in the sandbox)
 *   POST /rooms/:id/files                    RoomFilesInput      RoomFilesOutput (a person's own agent, through the API's MCP address)
 *   POST /rooms/:id/databases/:kind/preview { name, schema?, offset?, sort?, filters? } QueryResult: a page of rows
 *   GET  /rooms/:id/databases/:kind/export?view=  a whole table as CSV (MongoDB: JSON lines), streamed; view is what preview takes, as JSON
 *   GET  /rooms/:id/databases/:kind/dump    a backup, streamed
 *   POST /rooms/:id/databases/:kind/load    a file (the body, or ?path= one of the room's) run through its client
 *   POST /rooms/:id/databases/:kind/reset   delete its data and start it again
 *   POST /rooms/:id/notebooks/:fileId/run   { cellIds, stateVector? } run cells in the notebook's kernel (outputs go into the room's files document)
 *   POST /rooms/:id/notebooks/:fileId/interrupt|restart|shutdown
 *   POST /rooms/:id/format                { path, language, text, tabSize, insertSpaces } the text through the language's formatter (format.ts)
 *   POST /rooms/:id/kube                  { op, … } the Kubernetes playground: status, up, down, resources, object, apply, delete, and check (kubeconform, no cluster needed) (kube.ts)
 *   GET  /rooms/:id/sqlite                SqliteFile[]: the SQLite files in the sandbox (sqlite.ts)
 *   POST /rooms/:id/sqlite/tables|schema|query|preview|change   { path, … } one file's tables, what they're made of, a query, a page of rows, a row changed
 *   GET  /rooms/:id/sqlite/export?view=   a table as CSV, streamed
 *   GET  /rooms/:id/sqlite/dump?path=     a backup as SQL, streamed
 *   POST /rooms/:id/sqlite/load?path=     SQL (the body, or &file= one of the room's) run into it
 *   POST /rooms/:id/analysis              RoomAnalysis: real analysis tools over the room, in its sandbox (analysis.ts)
 *   POST /rooms/:id/check                 RoomCheck: the project-wide checkers over the room's files (check.ts)
 *   POST /rooms/:id/git                   { request, author? } git in the sandbox: status, init, stage, unstage, discard, commit, show, log, branches, checkout (git.ts)
 *   GET  /rooms/:id/duckdb                DuckdbListing: DuckDB files and data files (CSV, Parquet, JSON) in the sandbox (duckdb.ts)
 *   POST /rooms/:id/duckdb/tables|schema|query|preview|change   { path?, … } as for SQLite; without a path, DuckDB over the room's data files
 *   ANY  /rooms/:id/preview/:port/* dev-server preview (HTTP and WebSocket)
 *   WS   /rooms/:id/terminal?session=&cols=&rows=
 *   WS   /rooms/:id/lsp?language=           a language server for one editor (lsp.ts)
 *   WS   /rooms/:id/debug?mode=drive|watch    the room's shared debug session (debug.ts)
 */

/** Biggest file a database loads in one go. */
const MAX_LOAD_BYTES = 64 * 1024 * 1024;
/** Biggest query or row change sent as JSON. */
const MAX_CHANGE_BYTES = 1024 * 1024;

export function createRunnerServer(deps: { env: Env; docker: Docker; rooms: RoomRegistry }) {
  const { env, rooms } = deps;
  const pipelines = new PipelineWatch();

  const authorize = (req: IncomingMessage, roomId: string): ServiceClaims | null => {
    const header = req.headers.authorization ?? "";
    const claims = verifyServiceToken(env.SERVICE_SECRET, header.replace(/^Bearer /, ""), "runner");
    if (!claims || claims.sub !== roomId || !claims.uid) return null;
    // The API names the room's image and size with every call; the sandbox has them from its next start.
    deps.rooms.noteSandbox(roomId, claims);
    return claims;
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (error instanceof SandboxUnavailableError && !res.headersSent) return json(res, 409, { error: error.message });
      log.error(`${req.method} ${req.url}`, error);
      if (!res.headersSent) json(res, 500, { error: "The runner hit an unexpected error." });
      else res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = requestUrl(req.url);
    if (!url) return json(res, 400, { error: "That isn't an address here." });
    if (url.pathname === "/metrics") return serveMetrics(req, res, env);
    // Housekeeping from the API: the rooms that exist, so what's left of the others can go.
    if (req.method === "POST" && url.pathname === "/maintenance/prune") {
      const claims = verifyServiceToken(env.SERVICE_SECRET, (req.headers.authorization ?? "").replace(/^Bearer /, ""), "runner");
      if (claims?.sub !== "maintenance") return json(res, 401, { error: "Not allowed." });
      const body = z.object({ rooms: z.array(RoomCode) }).safeParse(await readJson(req, 16 * 1024 * 1024));
      if (!body.success) return json(res, 400, { error: "Send the rooms that exist." });
      return json(res, 200, { removed: await rooms.prune(body.data.rooms) });
    }
    // A room was deleted: its containers, volumes and network go too.
    const deleted = /^\/rooms\/([A-Z0-9]{6})$/.exec(url.pathname);
    if (deleted && req.method === "DELETE") {
      if (!authorize(req, deleted[1]!)) return json(res, 401, { error: "Not allowed." });
      await rooms.destroy(deleted[1]!);
      return json(res, 200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/healthz") {
      // What the driver runs rooms on: Docker, or the cluster (which then needs no Docker at all).
      const up = rooms.kube ? await rooms.kube.core.listNamespace({ limit: 1 }).then(() => true, () => false) : await deps.docker.ping().then(() => true, () => false);
      const status = up ? "ok" : rooms.kube ? "kubernetes unavailable" : "docker unavailable";
      return json(res, status === "ok" ? 200 : 503, { status, driver: env.RUNNER_DRIVER, namespace: env.SANDBOX_NAMESPACE, runtime: env.SANDBOX_RUNTIME || null, ownKernel: hasOwnKernel(env), disk: rooms.disk && { freeMb: rooms.disk.freeMb, low: rooms.disk.low } });
    }

    const preview = PREVIEW_PATH.exec(url.pathname);
    if (preview) {
      const port = Number(preview[2]);
      const claims = authorize(req, preview[1]!);
      if (!claims || port < 1 || port > 65535) return json(res, 401, { error: "Not allowed." });
      return proxyPreviewHttp(rooms.get(preview[1]!), { port, mayRun: claims.run === true }, `${preview[3] ?? "/"}${url.search}`, req, res);
    }

    const database = /^\/rooms\/([A-Z0-9]{6})\/databases(?:\/([a-z]+)(?:\/(stop|query|tables|schema|preview|change|export|dump|load|reset|nearest|meaning))?)?$/.exec(url.pathname);
    if (database) return handleDatabases(req, res, url, database[1]!, database[2], database[3]);

    const notebook = /^\/rooms\/([A-Z0-9]{6})\/notebooks\/([a-zA-Z0-9-]{8,64})\/(run|interrupt|restart|shutdown)$/.exec(url.pathname);
    if (notebook && req.method === "POST") return handleNotebook(req, res, notebook[1]!, notebook[2]!, notebook[3]!);

    const format = /^\/rooms\/([A-Z0-9]{6})\/format$/.exec(url.pathname);
    if (format && req.method === "POST") return handleFormat(req, res, format[1]!);
    const kube = /^\/rooms\/([A-Z0-9]{6})\/kube$/.exec(url.pathname);
    if (kube && req.method === "POST") return handleKube(req, res, kube[1]!);
    const sqlite = /^\/rooms\/([A-Z0-9]{6})\/sqlite(?:\/(tables|schema|query|preview|change|export|dump|load))?$/.exec(url.pathname);
    if (sqlite) return handleSqlite(req, res, url, sqlite[1]!, sqlite[2]);
    const check = /^\/rooms\/([A-Z0-9]{6})\/check$/.exec(url.pathname);
    if (check && req.method === "POST") return handleCheck(req, res, check[1]!);
    const analysis = /^\/rooms\/([A-Z0-9]{6})\/analysis$/.exec(url.pathname);
    if (analysis && req.method === "POST") return handleAnalysis(req, res, analysis[1]!);
    const mcp = /^\/rooms\/([A-Z0-9]{6})\/mcp$/.exec(url.pathname);
    if (mcp && req.method === "POST") return handleMcp(req, res, mcp[1]!);
    const lakehouse = /^\/rooms\/([A-Z0-9]{6})\/lakehouse$/.exec(url.pathname);
    if (lakehouse && req.method === "POST") return handleLakehouse(req, res, lakehouse[1]!);
    const flow = /^\/rooms\/([A-Z0-9]{6})\/flow$/.exec(url.pathname);
    if (flow && req.method === "POST") return handleFlow(req, res, flow[1]!);
    const pipeline = /^\/rooms\/([A-Z0-9]{6})\/pipelines$/.exec(url.pathname);
    if (pipeline && req.method === "POST") return handlePipelines(req, res, pipeline[1]!);
    const kept = /^\/rooms\/([A-Z0-9]{6})\/pipelines\/kept$/.exec(url.pathname);
    if (kept && req.method === "GET") return handleKept(req, res, kept[1]!, url);
    const automations = /^\/rooms\/([A-Z0-9]{6})\/automations$/.exec(url.pathname);
    if (automations && req.method === "POST") return handleAutomations(req, res, automations[1]!);
    const latex = /^\/rooms\/([A-Z0-9]{6})\/latex$/.exec(url.pathname);
    if (latex && req.method === "POST") return handleLatex(req, res, latex[1]!);
    const lighthouse = /^\/rooms\/([A-Z0-9]{6})\/lighthouse$/.exec(url.pathname);
    if (lighthouse && req.method === "POST") return handleLighthouse(req, res, lighthouse[1]!);
    const dataSummary = /^\/rooms\/([A-Z0-9]{6})\/data-summary$/.exec(url.pathname);
    if (dataSummary && req.method === "POST") return handleDataSummary(req, res, dataSummary[1]!);
    const rag = /^\/rooms\/([A-Z0-9]{6})\/rag$/.exec(url.pathname);
    if (rag && req.method === "POST") return handleRag(req, res, rag[1]!);
    const evals = /^\/rooms\/([A-Z0-9]{6})\/evals$/.exec(url.pathname);
    if (evals && req.method === "POST") return handleEvals(req, res, evals[1]!);
    const werk = /^\/rooms\/([A-Z0-9]{6})\/werk$/.exec(url.pathname);
    if (werk && req.method === "POST") return handleWerk(req, res, werk[1]!);
    const files = /^\/rooms\/([A-Z0-9]{6})\/files$/.exec(url.pathname);
    if (files && req.method === "POST") return handleRoomFiles(req, res, files[1]!);
    const whenBroke = /^\/rooms\/([A-Z0-9]{6})\/when-broke$/.exec(url.pathname);
    if (whenBroke && req.method === "POST") return handleWhenBroke(req, res, whenBroke[1]!);
    const gitRoute = /^\/rooms\/([A-Z0-9]{6})\/git$/.exec(url.pathname);
    if (gitRoute && req.method === "POST") return handleGit(req, res, gitRoute[1]!);
    const duckdb = /^\/rooms\/([A-Z0-9]{6})\/duckdb(?:\/(tables|schema|query|preview|change|export|dump))?$/.exec(url.pathname);
    if (duckdb) return handleDuckdb(req, res, url, duckdb[1]!, duckdb[2]);

    const match = /^\/rooms\/([A-Z0-9]{6})\/(runs|runs\/stop|runs\/input|runs\/current|sandbox|sandbox\/restart|sandbox\/installs|sandbox\/services|sandbox\/android|sandbox\/android\/licence|sandbox\/android\/app|terminals\/close|judge|dev)$/.exec(url.pathname);
    if (!match || !RoomCode.safeParse(match[1]).success) return json(res, 404, { error: "Not found." });
    const roomId = match[1]!;
    const claims = authorize(req, roomId);
    if (!claims) return json(res, 401, { error: "Not allowed." });
    const user = { id: claims.uid!, name: claims.name ?? "Someone" };
    const route = `${req.method} ${match[2]}`;

    if (route === "POST judge") {
      const body = JudgeRunnerInput.safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid request." });
      const session = rooms.get(roomId);
      res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
      res.flushHeaders();
      stayOpen(res);
      const emit = (event: JudgeEvent) => res.writableEnded || res.write(`${JSON.stringify(event)}
`);
      try {
        await session.ready();
        await session.sync.waitFor(body.data.stateVector);
        await session.sync.flush();
        if (findByPath(session.sync.doc, body.data.path)?.kind !== "file") emit({ type: "error", message: `${body.data.path} doesn't exist any more.` });
        else for await (const event of body.data.isolated ? session.judgeIsolated(body.data.path, body.data.cases, body.data.timeLimitMs, runContext(session, body.data.path)) : judge(session.sandbox, body.data.path, body.data.cases, body.data.timeLimitMs, runContext(session, body.data.path))) {
          if (res.destroyed) break;
          session.touch();
          emit(event);
        }
      } catch (error) {
        emit({ type: "error", message: error instanceof Error ? error.message : "The tests couldn't run." });
      }
      res.end();
      return;
    }
    if (route === "GET sandbox") {
      const session = rooms.peek(roomId);
      const status = session ? await session.status() : { running: false, ports: [], cpuPercent: null, memory: null, processes: null, disk: null };
      return json(res, 200, { ...status, installs: await rooms.egress.status(roomId), image: rooms.imageInfo(roomId), size: rooms.sizeInfo(roomId) } satisfies SandboxStatus);
    }
    // The API has checked that the caller may switch the room's network (the owner).
    if (route === "PUT sandbox/installs") {
      const body = z.object({ minutes: z.number().positive().max(INSTALLS_MINUTES) }).safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: `minutes must be more than 0 and at most ${INSTALLS_MINUTES}.` });
      try {
        return json(res, 200, await rooms.egress.allow(rooms.get(roomId).sandbox, body.data.minutes, user.name));
      } catch (error) {
        if (error instanceof SandboxUnavailableError) return json(res, 503, { error: error.message });
        throw error;
      }
    }
    // The Android SDK's licence and the apps builds made (android.ts). Looking doesn't wake the room; the rest does, and the API has checked who may.
    if (route === "GET sandbox/android" || route === "GET sandbox/android/app" || route === "GET sandbox/android/licence" || route === "PUT sandbox/android/licence") {
      const accept = route.startsWith("PUT") ? AndroidAccept.safeParse(await readJson(req)) : null;
      if (accept && !accept.success) return json(res, 400, { error: "That isn't the licence's hash." });
      const app = route.endsWith("/app") ? AndroidAppFile.safeParse({ path: url.searchParams.get("path") }) : null;
      if (app && !app.success) return json(res, 400, { error: "Say which app." });
      try {
        if (route === "GET sandbox/android") {
          const running = rooms.peek(roomId);
          return json(res, 200, running?.sandbox.agent?.alive ? await androidStatus(running.sandbox) : ({ accepted: null, parts: [], apps: [] } satisfies AndroidStatus));
        }
        const session = rooms.get(roomId);
        session.touch();
        await session.ready();
        if (app?.success) return await sendDownload(res, await openApp(session.sandbox, app.data.path));
        return json(res, 200, accept?.success ? await acceptAndroid(session.sandbox, accept.data.hash) : await androidLicence(session.sandbox));
      } catch (error) {
        if (error instanceof SandboxUnavailableError || error instanceof AndroidError) return json(res, 409, { error: error.message });
        throw error;
      }
    }
    // The dev server from room.json (dev-server.ts). The API has checked who may start and stop it.
    if (route === "GET dev") return json(res, 200, await devStatus(rooms.get(roomId), rooms.warm));
    if (route === "POST dev") {
      const session = rooms.get(roomId);
      session.touch();
      const failed = await startDev(session, rooms.databases);
      return failed ? json(res, 409, failed) : json(res, 200, await devStatus(session, rooms.warm));
    }
    if (route === "DELETE dev") {
      const session = rooms.get(roomId);
      await stopDev(session);
      return json(res, 200, await devStatus(session, rooms.warm));
    }
    // The hosts the room's automations may reach (the API has checked it's the owner who changed them): the proxy follows if the sandbox is up, or
    // goes if there are none; otherwise the next run sees to it.
    if (route === "PUT sandbox/services") {
      const body = z.object({ hosts: z.array(z.string().max(253)).max(100) }).safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: "That isn't a list of hosts." });
      const session = rooms.peek(roomId);
      if (session || body.data.hosts.length === 0) await rooms.egress.services((session ?? rooms.get(roomId)).sandbox, body.data.hosts);
      return json(res, 200, { ok: true });
    }
    if (route === "DELETE sandbox/installs") {
      await rooms.egress.stop(roomId);
      return json(res, 200, { ok: true });
    }
    // Someone lost their terminal rights (the API has checked who's asking). A sandbox that isn't running has no shells to end.
    if (route === "POST terminals/close") {
      const body = z.object({ sessionPrefix: z.string().regex(/^u[a-zA-Z0-9]{1,40}$/) }).safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: "Invalid session prefix." });
      const session = rooms.peek(roomId);
      if (session?.sandbox.agent?.alive) await closeTerminals(session, body.data.sessionPrefix);
      return json(res, 200, { ok: true });
    }
    if (route === "POST sandbox/restart") {
      const session = rooms.get(roomId);
      await session.runs.stop("stopped").catch(() => {});
      await session.sandbox.reset();
      await session.ready();
      return json(res, 200, { ok: true });
    }
    if (route === "GET runs/current") {
      return json(res, 200, rooms.peek(roomId)?.runs.snapshot() ?? { run: null, output: "", exit: null });
    }
    if (route === "POST runs/stop") {
      await rooms.peek(roomId)?.runs.stop("stopped");
      return json(res, 200, { ok: true });
    }
    if (route === "POST runs/input") {
      const input = RunInput.pick({ runId: true, data: true }).safeParse(await readJson(req));
      if (!input.success) return json(res, 400, { error: "Invalid input." });
      const accepted = rooms.peek(roomId)?.runs.input(input.data.runId, user.id, input.data.data) ?? false;
      return json(res, accepted ? 200 : 409, { ok: accepted });
    }
    if (route === "POST runs") {
      const body = RunnerRunInput.safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid request." });
      return startRun(res, req, roomId, user, body.data);
    }
    return json(res, 405, { error: "Method not allowed." });
  }

  /** The room's databases (databases.ts). The API has checked who may see and change them. */
  async function handleDatabases(req: IncomingMessage, res: ServerResponse, url: URL, roomId: string, name: string | undefined, action: string | undefined): Promise<void> {
    if (!RoomCode.safeParse(roomId).success || !authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const kind = DATABASE_KINDS.find((k) => k === name);
    if (name !== undefined && !kind) return json(res, 404, { error: "Not found." });
    const route = `${req.method} ${kind ? (action ?? "one") : "all"}`;
    if (route === "GET all") return json(res, 200, await rooms.databases.list(roomId));
    if (!kind) return json(res, 405, { error: "Method not allowed." });
    if (route === "POST one") {
      const session = rooms.get(roomId);
      session.touch();
      await session.mayStart();
      rooms.databases.start(session.sandbox, kind);
      return json(res, 202, await rooms.databases.list(roomId));
    }
    // The console and the table browser: rooms.peek, so looking doesn't keep a room awake.
    if (route === "POST query") {
      const body = QueryInput.safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid query." });
      rooms.peek(roomId)?.touch();
      return json(res, 200, await rooms.databases.query(roomId, kind, body.data.query));
    }
    if (route === "GET tables" || route === "GET schema") {
      try {
        return json(res, 200, route === "GET tables" ? await rooms.databases.tables(roomId, kind) : await rooms.databases.schema(roomId, kind));
      } catch (error) {
        return json(res, 409, { error: error instanceof Error ? error.message : "Couldn't list its tables." });
      }
    }
    if (route === "POST preview") {
      const body = TablePreviewInput.safeParse(await readJson(req));
      if (!body.success) return json(res, 400, { error: "Invalid table." });
      return json(res, 200, await rooms.databases.preview(roomId, kind, body.data));
    }
    // Rows by what they mean (meaning.ts): finding them, and one round of getting a table ready for it.
    if (kind === "postgres" && (route === "POST nearest" || route === "POST meaning")) {
      const embed = embedder(env, roomId);
      rooms.peek(roomId)?.touch();
      try {
        if (route === "POST nearest") {
          const body = NearestRunnerInput.safeParse(await readJson(req));
          if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid search." });
          return json(res, 200, await nearest(rooms.databases, embed, roomId, body.data, body.data.model));
        }
        const body = MeaningRunnerInput.safeParse(await readJson(req));
        if (!body.success) return json(res, 400, { error: "Invalid column." });
        return json(res, 200, await makeSearchable(rooms.databases, embed, roomId, body.data, body.data.model));
      } catch (error) {
        if (error instanceof MeaningError) return json(res, 409, { error: error.message });
        throw error;
      }
    }
    if (route === "POST change") {
      const body = RowChangeInput.safeParse(await readJson(req, MAX_CHANGE_BYTES));
      if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid change." });
      rooms.peek(roomId)?.touch();
      try {
        return json(res, 200, await rooms.databases.change(roomId, kind, body.data, body.data.change));
      } catch (error) {
        return json(res, 409, { error: error instanceof Error ? error.message : "The database couldn't do that." });
      }
    }
    // Backups, seeds and resets.
    if (route === "GET dump") {
      const dump = await rooms.databases.openDump(roomId, kind);
      if ("down" in dump) return json(res, 409, { error: dump.down });
      return sendDownload(res, dump);
    }
    if (route === "GET export") {
      const table = TablePreviewInput.safeParse(jsonParam(url, "view"));
      if (!table.success || kind === "redis") return json(res, 400, { error: "Say which table." });
      const file = await rooms.databases.openExport(roomId, kind, table.data);
      if ("down" in file) return json(res, 409, { error: file.down });
      return sendDownload(res, file);
    }
    if (route === "POST load") {
      const path = url.searchParams.get("path");
      if (path) {
        // A file from the room, as everyone sees it now.
        const session = rooms.get(roomId);
        await session.sync.synced();
        const node = findByPath(session.sync.doc, path);
        const text = node?.kind === "file" ? textOf(session.sync.doc, node.id)?.toString() : undefined;
        if (text === undefined) return json(res, 404, { error: `${path} isn't a file in this room.` });
        const bytes = Buffer.from(text);
        return json(res, 200, await rooms.databases.load(roomId, kind, Readable.from([bytes]), bytes.length));
      }
      const length = Number(url.searchParams.get("bytes") ?? req.headers["content-length"]);
      if (!Number.isInteger(length) || length <= 0) return json(res, 411, { error: "Send the file with its length." });
      if (length > MAX_LOAD_BYTES) return json(res, 413, { error: `Files up to ${MAX_LOAD_BYTES / 1024 / 1024} MB can be loaded.` });
      return json(res, 200, await rooms.databases.load(roomId, kind, req, length));
    }
    if (route === "POST reset") {
      const session = rooms.get(roomId);
      session.touch();
      await session.mayStart();
      await rooms.databases.reset(session.sandbox, kind);
      return json(res, 202, await rooms.databases.list(roomId));
    }
    if (route === "POST stop") await rooms.databases.stop(roomId, kind);
    else if (route === "DELETE one") await rooms.databases.remove(roomId, kind);
    else return json(res, 405, { error: "Method not allowed." });
    return json(res, 200, await rooms.databases.list(roomId));
  }

  /** A notebook's kernel: run cells (their outputs arrive in the room's files document), interrupt, restart, shut down. */
  async function handleNotebook(req: IncomingMessage, res: ServerResponse, roomId: string, fileId: string, action: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const session = rooms.get(roomId);
    try {
      if (action === "run") {
        const body = z
          .object({ cellIds: z.array(z.string().min(1).max(64)).min(1).max(1000), stateVector: z.string().max(4_000_000).optional() })
          .safeParse(await readJson(req, 8 * 1024 * 1024));
        if (!body.success) return json(res, 400, { error: "Send the cells to run." });
        session.touch();
        await session.ready();
        // The cells as the caller sees them: their latest edits first, as for a run.
        if (body.data.stateVector) await session.sync.waitFor(body.data.stateVector);
        return json(res, 202, await session.notebooks.run(fileId, body.data.cellIds));
      }
      if (action === "interrupt") return json(res, 200, session.notebooks.interrupt(fileId));
      if (action === "restart") {
        await session.ready();
        return json(res, 200, await session.notebooks.restart(fileId));
      }
      return json(res, 200, session.notebooks.shutdown(fileId));
    } catch (error) {
      if (error instanceof NotebookError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** Format document for Python, C, C++, shell, Go and Rust: the text back, formatted, or why not. */
  async function handleFormat(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const body = z
      .object({
        path: z.string().min(1).max(1024),
        language: z.string().min(1).max(40),
        text: z.string().max(MAX_FORMAT_BYTES),
        tabSize: z.number().int().min(1).max(8).default(4),
        insertSpaces: z.boolean().default(true),
      })
      .safeParse(await readJson(req, MAX_FORMAT_BYTES * 2));
    if (!body.success) return json(res, 400, { error: "Send the file's path, language and text." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      const { path, language, text, tabSize, insertSpaces } = body.data;
      return json(res, 200, { text: await formatText(session.sandbox, language, path, text, { tabSize, insertSpaces }) });
    } catch (error) {
      if (error instanceof FormatError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** The room's Kubernetes panel: kubectl against the playground in the sandbox, or why it couldn't. */
  async function handleKube(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const body = KubeRequest.safeParse(await readJson(req, 2 * 1024 * 1024));
    if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Not a request the panel makes." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      const request = body.data;
      const { sandbox } = session;
      switch (request.op) {
        case "status":
          return json(res, 200, await kubeStatus(sandbox));
        case "up":
        case "down":
          return json(res, 200, { output: await kubePower(sandbox, request.op === "up") });
        case "resources":
          return json(res, 200, await kubeResources(sandbox));
        case "object":
          return json(res, 200, { output: await kubeObject(sandbox, request.ref, request.view) });
        case "apply":
          return json(res, 200, { output: await kubeApply(sandbox, request.text) });
        case "delete":
          return json(res, 200, { output: await kubeDelete(sandbox, request.ref) });
        case "check":
          return json(res, 200, await kubeCheck(sandbox, request.text));
      }
    } catch (error) {
      if (error instanceof KubeError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** The room's SQLite files, read in its sandbox (sqlite.ts). The API has checked who may look and who may query. */
  /** The Analysis tool's report on the whole room (analysis.ts). */
  async function handleAnalysis(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      return json(res, 200, await analyseRoom(session));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** A call to an MCP server in the sandbox (mcp.ts). It reads .mcp.json, so it waits for the edits this browser has seen. */
  async function handleMcp(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = McpInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a call." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      if (input.data.stateVector) await session.sync.waitFor(input.data.stateVector);
      return json(res, 200, await callMcp(session.sandbox, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** A room's Delta tables and MLflow runs (lakehouse.ts). */
  async function handleLakehouse(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = LakehouseInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      return json(res, 200, await askLakehouse(session.sandbox, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof LakehouseError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** A room's dbt project (flow.ts). */
  async function handleFlow(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    const claims = authorize(req, roomId);
    if (!claims) return json(res, 401, { error: "Not allowed." });
    const input = FlowInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    const by = claims.name ?? "";
    try {
      // The tool asks this all the time it's open. Looking doesn't wake a room or keep it awake, but a build going on does.
      if (input.data.op === "status") {
        const running = rooms.peek(roomId);
        if (!running?.sandbox.agent?.alive) return json(res, 200, { state: "idle", id: null, nodes: {}, log: [] });
        const live = await askFlow(running.sandbox, input.data, by);
        if ((live as { state?: string }).state === "running") running.touch();
        return json(res, 200, live);
      }
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      return json(res, 200, await askFlow(session.sandbox, input.data, by));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof FlowError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** Sees a pipeline's run to its end: keeps its sandbox up, and tells the API how it went. */
  function watchPipeline(roomId: string, id: string): void {
    const sandbox = () => {
      const session = rooms.peek(roomId);
      return session?.sandbox.agent?.alive ? session : null;
    };
    pipelines.watch(roomId, id, {
      status: async () => {
        const session = sandbox();
        return session ? ((await askPipelines(session.sandbox, { op: "status" }, "")) as PipelineStatus) : null;
      },
      run: async (run) => {
        const session = sandbox();
        if (!session) throw new PipelineError("The sandbox has stopped.");
        return (await askPipelines(session.sandbox, { op: "run", id: run }, "")) as PipelineRun;
      },
      touch: () => sandbox()?.touch(),
      ended: (run) => sendPipelineEnd({ apiUrl: env.API_INTERNAL_URL, secret: env.SERVICE_SECRET }, roomId, run),
    });
  }

  /** The room's pipelines (pipelines.ts). */
  async function handlePipelines(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    const claims = authorize(req, roomId);
    if (!claims) return json(res, 401, { error: "Not allowed." });
    const input = PipelineRunnerInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    const by = claims.name ?? "";
    try {
      // Asked all the time the tool's open. Looking doesn't wake a room; a run going on keeps it up by itself (watchPipeline).
      if (input.data.op === "status") {
        const running = rooms.peek(roomId);
        if (!running?.sandbox.agent?.alive) return json(res, 200, { running: null, waiting: [], last: null } satisfies PipelineStatus);
        const status = (await askPipelines(running.sandbox, input.data, by)) as PipelineStatus;
        // After this server has restarted, its runs are watched again from here.
        const going = status.running?.id ?? status.waiting[0]?.id;
        if (going && !pipelines.watches(roomId)) watchPipeline(roomId, going);
        return json(res, 200, status);
      }
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      const answer = await askPipelines(session.sandbox, input.data, by);
      if (input.data.op === "start") watchPipeline(roomId, (answer as { id: string }).id);
      return json(res, 200, answer);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof PipelineError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  async function handleKept(req: IncomingMessage, res: ServerResponse, roomId: string, url: URL): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const [run, step] = [PipelineRunId.safeParse(url.searchParams.get("run")), PipelineStepId.safeParse(url.searchParams.get("step"))];
    if (!run.success || !step.success) return json(res, 400, { error: "That isn't a step of a run." });
    try {
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      return await sendDownload(res, await openKept(session.sandbox, run.data, step.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof PipelineError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** A flow run by Activepieces' engine in the sandbox (automations.ts). */
  async function handleAutomations(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    const claims = authorize(req, roomId);
    if (!claims) return json(res, 401, { error: "Not allowed." });
    const input = AutomationRunnerInput.safeParse(await readJson(req, 5 * 1024 * 1024));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    const by = claims.name ?? "";
    try {
      // The tool asks this all the time it's open. Looking doesn't wake a room or keep it awake, but a run going on does.
      if (input.data.op === "status" || input.data.op === "runs" || input.data.op === "waits") {
        const running = rooms.peek(roomId);
        if (!running?.sandbox.agent?.alive) return json(res, 200, input.data.op === "runs" ? { runs: [] } : input.data.op === "waits" ? { waits: [] } : { state: "idle", id: null, steps: {}, queued: 0 });
        const answer = await askAutomations(running.sandbox, input.data, by);
        if ((answer as { state?: string }).state === "running") running.touch();
        return json(res, 200, answer);
      }
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      // The hosts the room's automations may reach, before the run, the look or the check that may need them.
      const internet = "internet" in input.data ? input.data.internet : undefined;
      if (internet) await rooms.egress.services(session.sandbox, internet).catch((error: unknown) => log.warn(`room ${roomId}: the automations' hosts didn't apply: ${String(error)}`));
      // Runs what's in the room at this moment, and what the person just changed: here first, then in the sandbox.
      if (input.data.op === "run") {
        if (input.data.stateVector) await session.sync.waitFor(input.data.stateVector);
        await session.sync.flush();
      }
      return json(res, 200, await askAutomations(session.sandbox, input.data, by));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof AutomationError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** Lighthouse on one of the room's servers (lighthouse.ts): it runs in the sandbox, so it wakes the room and keeps it awake while it runs. */
  async function handleLighthouse(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = LighthouseInput.safeParse(await readJson(req, 64 * 1024));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    try {
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      return json(res, 200, await askLighthouse(session.sandbox, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof LighthouseError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** A .tex file built with TeX Live (latex.ts). */
  async function handleLatex(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = LatexInput.safeParse(await readJson(req, 5 * 1024 * 1024));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a request." });
    try {
      // Reading what's been built doesn't wake a room or keep it awake: the pane asks all the time it's open, and anyone may look.
      if (input.data.op !== "build") {
        const running = rooms.peek(roomId);
        if (!running?.sandbox.agent?.alive) {
          if (input.data.op === "pdf") return json(res, 422, { error: "It can be read when the room's sandbox is running." });
          return json(res, 200, { file: input.data.file, built: false, ok: false, at: null, ms: null, pages: null, bytes: null, pdfAt: null, problems: [], overfull: 0, log: "" });
        }
        return json(res, 200, await askLatex(running.sandbox, input.data));
      }
      const session = rooms.get(roomId);
      session.touch();
      await session.ready();
      // Builds what's in the room at this moment, and what the person just typed: here first, then in the sandbox.
      if (input.data.stateVector) await session.sync.waitFor(input.data.stateVector);
      await session.sync.flush();
      return json(res, 200, await askLatex(session.sandbox, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof LatexError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** DuckDB's numbers for a table of results (data-summary.ts). */
  async function handleDataSummary(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = DataSummaryInput.safeParse(await readJson(req, DATA_LIMITS.bodyBytes));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a table." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      return json(res, 200, await summarizeData(session.sandbox, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof DataSummaryError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** What a search of the room's files found (rag.ts). */
  async function handleRag(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = RagRunnerInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a search." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      return json(res, 200, await searchCodebase(session, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      if (error instanceof RagError) return json(res, 422, { error: error.message });
      throw error;
    }
  }

  /** A task for Werk (werk.ts). It works on the room's files, so it waits for the edits this browser has seen. NDJSON: what it does, as it does it. */
  async function handleWerk(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = WerkInput.safeParse(await readJson(req));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a task." });
    const session = rooms.get(roomId);
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    try {
      session.touch();
      await session.ready();
      if (input.data.stateVector) await session.sync.waitFor(input.data.stateVector);
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
    const send = (event: WerkEvent) => res.write(`${JSON.stringify(event)}\n`);
    const beat = setInterval(() => {
      // Werk at work is the room in use, and these lines keep the connections to it open while the model thinks.
      session.touch();
      send({ type: "beat" });
    }, 5000);
    try {
      await runWerk(session, input.data, gone.signal, send);
    } catch (error) {
      if (!(error instanceof WerkError)) log.warn(`Werk failed in room ${roomId}: ${String(error)}`);
      send({ type: "error", message: error instanceof WerkError ? error.message : "Werk couldn't run. Try again." });
    } finally {
      clearInterval(beat);
      res.end();
    }
  }

  /** The edit after which a command stopped working (when-broke-search.ts). NDJSON, with an empty line now and then so no proxy thinks it's dead. */
  async function handleWhenBroke(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = WhenBrokeRunnerInput.safeParse(await readJson(req, 2 * WHEN_BROKE_LIMITS.bytes));
    if (!input.success) return json(res, 400, { error: "That isn't something to look through." });
    const session = rooms.get(roomId);
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    res.flushHeaders();
    const say = (event: WhenBrokeEvent) => void (res.writableEnded || res.write(`${JSON.stringify(event)}\n`));
    const beat = setInterval(() => {
      session.touch();
      res.write("\n");
    }, 15_000);
    // The search ends with the connection: nobody is left to hear the answer.
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    try {
      // The room's own settings say how to run a file, and the live document has them.
      if (input.data.file) await session.sync.synced();
      const trial = trialOf(input.data, (path) => runContext(session, path));
      if (trial) await session.whenBroke(input.data, trial, gone.signal, say);
      else say({ type: "error", message: `Nothing says how to run ${input.data.file?.path} yet. Give a command instead.` });
    } catch (error) {
      if (!gone.signal.aborted) {
        if (!(error instanceof SandboxUnavailableError)) log.warn(`when-broke failed in room ${roomId}: ${String(error)}`);
        say({ type: "error", message: error instanceof SandboxUnavailableError ? error.message : "The earlier versions couldn't be tried. Try again." });
      }
    } finally {
      clearInterval(beat);
      res.end();
    }
  }

  /** What someone's own agent does with the room's files (room-files.ts). What it may do is the API's to check. */
  async function handleRoomFiles(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = RoomFilesInput.safeParse(await readJson(req, 8 * AGENT_LIMITS.writeChars));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't something to do with files." });
    // An export goes through every room an organisation has: none is kept awake, or held in memory, for it.
    const session = input.data.op === "export" ? rooms.glance(roomId) : rooms.get(roomId);
    if (input.data.op !== "export") session.touch();
    try {
      if (input.data.op === "command" && input.data.live) {
        const answer = await liveCommand(session, input.data, res);
        return answer ? json(res, 200, answer) : undefined;
      }
      return json(res, 200, await roomFiles(session, input.data));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** A prompt's test cases, run by promptfoo in the sandbox (evals.ts). NDJSON: how far it's got, then the report. */
  async function handleEvals(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const input = EvalInput.safeParse(await readJson(req, EVAL_LIMITS.bodyBytes));
    if (!input.success) return json(res, 400, { error: input.error.issues[0]?.message ?? "That isn't a set of evals." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
    const send = (event: EvalEvent) => res.write(`${JSON.stringify(event)}\n`);
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    const before = session.gatewayChats;
    const beat = setInterval(() => {
      // A long eval is the room in use, and these lines keep the connections to it open.
      session.touch();
      send({ type: "progress", calls: session.gatewayChats - before });
    }, 2000);
    try {
      send({ type: "done", report: await runEvals(session, input.data, gone.signal) });
    } catch (error) {
      if (!(error instanceof EvalError)) log.warn(`evals failed in room ${roomId}: ${String(error)}`);
      send({ type: "error", message: error instanceof EvalError ? error.message : "The evals couldn't run. Try again." });
    } finally {
      clearInterval(beat);
      res.end();
    }
  }

  /** A check of the whole room with the project-wide checkers in its sandbox (check.ts), for the Problems tab. */
  async function handleCheck(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      return json(res, 200, await checkRoom(session));
    } catch (error) {
      if (error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /**
   * Git in the room's sandbox (git.ts). The API has checked the caller may run code (and
   * edit, for changes) and added the author of a commit. The caller's edits reach the
   * sandbox first, as for a Run.
   */
  async function handleGit(req: IncomingMessage, res: ServerResponse, roomId: string): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const body = GitRunnerRequest.safeParse(await readJson(req, 64 * 1024));
    if (!body.success) return json(res, 400, { error: body.error.issues[0]?.message ?? "Not a request the panel makes." });
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      const { request, author } = body.data;
      if ("stateVector" in request && request.stateVector) await session.sync.waitFor(request.stateVector);
      await session.sync.flush();
      return json(res, 200, await runGit(session, request, author));
    } catch (error) {
      if (error instanceof GitError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** DuckDB files, and SQL over the room's data files, in its sandbox (duckdb.ts). The API has checked who may look and who may query. */
  async function handleDuckdb(req: IncomingMessage, res: ServerResponse, url: URL, roomId: string, action: string | undefined): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const route = `${req.method} ${action ?? "files"}`;
    const schema = { "POST tables": DuckdbTarget, "POST schema": DuckdbTarget, "POST query": DuckdbQueryInput, "POST preview": DuckdbPreviewInput, "POST change": DuckdbChangeInput, "GET export": DuckdbPreviewInput, "GET dump": SqliteTarget }[route];
    if (route !== "GET files" && !schema) return json(res, 404, { error: "Not found." });
    // Downloads are plain links: what they ask for is in the address.
    const parsed = schema?.safeParse(route === "GET dump" ? { path: url.searchParams.get("path") } : route === "GET export" ? jsonParam(url, "view") : await readJson(req, MAX_CHANGE_BYTES));
    if (parsed && !parsed.success) return json(res, 400, { error: parsed.error.issues[0]?.message ?? "Invalid request." });
    const body = (parsed?.data ?? {}) as { path?: string; query?: string; name?: string } & Partial<z.infer<typeof DuckdbChangeInput>> & TableView;
    const session = rooms.get(roomId);
    try {
      session.touch();
      await session.ready();
      const { sandbox } = session;
      if (route === "GET files") return json(res, 200, await duckdbFiles(sandbox));
      if (route === "GET dump") return await sendDownload(res, await openDuckdbDump(sandbox, body.path!));
      if (route === "POST tables") return json(res, 200, await duckdbTables(sandbox, body.path, true));
      if (route === "POST schema") return json(res, 200, await duckdbSchema(sandbox, body.path));
      if (route === "POST query") return json(res, 200, await duckdbQuery(sandbox, body.path, body.query!));
      const table = { name: body.name!, ...(body.schema && { schema: body.schema }) };
      if (route === "GET export") return await sendDownload(res, await openDuckdbExport(sandbox, body.path, table, body));
      if (route === "POST change") return json(res, 200, await duckdbChange(sandbox, body.path!, table, body.change!));
      return json(res, 200, await duckdbPreview(sandbox, body.path, table, body));
    } catch (error) {
      if (error instanceof FileDatabaseError || error instanceof RowChangeError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  async function handleSqlite(req: IncomingMessage, res: ServerResponse, url: URL, roomId: string, action: string | undefined): Promise<void> {
    if (!authorize(req, roomId)) return json(res, 401, { error: "Not allowed." });
    const route = `${req.method} ${action ?? "files"}`;
    const parse = async <T extends z.ZodType>(schema: T) => {
      const body = schema.safeParse(await readJson(req, MAX_CHANGE_BYTES));
      if (!body.success) json(res, 400, { error: body.error.issues[0]?.message ?? "Invalid request." });
      return body.success ? (body.data as z.infer<T>) : null;
    };
    const session = rooms.get(roomId);
    try {
      session.touch();
      if (route === "GET files") {
        await session.ready();
        return json(res, 200, await sqliteFiles(session.sandbox));
      }
      if (route === "POST tables") {
        const body = await parse(SqliteTarget);
        if (!body) return;
        await session.ready();
        return json(res, 200, await sqliteTables(session.sandbox, body.path, true));
      }
      if (route === "POST schema") {
        const body = await parse(SqliteTarget);
        if (!body) return;
        await session.ready();
        return json(res, 200, await sqliteSchema(session.sandbox, body.path));
      }
      if (route === "POST change") {
        const body = await parse(SqliteChangeInput);
        if (!body) return;
        await session.ready();
        return json(res, 200, await sqliteChange(session.sandbox, body.path, body.name, body.change));
      }
      if (route === "POST query") {
        const body = await parse(SqliteQueryInput);
        if (!body) return;
        await session.ready();
        return json(res, 200, await sqliteQuery(session.sandbox, body.path, body.query));
      }
      if (route === "POST preview") {
        const body = await parse(SqlitePreviewInput);
        if (!body) return;
        await session.ready();
        return json(res, 200, await sqlitePreview(session.sandbox, body.path, body.name, body));
      }
      // Backups and loads name the file in the query string: their bodies are SQL.
      const target = SqliteTarget.safeParse({ path: url.searchParams.get("path") ?? "" });
      if (route === "GET dump") {
        if (!target.success) return json(res, 400, { error: "Say which file." });
        await session.ready();
        return sendDownload(res, await openSqliteDump(session.sandbox, target.data.path));
      }
      if (route === "GET export") {
        const table = SqlitePreviewInput.safeParse(jsonParam(url, "view"));
        if (!table.success) return json(res, 400, { error: "Say which table." });
        await session.ready();
        return sendDownload(res, await openSqliteExport(session.sandbox, table.data.path, table.data.name, table.data));
      }
      if (route === "POST load") {
        if (!target.success) return json(res, 400, { error: "Say which file to load into." });
        const file = url.searchParams.get("file");
        if (file) {
          // A file from the room, as everyone sees it now.
          await session.sync.synced();
          const node = findByPath(session.sync.doc, file);
          const text = node?.kind === "file" ? textOf(session.sync.doc, node.id)?.toString() : undefined;
          if (text === undefined) return json(res, 404, { error: `${file} isn't a file in this room.` });
          const bytes = Buffer.from(text);
          await session.ready();
          return json(res, 200, await loadIntoSqlite(session.sandbox, target.data.path, Readable.from([bytes]), bytes.length));
        }
        const length = Number(url.searchParams.get("bytes") ?? req.headers["content-length"]);
        if (!Number.isInteger(length) || length <= 0) return json(res, 411, { error: "Send the file with its length." });
        if (length > MAX_LOAD_BYTES) return json(res, 413, { error: `Files up to ${MAX_LOAD_BYTES / 1024 / 1024} MB can be loaded.` });
        await session.ready();
        return json(res, 200, await loadIntoSqlite(session.sandbox, target.data.path, req, length));
      }
      return json(res, 404, { error: "Not found." });
    } catch (error) {
      if (error instanceof FileDatabaseError || error instanceof RowChangeError || error instanceof SandboxUnavailableError) return json(res, 409, { error: error.message });
      throw error;
    }
  }

  /** Streams the run as newline-delimited JSON until it exits. Closing the request stops the run. */
  async function startRun(
    res: ServerResponse,
    req: IncomingMessage,
    roomId: string,
    user: { id: string; name: string },
    body: RunnerRunInput,
  ): Promise<void> {
    const session = rooms.get(roomId);
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    res.flushHeaders();
    stayOpen(res);
    const emit = (event: RunnerEvent) => res.writableEnded || res.write(`${JSON.stringify(event)}\n`);
    let runId: string | null = null;
    res.on("close", () => {
      // The API went away mid-run: nobody would see the output, so stop it.
      if (runId && session.runs.snapshot().run?.id === runId && !session.runs.snapshot().exit) void session.runs.stop("stopped");
    });
    try {
      const late = () => emit({ type: "output", runId: "", data: `\x1b[2m[CodeChatter] ${RUN_WITH_OLDER_FILES}\x1b[0m\r\n` });
      const onEvent = (event: RunnerEvent) => {
        if (event.type === "started") runId = event.run.id;
        emit(event);
      };
      const { path, block, stateVector } = body;
      if (block) {
        // Read first: a block that can't run leaves the room's current run alone.
        const { code, name, upToDate } = await readPageBlock({ collabUrl: env.COLLAB_INTERNAL_URL, secret: env.SERVICE_SECRET, roomId, block, stateVector });
        await session.runs.start(
          { roomId, block, user },
          async () => {
            await session.ready();
            await session.sync.flush();
            if (!upToDate) late();
            return { fileExists: true, context: { ...runContext(session, name), text: code.slice(0, 300) }, placed: { name, ...(await placeBlock(session.sandbox, { code, name })) } };
          },
          onEvent,
        );
      } else if (path) {
        await session.runs.start(
          { roomId, path, user },
          async () => {
            await session.ready();
            const upToDate = await session.sync.waitFor(stateVector);
            await session.sync.flush();
            if (!upToDate) late();
            return { fileExists: findByPath(session.sync.doc, path)?.kind === "file", context: runContext(session, path) };
          },
          onEvent,
        );
      }
    } catch (error) {
      const message =
        error instanceof RunError || error instanceof SandboxUnavailableError
          ? error.message
          : `The sandbox could not run this: ${messageOf(error)}`;
      if (!(error instanceof RunError)) log.error(`run in ${roomId}`, error);
      emit({ type: "error", message });
    }
    res.end();
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  configureRunnerCollectors({
    terminals: () => wss.clients.size,
    disk: () => ({ free: (rooms.disk?.freeMb ?? Number.NaN) * 1048576, reserve: rooms.disk ? env.SANDBOX_DISK_RESERVE_GB * 1024 ** 3 : Number.NaN }),
    sandboxes: async () => {
      if (rooms.kube) {
        const pods = await rooms.kube.core.listPodForAllNamespaces({ labelSelector: `${LABEL_MANAGED}=1,${LABEL_NAMESPACE}=${env.SANDBOX_NAMESPACE},${LABEL_ROLE}=sandbox` });
        return pods.items.filter((pod) => !pod.metadata?.deletionTimestamp && pod.status?.containerStatuses?.some((container) => container.name === "sandbox" && container.state?.running)).length;
      }
      const containers = await deps.docker.listContainers({ all: false, filters: { label: [`${LABEL_MANAGED}=1`, `${LABEL_NAMESPACE}=${env.SANDBOX_NAMESPACE}`] } });
      return containers.filter((container) => container.State === "running" && !container.Labels[LABEL_ROLE] && Boolean(container.Labels[LABEL_ROOM])).length;
    },
  });
  // Language servers send and take whole files: their own server, with room for that.
  const lspWss = new WebSocketServer({ noServer: true, maxPayload: MAX_LSP_MESSAGE });
  /** What someone breaks on their own socket (a message over the limit, a bad frame) closes it; ws sees to that. */
  const accept = (sockets: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer, use: (ws: WebSocket) => void) =>
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => {});
      use(ws);
    });
  server.on("upgrade", (req, socket, head) => {
    // Nothing else listens for its errors yet, and one nobody listens for would end the runner.
    socket.on("error", () => socket.destroy());
    const url = requestUrl(req.url);
    if (!url) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    const lsp = /^\/rooms\/([A-Z0-9]{6})\/lsp$/.exec(url.pathname);
    if (lsp) {
      const language = url.searchParams.get("language") ?? "";
      if (!authorize(req, lsp[1]!) || !LANGUAGE_SERVERS[language]) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      accept(lspWss, req, socket, head, (ws) => void openLanguageServer(ws, rooms.get(lsp[1]!), language));
      return;
    }
    const debug = /^\/rooms\/([A-Z0-9]{6})\/debug$/.exec(url.pathname);
    if (debug) {
      const claims = authorize(req, debug[1]!);
      if (!claims) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const session = rooms.get(debug[1]!);
      // The API says who may drive (Run rights); everyone else in the room watches.
      const drive = url.searchParams.get("mode") === "drive";
      accept(lspWss, req, socket, head, (ws) => session.debugger.join(ws, { name: claims.name ?? "Someone", drive }));
      return;
    }
    const preview = PREVIEW_PATH.exec(url.pathname);
    if (preview) {
      const claims = authorize(req, preview[1]!);
      if (!claims) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        return;
      }
      void proxyPreviewUpgrade(rooms.get(preview[1]!), { port: Number(preview[2]), mayRun: claims.run === true }, `${preview[3] ?? "/"}${url.search}`, req, socket, head).catch(() => socket.destroy());
      return;
    }
    const match = /^\/rooms\/([A-Z0-9]{6})\/terminal$/.exec(url.pathname);
    const name = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/).safeParse(url.searchParams.get("session"));
    if (!match || !name.success || !authorize(req, match[1]!)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const roomId = match[1]!;
    accept(wss, req, socket, head, (ws) => {
      void openTerminal(ws, rooms.get(roomId), {
        name: name.data,
        cols: Number(url.searchParams.get("cols")) || 80,
        rows: Number(url.searchParams.get("rows")) || 24,
      });
    });
  });

  return server;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** How often an answer that has nothing to say yet sends an empty line. */
const STILL_HERE_MS = 15_000;

/**
 * Keeps a long answer's connection open. Whoever reads it skips empty lines, and gives up on an answer that says nothing for five minutes: a program
 * can be quiet for much longer than that, as a web server nobody visits is.
 */
function stayOpen(res: ServerResponse): void {
  const beat = setInterval(() => res.writableEnded || res.destroyed || res.write("\n"), STILL_HERE_MS);
  res.once("close", () => clearInterval(beat));
}

/** A download, streamed as it's made. The headers are long gone when one stops early: a SQL file says so in a comment, any other is broken off, so nobody takes it for whole. */
async function sendDownload(res: ServerResponse, file: Download): Promise<void> {
  // One that fails before its first byte (a filter the database can't take) is still an ordinary error.
  await Promise.race([once(file.body, "readable"), file.done]);
  if (file.body.readableLength === 0) {
    const { exitCode, stderr } = await file.done;
    if (exitCode !== 0 && file.body.readableLength === 0) return json(res, 409, { error: stderr.split("\n")[0] || "The download couldn't be made." });
  }
  res.writeHead(200, { "content-type": file.contentType, "content-disposition": `attachment; filename="${file.file}"`, "cache-control": "no-store" });
  file.body.pipe(res, { end: false });
  const { exitCode, stderr } = await file.done;
  if (!file.body.readableEnded) await once(file.body, "end");
  if (exitCode !== 0) {
    log.warn(`download ${file.file}: ${stderr.slice(-500)}`);
    if (file.contentType !== "application/sql") return void res.destroy();
    res.write(`\n-- CodeChatter: the backup stopped early: ${stderr.split("\n").at(-1)?.replace(/\s+/g, " ") ?? ""}\n`);
  }
  res.end();
}

/** A query parameter that holds JSON; undefined when it doesn't. */
function jsonParam(url: URL, name: string): unknown {
  try {
    return JSON.parse(url.searchParams.get(name) ?? "");
  } catch {
    return undefined;
  }
}

async function readJson(req: IncomingMessage, limit = 1024 * 1024): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error("request too large");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || "{}");
  } catch {
    return {};
  }
}
