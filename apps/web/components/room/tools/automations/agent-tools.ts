/** An AI agent step's tools as its file keeps them (sandbox/image/automation/ai-agent.mjs reads the same): flows, data tables, files of the room, and sums. */

export type AgentTool =
  | { kind: "flow"; flow: string; name: string; description: string; inputs: string }
  | { kind: "table"; table: string; description: string; add: boolean }
  | { kind: "files"; paths: string; description: string }
  | { kind: "calculate" };
export type AgentToolKind = AgentTool["kind"];

export const NEW_TOOL: { [Kind in AgentToolKind]: Extract<AgentTool, { kind: Kind }> } = {
  flow: { kind: "flow", flow: "", name: "", description: "", inputs: "" },
  table: { kind: "table", table: "", description: "", add: false },
  files: { kind: "files", paths: "docs/**", description: "" },
  calculate: { kind: "calculate" },
};
export const TOOL_LABELS: Record<AgentToolKind, string> = { flow: "Flow", table: "Data table", files: "Files", calculate: "Sums" };

const text = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value));

/** The tools in a step's field, whole: what a file written by hand left out is filled in. Null when it's something else, such as an expression. */
export function toolsIn(value: unknown): AgentTool[] | null {
  let list = value;
  if (typeof value === "string") {
    if (!value.trim()) return [];
    try {
      list = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) return null;
  const tools: AgentTool[] = [];
  for (const each of list as Array<Record<string, unknown> | null>) {
    if (each?.kind === "flow") tools.push({ kind: "flow", flow: text(each.flow), name: text(each.name), description: text(each.description), inputs: text(each.inputs) });
    else if (each?.kind === "table") tools.push({ kind: "table", table: text(each.table), description: text(each.description), add: each.add === true || each.add === "true" });
    else if (each?.kind === "files") tools.push({ kind: "files", paths: text(each.paths), description: text(each.description) });
    else if (each?.kind === "calculate") tools.push({ kind: "calculate" });
    else return null;
  }
  return tools;
}

/** What a tool still needs before the step can run. */
export function missingIn(tool: AgentTool): string | null {
  if (tool.kind === "flow") return !tool.flow ? "Choose its flow." : !tool.description.trim() ? "Say what it's for: it's how the AI knows when to use it." : null;
  if (tool.kind === "table") return tool.table ? null : "Choose its table.";
  if (tool.kind === "files") return tool.paths.trim() ? null : "Say which files.";
  return null;
}

/** Where what it read tells an AI what to do (packages/contracts/src/steering.ts), in a file's line or in words. */
export type AgentPlace = { where: string; file: boolean; line: number; quote: string };
/** Those places on a run, from its step's output: nothing else is shown as one. */
export function placesSteered(output: unknown): AgentPlace[] {
  const places = (output as { steered?: unknown } | null | undefined)?.steered;
  if (!Array.isArray(places)) return [];
  return places.filter((place): place is AgentPlace => typeof place?.where === "string" && typeof place.quote === "string" && typeof place.file === "boolean" && Number.isInteger(place.line));
}

export type AgentStep = { tool: string; input: unknown; output?: string; error?: string; ms: number; steered?: { line: number; quote: string } };
/** What an agent did on a run, from its step's output. */
export function stepsTaken(output: unknown): AgentStep[] | null {
  const steps = (output as { steps?: unknown } | null | undefined)?.steps;
  return Array.isArray(steps) && steps.every((step: unknown) => typeof (step as AgentStep | null)?.tool === "string") ? (steps as AgentStep[]) : null;
}
