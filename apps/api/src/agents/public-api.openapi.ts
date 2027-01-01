/** The REST API described for programs (OpenAPI 3.1), made from the same schemas that check its requests. */
import { AGENT_LIMITS, BLOB_MAX_BYTES, ChangeFiles, PipelineRunId, PutFile, ReadFiles, RoomPath } from "@codechatter/contracts";
import { z } from "zod";

const VERSION = { type: "string", description: "The SHA-256 of the file's text (of its bytes, for a binary file)." };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required });
const list = (items: unknown) => ({ type: "array", items });
const answer = (description: string, schema?: unknown, type = "application/json") => ({ description, ...(schema !== undefined && { content: { [type]: { schema } } }) });

const ROOM = { name: "room", in: "path", required: true, description: "The room's code.", schema: { type: "string", pattern: "^[A-Za-z0-9]{6}$" } };
const json = (schema: z.ZodType) => {
  const { $schema: _, ...described } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  return described;
};
const PATH = { name: "path", in: "query", required: true, schema: json(RoomPath) };
const RUN = { name: "run", in: "path", required: true, description: "The run's id.", schema: json(PipelineRunId) };
const STEP = { name: "step", required: true, description: "The stage and the step in it, each counted from 0, such as 1-0.", schema: { type: "string", pattern: "^\\d{1,2}-\\d{1,2}$" } };
const STATE = { enum: ["waiting", "running", "asking", "succeeded", "warned", "failed", "stopped", "lost"], description: "Over from succeeded on. asking: someone in the room has to answer first." };
const MISSING = { 404: { $ref: "#/components/responses/Problem" } };
/** What's asked for isn't there any more, or something else is in the way. */
const REFUSED = { 409: { $ref: "#/components/responses/Problem" } };
/** This server keeps only text files. */
const NO_STORE = { 501: { $ref: "#/components/responses/Problem" } };
/** Too big for one request. */
const TOO_MUCH = { 413: { $ref: "#/components/responses/Problem" } };
const PROBLEMS = {
  400: { $ref: "#/components/responses/Problem" },
  401: { $ref: "#/components/responses/Problem" },
  403: { $ref: "#/components/responses/Problem" },
  429: { $ref: "#/components/responses/Problem" },
  503: { $ref: "#/components/responses/Problem" },
};

