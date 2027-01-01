/**
 * The REST API for people's own scripts, CI and the `cc` tool (apps/web/public/cc.mjs): rooms, their files, commands and chat, at /api/v1.
 * It takes the tokens made in Settings, under Agents, with the same limits as an agent's (agent-door.ts). docs/api.md is its guide, and
 * GET /api/v1/openapi.json its description.
 */
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  AGENT_LIMITS,
  agentMay,
  asRoomText,
  BLOB_MAX_BYTES,
  blobKey,
  ChangeFiles,
  type PipelineList,
  PipelineRunId,
  type PipelineRunnerInput,
  PipelineStepId,
  PutFile,
  ReadFiles,
  RoomCode,
  type RoomFilesOutput,
  RoomPath,
  SOME_TEXT,
  typeForName,
} from "@codechatter/contracts";
import { BadRequestException, Body, Controller, Get, Header, HttpCode, HttpException, Inject, Logger, Param, Post, Put, Query, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";

import { Public } from "../auth/public.decorator.js";
import { blobResponseHeaders } from "../blobs/blob-headers.js";
import { readBody } from "../blobs/blobs.controller.js";
import type { RoomFiles } from "../blobs/room-files.js";
import { whenGone } from "../common/when-gone.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { ROOM_FILES } from "../infra/tokens.js";
import { MessagesService } from "../messages/messages.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { sendDownload } from "../sandbox/send-download.js";
import { RoomWatchService } from "../security/room-watch.service.js";
import { AgentDoor, type RoomTool } from "./agent-door.js";
import { AGENT_TOOLS, type FilesRequest } from "./agent-tools.js";
import type { Agent } from "./agents.service.js";
import { openApi } from "./public-api.openapi.js";

export const RunCommand = z.object({ command: AGENT_TOOLS.run_command.input.shape.command, folder: AGENT_TOOLS.run_command.input.shape.folder, live: z.boolean().optional().describe("Answer with what it prints as it prints it, a line of JSON for each piece. It's stopped if you close the connection.") });
export const PostMessage = z.object({ text: AGENT_TOOLS.send_chat.input.shape.text });
/** By its name, or its file's. */
export const StartPipeline = z.object({ pipeline: z.string().trim().min(1).max(255).meta(SOME_TEXT).describe("Its name, or its file, such as pipelines/check.yaml.") });
const LogPart = z.object({ step: PipelineStepId, from: z.coerce.number().int().min(0).optional() });
const Count = z.coerce.number().int().min(1).max(AGENT_LIMITS.messages).default(20);

const NO_STORE = "This server keeps only text files: its object store isn't set up.";

const STATUS = { missing: 404, conflict: 409, busy: 429 };

@Controller("v1")
@Public()
export class PublicApiController {
  private readonly logger = new Logger(PublicApiController.name);

  constructor(
    private readonly door: AgentDoor,
    private readonly runner: RunnerClient,
    private readonly messages: MessagesService,
    private readonly watch: RoomWatchService,
    private readonly notifications: NotificationsService,
    @Inject(ROOM_FILES) private readonly store: RoomFiles | null,
  ) {}

  @Get("openapi.json")
  @Header("Cache-Control", "public, max-age=3600")
  description() {
    return openApi({ RunCommand, PostMessage, StartPipeline });
  }

  @Get("rooms")
  @Header("Cache-Control", "no-store")
  async rooms(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const agent = await this.agent(request, response);
    return { rooms: (await this.door.rooms(agent)).map((room) => ({ code: room.id, name: room.name, description: room.description, may: this.door.may(agent, room.role) })) };
  }

  @Get("rooms/:room/files")
  @Header("Cache-Control", "no-store")
  async list(@Param("room", new ZodPipe(RoomCode)) room: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return (await this.files(room, "list_files", { op: "list", details: true }, request, response)).data?.list;
  }

  @Post("rooms/:room/files/read")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async read(@Param("room", new ZodPipe(RoomCode)) room: string, @Body(new ZodPipe(ReadFiles)) input: z.output<typeof ReadFiles>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return (await this.files(room, "read_file", { op: "readMany", ...input }, request, response)).data?.read;
  }

  /** One file as it is, for curl. */
  @Get("rooms/:room/file")
  async one(@Param("room", new ZodPipe(RoomCode)) room: string, @Query(new ZodPipe(z.object({ path: RoomPath }))) { path }: { path: string }, @Req() request: Request, @Res() response: Response): Promise<void> {
    const paths = ReadFiles.safeParse({ paths: [path] });
    if (!paths.success) throw new BadRequestException(paths.error.issues[0]?.message);
    const answer = (await this.files(room, "read_file", { op: "readMany", ...paths.data }, request, response)).data?.read;
    const [file] = answer?.files ?? [];
    const [left] = answer?.left ?? [];
    if (left?.version) return this.bytes(room, path, left.version, response);
    if (!file) throw new HttpException("There's no such file in this room.", 404);
    response.set({ "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-File-Version": file.version }).send(file.content);
  }

  /** A binary file's bytes. What's at an address here can change, so unlike in the app nobody may keep the answer. */
  private async bytes(room: string, path: string, sha256: string, response: Response): Promise<void> {
    if (!this.store) throw new HttpException(NO_STORE, 501);
    const object = await this.store.get(blobKey(room, sha256));
    if (!object) throw new HttpException("That file's bytes aren't in this room any more.", 404);
    const headers = blobResponseHeaders({ type: object.contentType, sha256, download: path.split("/").at(-1) });
    response.set({ ...headers, "Cache-Control": "no-store", "Accept-Ranges": "none", "X-File-Version": sha256 }).end(object.body);
  }

  /** One file from its bytes, whatever it is: text becomes a file people can edit, as it does when they upload it. */
  @Put("rooms/:room/file")
  async put(@Param("room", new ZodPipe(RoomCode)) code: string, @Query(new ZodPipe(PutFile)) { path, was: seen }: z.output<typeof PutFile>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { agent, ...room } = await this.enter(code, "write_file", request, response);
    const { bytes, sha256 } = await readBody(request, BLOB_MAX_BYTES);
    const name = path.split("/").at(-1)!;
    const was = seen === "none" ? null : seen;
    const content = asRoomText(name, bytes);
    if (content !== null && content.length > AGENT_LIMITS.writeChars) throw new HttpException(`A text file can have ${AGENT_LIMITS.writeChars.toLocaleString("en")} characters at most.`, 413);
    const change: FilesRequest = { op: "change", write: [], remove: [] };
    if (content !== null) change.write = [{ path, content, was }];
    else {
      if (!this.store) throw new HttpException(NO_STORE, 501);
      const type = typeForName(name);
      await this.store.putOnce(blobKey(room.id, sha256), bytes, type);
      change.stored = [{ path, blob: { sha256, size: bytes.byteLength, type }, was }];
    }
    const { data } = this.refusals(await this.reached(() => this.runner.files(room.id, change, agent.user)), response);
    await this.door.record(agent, room, { tool: "write_file", path }, request);
    return { path, version: data?.change?.versions[path], ...(content === null && { binary: true }) };
  }

  @Post("rooms/:room/files/change")
  @HttpCode(200)
  async change(@Param("room", new ZodPipe(RoomCode)) room: string, @Body(new ZodPipe(ChangeFiles)) input: z.output<typeof ChangeFiles>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return (await this.files(room, "write_file", { op: "change", ...input }, request, response, input.write.length + input.remove.length)).data?.change;
  }

  @Post("rooms/:room/commands")
  @HttpCode(200)
  async run(@Param("room", new ZodPipe(RoomCode)) room: string, @Body(new ZodPipe(RunCommand)) input: z.output<typeof RunCommand>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    if (input.live) return this.live(room, input, request, response);
    return (await this.files(room, "run_command", { op: "command", ...input }, request, response)).data?.command;
  }

  /** What a command prints, passed on as it comes. Whoever asked can stop it by closing the connection. */
  private async live(code: string, input: z.output<typeof RunCommand>, request: Request, response: Response): Promise<void> {
    const gone = whenGone(response);
    const { agent, ...room } = await this.enter(code, "run_command", request, response);
    const answer = await this.reached(() => this.runner.liveCommand(room.id, { op: "command", ...input }, agent.user, gone.signal));
    if (!(answer instanceof Readable)) return void this.refusals(answer, response);
    await this.door.record(agent, room, { tool: "run_command" }, request);
    response.status(200).set({ "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    response.flushHeaders();
    // Cut off either way, it ends without the line that says how the command did.
    await pipeline(answer, response).catch((error: unknown) => {
      if (!gone.signal.aborted) this.logger.warn(`A command's output stopped coming in ${room.id}: ${String(error)}`);
    });
  }

  // Pipelines. They take what running a command takes. What a stage asks is for a person in the room to answer, so a token can't.
  @Get("rooms/:room/pipelines")
  @Header("Cache-Control", "no-store")
  async pipelines(@Param("room", new ZodPipe(RoomCode)) room: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id, agent } = await this.enter(room, "run_command", request, response);
    const { pipelines } = await this.pipeline<PipelineList>(id, agent, { op: "list" });
    return { pipelines: pipelines.map(({ path, name, problem, last }) => ({ path, name, problem, last: last && { id: last.id, state: last.state, finishedAt: last.finishedAt } })) };
  }

  @Post("rooms/:room/pipelines/runs")
  @HttpCode(201)
  async start(@Param("room", new ZodPipe(RoomCode)) room: string, @Body(new ZodPipe(StartPipeline)) { pipeline }: z.output<typeof StartPipeline>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id, orgId, agent } = await this.enter(room, "run_command", request, response);
    const { pipelines } = await this.pipeline<PipelineList>(id, agent, { op: "list" });
    const wanted = pipelines.filter((one) => one.path === pipeline);
    const found = wanted.length ? wanted : pipelines.filter((one) => one.name.toLowerCase() === pipeline.toLowerCase() || one.path.replace(/^pipelines\/|\.ya?ml$/g, "") === pipeline);
    if (!found.length) throw new HttpException(pipelines.length ? `There's no pipeline called ${pipeline}. There's ${pipelines.map((one) => one.name).join(", ")}.` : "This room has no pipelines yet.", 404);
    if (found.length > 1) throw new HttpException(`More than one is called that. Say which file: ${found.map((one) => one.path).join(", ")}.`, 409);
    const { path } = found[0]!;
    const run = await this.pipeline<{ id: string }>(id, agent, { op: "start", path, trigger: "api" });
    await this.door.record(agent, { id, orgId }, { tool: "run_pipeline", path }, request);
    return { id: run.id, path };
  }

  @Get("rooms/:room/pipelines/runs/:run")
  @Header("Cache-Control", "no-store")
  async pipelineRun(@Param("room", new ZodPipe(RoomCode)) room: string, @Param("run", new ZodPipe(PipelineRunId)) run: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id, agent } = await this.enter(room, "run_command", request, response);
    return this.pipeline(id, agent, { op: "run", id: run });
  }

  @Get("rooms/:room/pipelines/runs/:run/log")
  @Header("Cache-Control", "no-store")
  async pipelineLog(@Param("room", new ZodPipe(RoomCode)) room: string, @Param("run", new ZodPipe(PipelineRunId)) run: string, @Query(new ZodPipe(LogPart)) part: z.output<typeof LogPart>, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id, agent } = await this.enter(room, "run_command", request, response);
    return this.pipeline(id, agent, { op: "log", id: run, ...part });
  }

  @Post("rooms/:room/pipelines/runs/:run/stop")
  @HttpCode(200)
  async pipelineStop(@Param("room", new ZodPipe(RoomCode)) room: string, @Param("run", new ZodPipe(PipelineRunId)) run: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id, agent } = await this.enter(room, "run_command", request, response);
    return this.pipeline(id, agent, { op: "stop", id: run });
  }

  /** What a step kept, as a zip. */
  @Get("rooms/:room/pipelines/runs/:run/kept/:step")
  async pipelineKept(@Param("room", new ZodPipe(RoomCode)) room: string, @Param("run", new ZodPipe(PipelineRunId)) run: string, @Param("step", new ZodPipe(PipelineStepId)) step: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    const { id, agent } = await this.enter(room, "run_command", request, response);
    await sendDownload(await this.reached(() => this.runner.pipelineKept(id, run, step, agent.user)), response);
  }

  @Get("rooms/:room/messages")
  @Header("Cache-Control", "no-store")
  async chat(@Param("room", new ZodPipe(RoomCode)) room: string, @Query("count", new ZodPipe(Count)) count: number, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { id } = await this.enter(room, "read_chat", request, response);
    const messages = (await this.messages.list(id, { limit: count })).reverse();
    return { messages: messages.map(({ id: message, createdAt, author, kind, body }) => ({ id: message, at: createdAt, from: author?.name ?? kind, text: body })) };
  }

  @Post("rooms/:room/messages")
  @HttpCode(204)
  async say(@Param("room", new ZodPipe(RoomCode)) room: string, @Body(new ZodPipe(PostMessage)) { text }: z.output<typeof PostMessage>, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const { id, agent } = await this.enter(room, "send_chat", request, response);
    await this.messages.post(id, "automation", `${agent.name}, for ${agent.user.name}: ${text}`);
    this.watch.chatLater(id, agent.user.id, text);
    this.notifications.mentionsLater(id, `${agent.name}, for ${agent.user.name},`, text);
  }

  private async agent(request: Request, response: Response): Promise<Agent> {
    const agent = await this.door.agent(request);
    if (!agent) {
      response.setHeader("WWW-Authenticate", 'Bearer realm="CodeChatter"');
      throw new HttpException("This needs a token that's still good. Make one in CodeChatter, in Settings, under Agents.", 401);
    }
    const seconds = await this.door.wait(agent);
    if (seconds) {
      response.setHeader("Retry-After", String(seconds));
      throw new HttpException(`That's more than ${this.door.perMinute} requests in a minute. Try again in ${seconds} seconds.`, 429);
    }
    return agent;
  }

  private async enter(roomId: string, tool: RoomTool, request: Request, response: Response) {
    const agent = await this.agent(request, response);
    if (!agentMay(agent.access, AGENT_TOOLS[tool].access)) throw new HttpException(`This token may only ${agent.access === "read" ? "look" : "look and edit"}. Make another with more access in Settings, under Agents.`, 403);
    const { room } = await this.door.enter(agent, roomId, tool);
    return { id: room.id, orgId: room.orgId, agent };
  }

  private pipeline<T>(roomId: string, agent: Agent, input: PipelineRunnerInput): Promise<T> {
    return this.reached(() => this.runner.pipelines(roomId, input, agent.user) as Promise<T>);
  }

  private async reached<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  private async files(roomId: string, tool: RoomTool, input: FilesRequest, request: Request, response: Response, files?: number): Promise<RoomFilesOutput> {
    const { agent, ...room } = await this.enter(roomId, tool, request, response);
    const answer = this.refusals(await this.reached(() => this.runner.files(room.id, input, agent.user)), response);
    if (AGENT_TOOLS[tool].access !== "read") await this.door.record(agent, room, { tool, ...(files && { files }) }, request);
    return answer;
  }

  /** The answer, unless it's a no. */
  private refusals(answer: RoomFilesOutput, response: Response): RoomFilesOutput {
    // A command that failed is still an answer: its exit code says so.
    if (!answer.ok && !answer.data?.command) {
      if (answer.reason === "busy") response.setHeader("Retry-After", "5");
      throw new HttpException({ message: answer.text, ...(answer.data?.conflicts && { code: "conflict", errors: answer.data.conflicts.map((path) => ({ path, message: "changed in the room since" })) }) }, answer.reason ? STATUS[answer.reason] : 400);
    }
    return answer;
  }
}
