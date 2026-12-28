/** The tools a person's own agent gets (Nod, or another MCP client): what each takes, what it needs, and how it's described to the model. */
import { agentMay, AGENT_LIMITS, RoomCode, RoomPath, SOME_TEXT, type AgentAccess, type RoomFilesInput } from "@codechatter/contracts";
import { z } from "zod";

import type { McpTool } from "./mcp.js";

const room = RoomCode.describe("The room's code, from list_rooms.");
const path = RoomPath.describe("The file's path in the room, such as src/app.ts.");

type ToolDef = { title: string; description: string; access: AgentAccess; input: z.ZodObject; annotations: Record<string, boolean> };
const LOOKS = { readOnlyHint: true, openWorldHint: false };
const CHANGES = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

export const AGENT_TOOLS = {
  list_rooms: { title: "List rooms", description: "The CodeChatter rooms you can work in: each one's code, name, and what you may do there. Start here.", access: "read", input: z.object({}), annotations: LOOKS },
  list_files: { title: "List files", description: "Every file in a room, by path.", access: "read", input: z.object({ room }), annotations: LOOKS },
  read_file: {
    title: "Read a file",
    description: "A file as it is in the live editor now. Long files come in parts: ask for the next lines.",
    access: "read",
    input: z.object({ room, path, line: z.number().int().min(1).optional().describe("The first line to read. 1 if left out."), lines: z.number().int().min(1).max(5000).optional().describe("How many lines. 1000 if left out.") }),
    annotations: LOOKS,
  },
  search_files: { title: "Search files", description: "Lines in a room's files that contain some text (not a pattern), with their paths and line numbers.", access: "read", input: z.object({ room, query: z.string().min(1).max(500), match_case: z.boolean().optional() }), annotations: LOOKS },
  read_chat: { title: "Read the chat", description: "The latest messages in a room's chat, oldest first.", access: "read", input: z.object({ room, count: z.number().int().min(1).max(AGENT_LIMITS.messages).optional().describe("How many. 20 if left out.") }), annotations: LOOKS },
  write_file: { title: "Write a file", description: "Makes a file, with its folders, or replaces everything in one. People in the room see it at once. To change part of a file, use edit_file.", access: "edit", input: z.object({ room, path, content: z.string().max(AGENT_LIMITS.writeChars) }), annotations: { ...CHANGES, idempotentHint: true } },
  edit_file: {
    title: "Edit a file",
    description: "Replaces some text in a file with other text. The old text has to be exactly as in the file, and there only once unless you replace them all.",
    access: "edit",
    input: z.object({ room, path, old_text: z.string().min(1).max(AGENT_LIMITS.writeChars), new_text: z.string().max(AGENT_LIMITS.writeChars), replace_all: z.boolean().optional() }),
    annotations: CHANGES,
  },
  delete_file: { title: "Delete a file", description: "Moves a file or folder to the room's bin, where people can restore it.", access: "edit", input: z.object({ room, path }), annotations: CHANGES },
  send_chat: { title: "Post in the chat", description: "Posts a message in a room's chat, under your name and the person's you work for. Everyone in the room sees it.", access: "edit", input: z.object({ room, text: z.string().trim().min(1).max(AGENT_LIMITS.chatChars).meta(SOME_TEXT) }), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  run_command: {
    title: "Run a command",
    description: `Runs a shell command in the room's sandbox, a Linux container with the room's files, and gives what it printed. It's stopped after ${AGENT_LIMITS.commandSeconds} seconds, and nothing can be typed into it. Files it changes show up in the room.`,
    access: "run",
    input: z.object({ room, command: z.string().trim().min(1).max(AGENT_LIMITS.commandChars).meta(SOME_TEXT), folder: RoomPath.optional().describe("Where in the room to run it. The top folder if left out.") }),
    annotations: { ...CHANGES, openWorldHint: true },
  },
} as const satisfies Record<string, ToolDef>;
export type AgentToolName = keyof typeof AGENT_TOOLS;

export const isAgentTool = (name: string): name is AgentToolName => Object.hasOwn(AGENT_TOOLS, name);

export const toolsFor = (access: AgentAccess): McpTool[] =>
  Object.entries(AGENT_TOOLS)
    .filter(([, tool]) => agentMay(access, tool.access))
    .map(([name, { title, description, input, annotations }]) => {
      const { $schema: _, ...inputSchema } = z.toJSONSchema(input, { io: "input" }) as Record<string, unknown>;
      return { name, title, description, inputSchema, annotations: { ...annotations } };
    });

export type FilesRequest = z.input<typeof RoomFilesInput>;

/** The runner's request for a tool that works on files, or null for the ones that don't. The runner checks the path. */
export function filesRequest(name: AgentToolName, raw: unknown): FilesRequest | null {
  switch (name) {
    case "list_files":
      return { op: "list" };
    case "read_file": {
      const { path, line, lines } = AGENT_TOOLS.read_file.input.parse(raw);
      return { op: "read", path, line, lines };
    }
    case "search_files": {
      const { query, match_case } = AGENT_TOOLS.search_files.input.parse(raw);
      return { op: "search", query, matchCase: match_case };
    }
    case "write_file": {
      const { path, content } = AGENT_TOOLS.write_file.input.parse(raw);
      return { op: "write", path, content };
    }
    case "edit_file": {
      const { path, old_text, new_text, replace_all } = AGENT_TOOLS.edit_file.input.parse(raw);
      return { op: "edit", path, oldText: old_text, newText: new_text, all: replace_all };
    }
    case "delete_file":
      return { op: "delete", path: AGENT_TOOLS.delete_file.input.parse(raw).path };
    case "run_command": {
      const { command, folder } = AGENT_TOOLS.run_command.input.parse(raw);
      return { op: "command", command, folder };
    }
    default:
      return null;
  }
}

