/** The REST API described for programs (OpenAPI 3.1), made from the same schemas that check its requests. */
import { AGENT_LIMITS, ChangeFiles, ReadFiles } from "@codechatter/contracts";
import { z } from "zod";

const VERSION = { type: "string", description: "The SHA-256 of the file's text (of its bytes, for a binary file)." };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required });
const list = (items: unknown) => ({ type: "array", items });
const answer = (description: string, schema?: unknown, type = "application/json") => ({ description, ...(schema !== undefined && { content: { [type]: { schema } } }) });

const ROOM = { name: "room", in: "path", required: true, description: "The room's code.", schema: { type: "string", pattern: "^[A-Za-z0-9]{6}$" } };
const PROBLEMS = {
  400: { $ref: "#/components/responses/Problem" },
  401: { $ref: "#/components/responses/Problem" },
  403: { $ref: "#/components/responses/Problem" },
  429: { $ref: "#/components/responses/Problem" },
};

export function openApi(bodies: { RunCommand: z.ZodType; PostMessage: z.ZodType }) {
  const body = (schema: z.ZodType) => {
    const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
    return { required: true, content: { "application/json": { schema: json } } };
  };
  const operation = (operationId: string, summary: string, ok: Record<number, unknown>, more: object = {}, inRoom = true) => ({ operationId, summary, ...(inRoom && { parameters: [ROOM] }), ...more, responses: { ...ok, ...PROBLEMS } });
  return {
    openapi: "3.1.0",
    info: { title: "CodeChatter", version: "1", description: "Rooms, their files, commands and chat, with a token made in Settings, under Agents. A token can do no more than its person may in each room." },
    servers: [{ url: "/api/v1" }],
    security: [{ token: [] }],
    paths: {
      "/rooms": { get: operation("listRooms", "The rooms this token may work in", { 200: answer("The rooms", object({ rooms: list(object({ code: { type: "string" }, name: { type: "string" }, description: { type: "string" }, may: list({ enum: ["read", "edit", "chat", "run"] }) })) })) }, {}, false) },
      "/rooms/{room}/files": { get: operation("listFiles", `Every file with its size and version, ${AGENT_LIMITS.files.toLocaleString("en")} at most`, { 200: answer("The files", object({ files: list(object({ path: { type: "string" }, size: { type: "integer" }, version: VERSION, binary: { const: true } }, ["path", "size", "version"])), more: { type: "integer", description: "Files past the limit, which aren't in the list." } })) }) },
      "/rooms/{room}/file": { get: operation("readFile", "One text file as it is", { 200: answer("The file's text", { type: "string" }, "text/plain"), 404: { $ref: "#/components/responses/Problem" } }, { parameters: [ROOM, { name: "path", in: "query", required: true, schema: { type: "string" } }] }) },
      "/rooms/{room}/files/read": { post: operation("readFiles", "Several text files", { 200: answer("Those that fit in one answer, and what's left", object({ files: list(object({ path: { type: "string" }, content: { type: "string" }, version: VERSION })), left: list(object({ path: { type: "string" }, why: { enum: ["missing", "binary", "next"], description: "next: ask for it again." } })) })) }, { requestBody: body(ReadFiles) }) },
      "/rooms/{room}/files/change": { post: operation("changeFiles", "Write and remove files: all of it, or none", { 200: answer("The versions of what was written", object({ versions: { type: "object", additionalProperties: VERSION } })), 409: { $ref: "#/components/responses/Problem" } }, { requestBody: body(ChangeFiles) }) },
      "/rooms/{room}/commands": { post: operation("runCommand", `Run a command in the room's sandbox, for up to ${AGENT_LIMITS.commandSeconds} seconds`, { 200: answer("How it ended", object({ exitCode: { type: ["integer", "null"] }, output: { type: "string" }, timedOut: { type: "boolean" } })) }, { requestBody: body(bodies.RunCommand) }) },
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