export function openApi(bodies: { RunCommand: z.ZodType; PostMessage: z.ZodType; StartPipeline: z.ZodType }) {
  const body = (schema: z.ZodType) => ({ required: true, content: { "application/json": { schema: json(schema) } } });
  const operation = (operationId: string, summary: string, ok: Record<number, unknown>, more: object = {}, inRoom = true) => ({ operationId, summary, ...(inRoom && { parameters: [ROOM] }), ...more, responses: { ...ok, ...PROBLEMS } });
  return {
    openapi: "3.1.0",
    info: { title: "CodeChatter", version: "1", description: "Rooms, their files, commands and chat, with a token made in Settings, under Agents. A token can do no more than its person may in each room." },
    servers: [{ url: "/api/v1" }],
    security: [{ token: [] }],
    paths: {
      "/rooms": { get: operation("listRooms", "The rooms this token may work in", { 200: answer("The rooms", object({ rooms: list(object({ code: { type: "string" }, name: { type: "string" }, description: { type: "string" }, may: list({ enum: ["read", "edit", "chat", "run"] }) })) })) }, {}, false) },
      "/rooms/{room}/files": { get: operation("listFiles", `Every file with its size and version, ${AGENT_LIMITS.files.toLocaleString("en")} at most`, { 200: answer("The files", object({ files: list(object({ path: { type: "string" }, size: { type: "integer" }, version: VERSION, binary: { const: true } }, ["path", "size", "version"])), more: { type: "integer", description: "Files past the limit, which aren't in the list." } })) }) },
      "/rooms/{room}/file": {
        get: operation("readFile", "One file as it is, text or not", { ...MISSING, ...NO_STORE, 200: { description: "The file's text, or its bytes. Its version is in X-File-Version.", content: { "text/plain": { schema: { type: "string" } }, "*/*": { schema: { type: "string", format: "binary" } } } } }, { parameters: [ROOM, PATH] }),
        put: operation("putFile", `Put one file in the room from its bytes, up to ${BLOB_MAX_BYTES / 1024 / 1024} MB. Text becomes a file people can edit`, { ...MISSING, ...REFUSED, ...TOO_MUCH, ...NO_STORE, 200: answer("What's there now", object({ path: { type: "string" }, version: VERSION, binary: { const: true } }, ["path", "version"])) }, {
          parameters: [ROOM, PATH, { name: "was", in: "query", description: "The version you last saw, or none for a file that mustn't be there yet. Refused if the room's isn't that now.", schema: json(PutFile.shape.was.unwrap()) }],
          requestBody: { required: true, content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
        }),
      },
      "/rooms/{room}/files/read": { post: operation("readFiles", "Several text files", { 200: answer("Those that fit in one answer, and what's left", object({ files: list(object({ path: { type: "string" }, content: { type: "string" }, version: VERSION })), left: list(object({ path: { type: "string" }, why: { enum: ["missing", "binary", "next"], description: "next: ask for it again. binary: get it with readFile." }, version: VERSION }, ["path", "why"])) })) }, { requestBody: body(ReadFiles) }) },
      "/rooms/{room}/files/change": { post: operation("changeFiles", "Write and remove files: all of it, or none. Up to 1 MB at a time", { ...TOO_MUCH, 200: answer("The versions of what was written", object({ versions: { type: "object", additionalProperties: VERSION } })), 409: { $ref: "#/components/responses/Problem" } }, { requestBody: body(ChangeFiles) }) },
      "/rooms/{room}/commands": { post: operation("runCommand", `Run a command in the room's sandbox, for up to ${AGENT_LIMITS.commandSeconds} seconds`, { 200: { description: "How it ended. With `live`, what it prints as it prints it: a line of JSON for each piece, then one of type end. Skip empty lines, which only keep the connection open. Without that last line, it was cut off.", content: { "application/json": { schema: object({ exitCode: { type: ["integer", "null"] }, output: { type: "string" }, timedOut: { type: "boolean" } }) }, "application/x-ndjson": { schema: { oneOf: [object({ type: { const: "output" }, text: { type: "string" } }), object({ type: { const: "end" }, exitCode: { type: ["integer", "null"] }, timedOut: { type: "boolean" }, cut: { type: "boolean", description: `It printed more than ${AGENT_LIMITS.liveChars.toLocaleString("en")} characters, and the rest wasn't sent.` } })] } } } } }, { requestBody: body(bodies.RunCommand) }) },
      "/rooms/{room}/pipelines": {
        get: operation("listPipelines", "The room's pipelines, and how each last ended", { ...REFUSED, 200: answer("The pipelines", object({ pipelines: list(object({ path: { type: "string" }, name: { type: "string" }, problem: { type: ["string", "null"], description: "Why it can't be run." }, last: { type: ["object", "null"], properties: { id: { type: "string" }, state: STATE, finishedAt: { type: ["integer", "null"] } } } })) })) }),
      },
      "/rooms/{room}/pipelines/runs": { post: operation("startPipeline", "Start a pipeline. It runs on in the room's sandbox: look at the run to see how it's going", { 201: answer("The run", object({ id: { type: "string" }, path: { type: "string" } })), ...MISSING, ...REFUSED }, { requestBody: body(bodies.StartPipeline) }) },
      "/rooms/{room}/pipelines/runs/{run}": {
        get: operation("getPipelineRun", "How a run is going", { ...REFUSED,
          200: answer("The run. Times are in milliseconds since 1970", object({ id: { type: "string" }, name: { type: "string" }, state: STATE, message: { type: ["string", "null"] }, stages: list(object({ name: { type: "string" }, state: { type: "string" }, ask: { type: ["string", "null"] }, steps: list(object({ name: { type: "string" }, run: { type: "string" }, state: { type: "string" }, message: { type: ["string", "null"] }, startedAt: { type: ["integer", "null"] }, finishedAt: { type: ["integer", "null"] }, kept: { type: ["object", "null"], description: "What it kept, if it was to.", properties: { files: { type: "integer" }, bytes: { type: "integer" }, problem: { type: ["string", "null"] } } } })) })) })),
        }, { parameters: [ROOM, RUN] }),
      },
      "/rooms/{room}/pipelines/runs/{run}/log": {
        get: operation("readPipelineLog", "What a step printed, up to 128 KB at a time", { ...REFUSED, 200: answer("The text, and where the next part starts", object({ text: { type: "string" }, from: { type: "integer" }, next: { type: "integer" }, size: { type: "integer" } })) }, { parameters: [ROOM, RUN, { ...STEP, in: "query" }, { name: "from", in: "query", description: "The byte to start at. The end of it, without this.", schema: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }] }),
      },
      "/rooms/{room}/pipelines/runs/{run}/stop": { post: operation("stopPipelineRun", "Stop a run. What's under finally still runs, unless it's stopped again", { ...REFUSED, 200: answer("The run", { type: "object" }) }, { parameters: [ROOM, RUN] }) },
      "/rooms/{room}/pipelines/runs/{run}/kept/{step}": { get: operation("downloadKeptFiles", "The files a step kept", { ...REFUSED, 200: answer("A zip", { type: "string", format: "binary" }, "application/zip") }, { parameters: [ROOM, RUN, { ...STEP, in: "path" }] }) },
      "/rooms/{room}/messages": {
        get: operation("readChat", "The latest messages, oldest first", { 200: answer("The messages", object({ messages: list(object({ id: { type: "string" }, at: { type: "string", format: "date-time" }, from: { type: "string" }, text: { type: "string" } })) })) }, { parameters: [ROOM, { name: "count", in: "query", schema: { type: "integer", minimum: 1, maximum: AGENT_LIMITS.messages, default: 20 } }] }),
        post: operation("postMessage", "Post in the room's chat", { 204: answer("Posted") }, { requestBody: body(bodies.PostMessage) }),
      },
    },
    components: {
      securitySchemes: { token: { type: "http", scheme: "bearer" } },
      responses: { Problem: { description: "What went wrong (RFC 9457)", content: { "application/problem+json": { schema: object({ title: { type: "string" }, status: { type: "integer" }, detail: { type: "string" }, code: { type: "string" }, errors: list(object({ path: { type: "string" }, message: { type: "string" } })) }, ["title", "status", "detail"]) } } } },
    },
  };
}
