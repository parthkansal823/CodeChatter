/**
 * Importing a workflow from n8n: its exported JSON, or nodes copied from its editor, made into a flow here. n8n's graph becomes Activepieces' tree (IF and
 * Switch become routers, Loop Over Items a loop, a Merge comes after the branches it joins), each node becomes the step we have for it, and what couldn't be
 * converted is said, in a list and on its step. Written here from n8n's JSON format; none of n8n's code is used.
 *
 * n8n's expressions are JavaScript. A field that only reads a value ({{ $json.user.login }}) becomes a path to the step it came from; steps that work
 * anything out (Edit Fields, IF and Filter with more than a path, the Code node) become code steps that run n8n's expressions as JavaScript, with $json,
 * $input, $('Node') and n8n's small helpers supplied. n8n runs most nodes once for each item; a service step here runs once, so that's said where it matters.
 */
import { CALLED_FLOW_EVENT, ERROR_FLOW_EVENT } from "@codechatter/contracts";

import type { AgentTool } from "./agent-tools";
import { BUILTINS } from "./builtins";
import { newBuiltinStep, newCodeStep, newLoopStep, SCHEMA_VERSION, type Branch, type Condition, type Flow, type FlowSettingValues, type FlowStep, type FlowSticky } from "./model";

type N8nNode = {
  name: string;
  type: string;
  typeVersion?: number;
  parameters?: Record<string, unknown>;
  position?: [number, number];
  disabled?: boolean;
  notes?: string;
  continueOnFail?: boolean;
  onError?: string;
  retryOnFail?: boolean;
};
type N8nLink = { node: string; type?: string; index?: number };
type N8nWorkflow = {
  name?: string;
  nodes: N8nNode[];
  connections?: Record<string, Record<string, Array<N8nLink[] | null> | undefined>>;
  settings?: Record<string, unknown>;
  tags?: Array<string | { name?: string }>;
  pinData?: Record<string, Array<{ json?: unknown }>>;
};

/** Something said about a node: changed on the way (it works, but differently), or left out (it needs doing by hand). */
export type ImportNote = { node: string; kind: "changed" | "left out"; text: string };
export type N8nImport = { flow: Flow; name: string; nodes: number; converted: number; notes: ImportNote[] };

/** What a node hands on, for the fields of the nodes after it: `list` reads all its items, `item` the first (n8n's $json), both paths for {{ }}. */
type Source = { list: string; item: string; many: boolean; webhook?: boolean };
type Converted = {
  steps: FlowStep[];
  output: Source;
  /** Its own step, or false when it was left out or stood in for. */
  ok: boolean;
  router?: { step: FlowStep; outputs: number[] };
  loop?: { step: FlowStep; body: Source };
};
type Built = { first: FlowStep | null; last: FlowStep | null; arrived: Map<string, number> };

const MOST_NODES = 500;
const PIECE = "@activepieces/piece-";
const NO_FAILURE_HANDLING = { continueOnFailure: { value: false }, retryOnFailure: { value: false } };
const empty = (): Built => ({ first: null, last: null, arrived: new Map() });
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const textOf = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));
const shortType = (type: string) => type.replace(/^n8n-nodes-base\./, "").replace(/^@n8n\/n8n-nodes-langchain\./, "lc.");

const JSON_TYPES: Record<string, string> = { integer: "number", number: "number", boolean: "boolean", array: "list" };
const named = (name: string) => /^[A-Za-z]\w*$/.test(name);
/** Lines an AI step reads as what to give or be given: customer (string, required): who it's for. */
const attributeLine = (name: string, type: unknown, required: boolean, description: string) =>
  `${name} (${JSON_TYPES[textOf(type)] ?? "string"}${required ? ", required" : ""})${description ? `: ${description.replace(/\s+/g, " ").trim()}` : ""}`;

/** What a workflow used as a tool is sent: n8n lists its fields, and says in $fromAI('name', 'what it is') what the model is to fill in. */
function workflowInputs(given: Record<string, unknown>): string {
  const inputs = record(given.workflowInputs);
  return listOf(inputs.schema)
    .map(record)
    .filter((field) => named(textOf(field.id)) && field.removed !== true)
    .map((field) => {
      const asked = /\$fromAI\(\s*(['"`])[^'"`]*\1\s*,\s*(['"`])([\s\S]*?)\2/.exec(textOf(record(inputs.value)[textOf(field.id)]));
      return attributeLine(textOf(field.id), field.type, field.required === true, asked?.[3] ?? "");
    })
    .join("\n");
}

/** The shape n8n's Structured Output Parser asks for, from its example or its JSON schema; null when a name in it can't be one here. */
function shapeOf(given: Record<string, unknown>): string | null {
  const read = (text: unknown) => {
    try {
      return record(JSON.parse(textOf(text)));
    } catch {
      return {};
    }
  };
  const schema = given.schemaType === "manual" ? read(given.inputSchema) : given.jsonSchema ? read(given.jsonSchema) : null;
  const needed = listOf(schema?.required);
  const lines = schema
    ? Object.entries(record(schema.properties)).map(([name, each]) => [name, attributeLine(name, record(each).type, needed.includes(name), textOf(record(each).description))])
    : Object.entries(read(given.jsonSchemaExample)).map(([name, each]) => [name, attributeLine(name, Array.isArray(each) ? "array" : typeof each, true, each && typeof each !== "object" ? `such as ${textOf(each)}` : "")]);
  return lines.length && lines.every(([name]) => named(name!)) ? lines.map(([, line]) => line).join("\n") : null;
}

/** A workflow from what was pasted: n8n's export (one, or the first of several), or what its editor copies. `pieces` are the room's, for their versions. */
export function importN8n(text: string, options: { pieces?: Record<string, { version?: string }> } = {}): N8nImport | { error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: `That isn't JSON: ${(error as Error).message}` };
  }
  const notes: ImportNote[] = [];
  if (Array.isArray(value)) {
    if (value.length > 1) notes.push({ node: "", kind: "left out", text: `There were ${value.length} workflows; this is the first. Import the others one at a time.` });
    value = value[0];
  }
  const data = record(record(value).data).nodes ? record(record(value).data) : record(value);
  if (!Array.isArray(data.nodes) || data.nodes.length === 0) return { error: "That isn't an n8n workflow: it has no nodes." };
  if (data.nodes.length > MOST_NODES) return { error: `That workflow has ${data.nodes.length} nodes; at most ${MOST_NODES} can be imported.` };
  const nodes = data.nodes.filter((node): node is N8nNode => typeof record(node).name === "string" && typeof record(node).type === "string");
  if (nodes.length === 0) return { error: "That isn't an n8n workflow: its nodes have no names or types." };
  const pieces = options.pieces ?? {};
  const result = new Converter({ ...(data as Omit<N8nWorkflow, "nodes">), nodes }, notes, Object.keys(pieces)).run();
  // Each piece's step at the version the room has, as the engine finds a piece by its name and version.
  const pin = (step: FlowStep | null | undefined) => {
    for (let current = step; current; current = current.nextAction) {
      const settings = current.settings as { pieceName?: string; pieceVersion?: string };
      if (settings.pieceName) settings.pieceVersion = pieces[settings.pieceName]?.version ?? settings.pieceVersion;
      pin(current.firstLoopAction);
      for (const child of current.children ?? []) pin(child);
    }
  };
  pin(result.flow.trigger);
  return result;
}

class Converter {
  private readonly byName = new Map<string, N8nNode>();
  private readonly outs = new Map<string, string[][]>();
  private readonly ins = new Map<string, Array<{ from: string; output: number; input: number }>>();
  /** Nodes connected to others by n8n's AI connections (a model, memory, tools): the node they serve, by name. */
  private readonly subNodes = new Map<string, Array<{ name: string; kind: string }>>();
  /** Those of them that did come over, into the step they serve. */
  private readonly broughtOver = new Set<string>();
  private readonly outputs = new Map<string, Source>();
  private readonly stepOf = new Map<string, string>();
  private readonly placed = new Set<string>();
  private readonly taken = new Set<string>(["trigger"]);
  private readonly joinSources = new Map<string, Map<number, Source>>();
  private readonly loopBodies = new Map<string, Set<string>>();
  private readonly stepNotes: Record<string, string> = {};
  private readonly pinned: Record<string, unknown> = {};
  private converted = 0;

  constructor(
    private readonly workflow: N8nWorkflow,
    private readonly notes: ImportNote[],
    private readonly pieceNames: readonly string[],
  ) {
    for (const node of workflow.nodes) if (!this.byName.has(node.name)) this.byName.set(node.name, node);
    for (const [from, kinds] of Object.entries(record(workflow.connections))) {
      for (const [kind, outputs] of Object.entries(record(kinds))) {
        listOf(outputs).forEach((links, output) => {
          for (const link of listOf(links)) {
            const to = textOf(record(link).node);
            if (!this.byName.has(to) || !this.byName.has(from)) continue;
            if (kind === "main") {
              const all = this.outs.get(from) ?? [];
              (all[output] ??= []).push(to);
              this.outs.set(from, all);
              this.ins.set(to, [...(this.ins.get(to) ?? []), { from, output, input: Number(record(link).index ?? 0) }]);
            } else if (kind.startsWith("ai_")) this.subNodes.set(to, [...(this.subNodes.get(to) ?? []), { name: from, kind }]);
          }
        });
      }
    }
    for (const node of workflow.nodes) if (shortType(node.type) === "splitInBatches") this.loopBodies.set(node.name, this.reachable(node.name, 1));
  }

  run(): N8nImport {
    const name = textOf(this.workflow.name).trim() || "Imported from n8n";
    const servedAi = new Set([...this.subNodes.values()].flat().map((helper) => helper.name));
    const candidates = this.workflow.nodes.filter((node) => shortType(node.type) !== "stickyNote" && !servedAi.has(node.name) && !(this.ins.get(node.name)?.length));
    const triggers = candidates.filter((node) => isTrigger(node.type));
    const start = triggers[0] ?? null;
    for (const other of triggers.slice(1)) this.note(other.name, "left out", "A flow here has one trigger, so this one isn't used. Make another flow for it.");
    const { step: trigger, output } = this.trigger(start);
    if (start) {
      this.placed.add(start.name);
      this.outputs.set(start.name, output);
      this.stepOf.set(start.name, "trigger");
      if (start.notes) this.addNote("trigger", start.notes);
      const [pin] = listOf(this.workflow.pinData?.[start.name]).map((each) => record(record(each).json));
      if (pin) this.pinned.trigger = output.webhook && "query" in pin ? { ...pin, queryParams: pin.query } : pin;
    }
    // Without a trigger (nodes copied from n8n's editor), whatever has nothing before it starts after the stand-in trigger, one after another.
    const roots = start ? [] : candidates.map((node) => node.name);
    let chain = start ? this.fanOutNames((this.outs.get(start.name) ?? []).flat(), output, start.name) : this.fanOutNames(roots, output);
    chain = this.placeJoins(chain, true);
    trigger.nextAction = chain.first;

    for (const node of this.workflow.nodes) {
      if (this.placed.has(node.name) || shortType(node.type) === "stickyNote" || servedAi.has(node.name) || triggers.includes(node)) continue;
      this.note(node.name, "left out", "Nothing from the trigger reaches it.");
    }
    for (const [served, helpers] of this.subNodes) {
      if (!this.placed.has(served)) continue;
      this.converted += helpers.filter((helper) => this.broughtOver.has(helper.name)).length;
      const left = helpers.map((helper) => helper.name).filter((name) => !this.broughtOver.has(name));
      this.note(served, "changed", `It uses the room's AI.${left.length ? ` What n8n gave it (${left.join(", ")}) isn't brought over.` : ""}`);
    }

    const flow: Flow = { displayName: name, schemaVersion: SCHEMA_VERSION, trigger, description: "Imported from n8n." };
    const tags = listOf(this.workflow.tags).map((tag) => (typeof tag === "string" ? tag : textOf(record(tag).name)).trim().toLowerCase()).filter(Boolean);
    if (tags.length) flow.tags = [...new Set(tags)].slice(0, 20);
    const settings = this.settings();
    if (Object.keys(settings).length) flow.settings = settings;
    const stickies = this.stickies();
    if (stickies.length) flow.stickies = stickies;
    for (const note of this.notes) {
      const step = this.stepOf.get(note.node);
      if (step) this.addNote(step, note.text);
    }
    if (Object.keys(this.stepNotes).length) flow.stepNotes = this.stepNotes;
    if (Object.keys(this.pinned).length) flow.pinned = this.pinned;
    const working = this.workflow.nodes.filter((node) => shortType(node.type) !== "stickyNote");
    return { flow, name, nodes: working.length, converted: this.converted + (start ? 1 : 0), notes: this.notes };
  }

  // ——— The graph ———

  /** Nodes reachable from one output of a node, not going through it again: what's inside a Loop Over Items. */
  private reachable(from: string, output: number): Set<string> {
    const seen = new Set<string>();
    const walk = (name: string) => {
      if (name === from || seen.has(name)) return;
      seen.add(name);
      for (const next of (this.outs.get(name) ?? []).flat()) walk(next);
    };
    for (const next of this.outs.get(from)?.[output] ?? []) walk(next);
    return seen;
  }

  /** How many connections a node waits for before it can be placed: more than one makes it a join (a Merge, or where branches meet). */
  private needed(name: string): number {
    const body = this.loopBodies.get(name);
    const links = (this.ins.get(name) ?? []).filter((link) => !body?.has(link.from) && this.byName.has(link.from) && shortType(this.byName.get(link.from)!.type) !== "stickyNote");
    return new Set(links.map((link) => `${link.from}:${link.output}`)).size;
  }

  /** Several nodes after one output: n8n runs each with the same items, so here they come one after another. */
  private fanOutNames(targets: readonly string[], source: Source, from?: string): Built {
    let built = empty();
    for (const target of targets) {
      if (this.needed(target) > 1) {
        const input = (this.ins.get(target) ?? []).find((link) => link.from === from)?.input ?? (this.joinSources.get(target)?.size ?? 0);
        const sources = this.joinSources.get(target) ?? new Map<number, Source>();
        if (!sources.has(input)) sources.set(input, source);
        this.joinSources.set(target, sources);
        built.arrived.set(target, (built.arrived.get(target) ?? 0) + 1);
        continue;
      }
      if (this.placed.has(target)) continue; // the way back to a Loop Over Items, or a loop n8n allows and a flow here can't
      built = append(built, this.node(target, source));
    }
    return this.placeJoins(built);
  }

  /** Joins every way into which has arrived here go after what's built; the rest wait for the level above (or the end, when `last`). */
  private placeJoins(built: Built, last = false): Built {
    for (let changed = true; changed; ) {
      changed = false;
      for (const [join, count] of [...built.arrived]) {
        if (this.placed.has(join)) {
          built.arrived.delete(join);
          continue;
        }
        if (count < this.needed(join) && !last) continue;
        if (count < this.needed(join)) this.note(join, "changed", "Not every way into it comes from the trigger, so it's placed at the end.");
        built.arrived.delete(join);
        const sources = this.joinSources.get(join) ?? new Map<number, Source>();
        const first = sources.get(0) ?? [...sources.values()][0];
        built = append(built, this.node(join, first ?? { list: "trigger.output", item: "trigger.output", many: false }));
        changed = true;
      }
    }
    return built;
  }

  /** A node and what comes after it. */
  private node(name: string, source: Source): Built {
    this.placed.add(name);
    const node = this.byName.get(name)!;
    const result = node.disabled ? this.turnedOff(node, source) : this.convert(node, source);
    if (result.ok) this.converted++;
    this.outputs.set(name, result.output);
    if (result.steps[0]) this.stepOf.set(name, result.steps[0].name);
    if (node.notes && result.steps[0]) this.addNote(result.steps[0].name, node.notes);
    for (const step of result.steps) this.failures(node, step);
    this.pin(node, result);
    let built = empty();
    for (const step of result.steps) built = append(built, { first: step, last: step, arrived: new Map() });
    const outs = this.outs.get(name) ?? [];
    if (result.router) {
      const { step, outputs } = result.router;
      const arrived = new Map<string, number>();
      step.children = outputs.map((output) => {
        if (output < 0) return null;
        const branch = this.fanOutNames(outs[output] ?? [], result.output, name);
        for (const [join, count] of branch.arrived) arrived.set(join, (arrived.get(join) ?? 0) + count);
        return branch.first;
      });
      const covered = new Set(outputs);
      const rest = outs.flatMap((targets, index) => (covered.has(index) ? [] : targets));
      if (rest.length) this.note(name, "changed", "Some of its outputs have no branch here; what was on them comes after it.");
      built = append(built, this.placeJoins({ first: null, last: null, arrived }));
      return append(built, this.fanOutNames(rest, result.output, name));
    }
    if (result.loop) {
      const body = this.fanOutNames(outs[1] ?? [], result.loop.body, name);
      result.loop.step.firstLoopAction = body.first;
      if ((outs[0] ?? []).length) this.note(name, "changed", "After the loop, the steps read what went into it; n8n handed on what the loop gave back.");
      return append(built, this.fanOutNames(outs[0] ?? [], result.output, name));
    }
    if (outs.length > 1 && outs.slice(1).some((targets) => targets.length)) this.note(name, "changed", "It had more than one output; here what's on each comes one after another.");
    return append(built, this.fanOutNames(outs.flat(), result.output, name));
  }

  // ——— Steps ———

  private stepName(node: N8nNode, suffix = ""): string {
    const base = `${node.name}${suffix}`.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "step";
    const clean = /^[a-z]/.test(base) ? base : `step_${base}`;
    let name = clean;
    for (let copy = 2; this.taken.has(name); copy++) name = `${clean}_${copy}`;
    this.taken.add(name);
    return name;
  }

  private builtin(node: N8nNode, kind: string, input: Record<string, unknown>, suffix = ""): FlowStep {
    const step = newBuiltinStep(this.stepName(node, suffix), kind);
    step.displayName = suffix ? `${node.name} (${BUILTINS[kind]?.label ?? kind})` : node.name;
    step.settings = { ...step.settings, input: { ...(BUILTINS[kind]?.defaults ?? {}), ...input } };
    return step;
  }

  private code(node: N8nNode, source: string, input: Record<string, unknown>, suffix = "", display?: string): FlowStep {
    const step = newCodeStep(this.stepName(node, suffix));
    step.displayName = display ?? node.name;
    step.settings = { ...step.settings, sourceCode: { code: source, packageJson: "{}" }, input };
    return step;
  }

  private piece(node: N8nNode, piece: string, actionName: string, input: Record<string, unknown>): FlowStep {
    return { name: this.stepName(node), type: "PIECE", displayName: node.name, valid: true, skip: false, settings: { pieceName: `${PIECE}${piece}`, pieceVersion: "", actionName, input, propertySettings: {}, errorHandlingOptions: NO_FAILURE_HANDLING }, nextAction: null };
  }

  private failures(node: N8nNode, step: FlowStep) {
    if (step.type !== "CODE" && step.type !== "PIECE") return;
    const go = node.continueOnFail === true || node.onError === "continueRegularOutput" || node.onError === "continueErrorOutput";
    if (!go && !node.retryOnFail) return;
    step.settings = { ...step.settings, errorHandlingOptions: { continueOnFailure: { value: go }, retryOnFailure: { value: Boolean(node.retryOnFail) } } };
    if (node.onError === "continueErrorOutput") this.note(node.name, "changed", "Its error output isn't here: a failure goes on to the next step.");
  }

  /** A node we have nothing for: a turned-off code step in its place, keeping n8n's settings in a comment, that says so if it's turned on. */
  private standIn(node: N8nNode, source: Source, why: string): Converted {
    const settings = JSON.stringify(node.parameters ?? {}, null, 2).slice(0, 4000).split("\n").map((line) => `// ${line}`).join("\n");
    const message = `Not converted from n8n: ${node.name}. ${why}`;
    const step = this.code(node, `// From n8n: ${node.name} (${node.type}). ${why}\n// Its settings there:\n${settings}\nexport const code = async () => {\n  throw new Error(${JSON.stringify(message)});\n};\n`, {});
    step.skip = true;
    this.note(node.name, "left out", `${why} It's a turned-off step for now.`);
    return { steps: [step], output: source, ok: false };
  }

  private turnedOff(node: N8nNode, source: Source): Converted {
    const result = this.convert(node, source);
    for (const step of result.steps) step.skip = true;
    if (result.router || result.loop) return result;
    return { ...result, output: source };
  }

  /** Each n8n node, as the step we have for it. */
  private convert(node: N8nNode, source: Source): Converted {
    const p = record(node.parameters);
    const type = shortType(node.type);
    const after = (step: FlowStep, output = listSource(step.name)): Converted => ({ steps: [step], output, ok: true });
    const once = (step: FlowStep, output: Source): Converted => {
      if (source.many) this.note(node.name, "changed", "n8n ran it for each item; here it runs once, with the first. To do it for each, put it in a Loop on items.");
      return { steps: [step], output, ok: true };
    };
    switch (type) {
      case "noOp":
        this.note(node.name, "left out", "n8n's No Operation does nothing, so it's left out.");
        return { steps: [], output: source, ok: true };
      case "set":
        return this.editFields(node, p, source);
      case "filter":
        return this.filter(node, p, source);
      case "if":
        return this.branches(node, [this.ifRule(p)], source, { names: ["True", "False"], fallbackOutput: 1 });
      case "switch":
        return this.switch(node, p, source);
      case "code":
      case "function":
      case "functionItem":
        return this.codeNode(node, p, source, type);
      case "splitInBatches": {
        if (Number(node.typeVersion ?? 1) < 3) return this.standIn(node, source, "Only Loop Over Items from n8n 1.0 on is converted.");
        const step = newLoopStep(this.stepName(node));
        step.displayName = node.name;
        step.settings = { items: `{{${source.list}}}` };
        if (Number(p.batchSize ?? 1) > 1) this.note(node.name, "changed", `n8n took ${p.batchSize} items at a time; here it's one at a time.`);
        return { steps: [step], output: source, ok: true, loop: { step, body: { list: `${step.name}.output.item`, item: `${step.name}.output.item`, many: false } } };
      }
      case "sort": {
        const fields = listOf(record(p.sortFieldsUi).sortField).map(record);
        if (p.type && p.type !== "simple") return this.standIn(node, source, "Only sorting by fields is converted.");
        const [first] = fields;
        if (fields.length > 1) this.note(node.name, "changed", `It sorts by ${textOf(first?.fieldName)} only; n8n also sorted by ${fields.slice(1).map((field) => textOf(field.fieldName)).join(", ")}.`);
        return after(this.builtin(node, "sort", { items: `{{${source.list}}}`, field: textOf(first?.fieldName), direction: first?.order === "descending" ? "descending" : "ascending", compare_as: "text" }));
      }
      case "limit":
        return after(this.builtin(node, "limit", { items: `{{${source.list}}}`, max: String(p.maxItems ?? 1), from: p.keep === "lastItems" ? "end" : "start" }));
      case "aggregate": {
        const fields = listOf(record(p.fieldsToAggregate).fieldToAggregate).map((field) => textOf(record(field).fieldToAggregate)).filter(Boolean);
        return after(this.builtin(node, "aggregate", { items: `{{${source.list}}}`, fields: p.aggregate === "aggregateAllItemData" ? "" : fields.join(", "), skip_empty: !record(p.options).keepMissing }));
      }
      case "summarize": {
        const values = listOf(record(p.fieldsToSummarize).values).map(record);
        const first = values[0] ?? { aggregation: "count", field: "" };
        const operations: Record<string, string> = { count: "count", countUnique: "count_unique", sum: "sum", average: "average", min: "min", max: "max", concatenate: "join", append: "join" };
        if (values.length > 1) this.note(node.name, "changed", "It works out the first of n8n's sums only; add a Summarize step for each of the others.");
        return after(this.builtin(node, "summarize", { items: `{{${source.list}}}`, operation: operations[textOf(first.aggregation)] ?? "count", field: textOf(first.field), group_by: textOf(p.fieldsToSplitBy), separator: textOf(first.customSeparator) || ", " }));
      }
      case "removeDuplicates": {
        if (p.operation && p.operation !== "removeDuplicateInputItems") return this.standIn(node, source, "Only removing duplicates among the items it's given is converted.");
        if (p.compare === "allFieldsExcept") this.note(node.name, "changed", "It compares whole items; n8n left some fields out of the comparison.");
        return after(this.builtin(node, "remove_duplicates", { items: `{{${source.list}}}`, fields: p.compare === "selectedFields" ? textOf(p.fieldsToCompare) : "", keep: "first" }));
      }
      case "splitOut":
        return after(this.builtin(node, "split_out", { items: `{{${source.list}}}`, field: textOf(p.fieldToSplitOut), keep_other_fields: p.include === "allOtherFields" || p.include === "selectedOtherFields" }));
      case "renameKeys": {
        const renames = Object.fromEntries(listOf(record(p.keys).key).map(record).map((key) => [textOf(key.currentKey), textOf(key.newKey)]).filter(([from]) => from));
        return after(this.builtin(node, "rename_keys", { items: `{{${source.list}}}`, renames }));
      }
      case "merge":
        return this.merge(node, p, source);
      case "compareDatasets": {
        const [pair] = listOf(record(p.mergeByFields).values).map(record);
        const sources = this.joinSources.get(node.name);
        this.note(node.name, "changed", "Its four outputs are one result here, with each list in it; the steps after it come one after another.");
        return after(this.builtin(node, "compare_datasets", { first: `{{${(sources?.get(0) ?? source).list}}}`, second: `{{${(sources?.get(1) ?? source).list}}}`, first_key: textOf(pair?.field1), second_key: textOf(pair?.field2) }), objectSource(this.lastName()));
      }
      case "stopAndError":
        return after(this.builtin(node, "stop_and_error", { message: p.errorType === "errorObject" ? textOf(p.errorObject) : this.template(node, p.errorMessage, source) }));
      case "executeCommand":
        return once(this.builtin(node, "run_command", { command: this.template(node, p.command, source), fail_on_error: true }), objectSource(this.lastName()));
      case "executeWorkflow": {
        this.note(node.name, "changed", "Choose the flow it calls: n8n's workflow ids aren't flows here.");
        return once(this.builtin(node, "call_flow", { flow: "", data: `{{${source.item}}}`, wait: record(p.options).waitForSubWorkflow !== false }), objectSource(this.lastName()));
      }
      case "wait":
        return this.wait(node, p, source);
      case "httpRequest":
        return this.http(node, p, source);
      case "respondToWebhook":
        return this.respond(node, p, source);
      case "iCal": {
        const more = record(p.additionalFields);
        const organizer = record(more.organizer);
        return once(this.builtin(node, "ical", { title: this.template(node, p.title, source), start: this.template(node, p.start, source), end: this.template(node, p.end, source), all_day: Boolean(p.allDay), description: this.template(node, more.description, source), location: this.template(node, more.location, source), url: this.template(node, more.url, source), organizer: this.template(node, organizer.email ?? more.organizer, source), file_name: textOf(more.fileName) || "event.ics" }), objectSource(this.lastName()));
      }
      case "lc.informationExtractor": {
        const attributes = listOf(record(p.attributes).attributes).map(record).map((each) => ({ name: textOf(each.name), type: ["number", "boolean", "date"].includes(textOf(each.type)) ? textOf(each.type) : "string", description: textOf(each.description), required: Boolean(each.required) }));
        if (p.schemaType && p.schemaType !== "fromAttributes") return this.standIn(node, source, "Only attributes listed one by one are converted, not a JSON schema.");
        return once(this.builtin(node, "ai_extract", { text: this.template(node, p.text, source), attributes: JSON.stringify(attributes), instructions: textOf(record(p.options).systemPromptTemplate) }), objectSource(this.lastName()));
      }
      case "lc.textClassifier":
        return this.classify(node, p, source);
      case "lc.sentimentAnalysis":
        return this.sentiment(node, p, source);
      case "lc.chainSummarization": {
        this.note(node.name, "changed", "It summarizes the items it's given, written out as JSON.");
        return once(this.builtin(node, "ai_summarize", { text: `{{${source.list}}}`, length: "paragraph" }), objectSource(this.lastName()));
      }
      case "lc.agent":
        return once(this.agent(node, p, source), objectSource(this.lastName()));
      case "lc.chainLlm":
      case "lc.openAi": {
        const messages = listOf(record(p.messages).values ?? record(p.messages).messageValues).map(record);
        const system = messages.filter((message) => message.role === "system" || message.type === "SystemMessagePromptTemplate").map((message) => textOf(message.content ?? message.message)).join("\n");
        const said = messages.filter((message) => !(message.role === "system" || message.type === "SystemMessagePromptTemplate")).map((message) => textOf(message.content ?? message.message)).join("\n");
        const prompt = type === "lc.openAi" ? said : p.promptType === "define" ? p.text : "={{ $json.chatInput }}";
        return once(this.builtin(node, "ask_ai", { prompt: this.template(node, prompt, source), instructions: this.template(node, textOf(record(p.options).systemMessage) || system, source), json: Boolean(p.hasOutputParser) }), objectSource(this.lastName()));
      }
      default: {
        const service = type.replace(/^lc\./, "").replace(/Tool$/, "");
        const piece = this.pieceNames.find((name) => name.replace(PIECE, "").replace(/-/g, "") === service.toLowerCase());
        return this.standIn(node, source, piece ? `There's a ${service.charAt(0).toUpperCase()}${service.slice(1)} piece here: put its step in instead.` : `There's no step here for n8n's ${node.type}.`);
      }
    }
  }

  /** n8n's AI Agent: its task, and of what's connected to it, the memory, the sums, the workflows it calls and the shape of its answer. */
  private agent(node: N8nNode, p: Record<string, unknown>, source: Source): FlowStep {
    const options = record(p.options);
    const tools: AgentTool[] = [];
    const input: Record<string, unknown> = {
      prompt: this.template(node, p.promptType === "define" || p.text ? p.text : "={{ $json.chatInput }}", source),
      instructions: this.template(node, options.systemMessage, source),
      rounds: Number(options.maxIterations) || 10,
    };
    for (const { name } of this.subNodes.get(node.name) ?? []) {
      const helper = this.byName.get(name)!;
      const given = record(helper.parameters);
      if (helper.disabled) continue;
      const type = shortType(helper.type);
      if (type === "lc.toolCalculator") tools.push({ kind: "calculate" });
      else if (type === "lc.memoryBufferWindow") {
        input.memory = this.template(helper, given.sessionKey || "={{ $json.sessionId }}", source);
        // n8n counts a question and its answer as one.
        input.memory_messages = Math.min((Number(given.contextWindowLength) || 5) * 2, 100);
      } else if (type === "lc.toolWorkflow") {
        tools.push({ kind: "flow", flow: "", name: textOf(given.name) || name, description: textOf(given.description), inputs: workflowInputs(given) });
        const called = textOf(record(given.workflowId).cachedResultName);
        this.note(node.name, "left out", `Its tool ${name} calls ${called ? `the workflow "${called}"` : "another workflow"}: import that one too, and choose it among this step's tools.`);
      } else if (type === "lc.outputParserStructured") {
        const shape = shapeOf(given);
        if (!shape) continue;
        input.shape = shape;
      } else continue;
      this.broughtOver.add(name);
    }
    return this.builtin(node, "ai_agent", { ...input, tools });
  }

  private lastName(): string {
    return [...this.taken].at(-1) ?? "trigger";
  }

  // ——— Expressions ———

  /** A field's value with n8n's {{ }} that only read a value made into paths; what's more than that is kept and said. */
  private template(node: N8nNode, value: unknown, source: Source): string {
    const text = textOf(value);
    if (!text.startsWith("=")) return text;
    const unknown: string[] = [];
    const out = text.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (whole, inner: string) => {
      const path = this.pathOf(inner, source);
      if (path !== null) return `{{${path}}}`;
      unknown.push(inner.trim());
      return whole;
    });
    if (unknown.length) this.note(node.name, "left out", `Change ${unknown.map((each) => `{{ ${each} }}`).join(", ")}: it works something out, and a field here can only read a value.`);
    return out;
  }

  /** Any value with templates inside it. */
  private values(node: N8nNode, value: unknown, source: Source): unknown {
    if (typeof value === "string") return this.template(node, value, source);
    if (Array.isArray(value)) return value.map((each) => this.values(node, each, source));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, this.values(node, each, source)]));
    return value;
  }

  /** An n8n expression that only reads a value, as a path here, or null. */
  private pathOf(expression: string, source: Source): string | null {
    const text = expression.trim();
    const tail = (rest: string) => (TAIL.test(rest) ? rest.replace(/\['([^']*)'\]/g, (_, key: string) => `[${JSON.stringify(key)}]`) : null);
    let match = /^\$json((?:\.|\[)[\s\S]*)?$/.exec(text) ?? /^\$input\.(?:item|first\(\))\.json((?:\.|\[)[\s\S]*)?$/.exec(text);
    if (match) {
      const rest = tail(match[1] ?? "");
      if (rest === null) return null;
      return `${source.item}${source.webhook ? rest.replace(/^\.query\b/, ".queryParams") : rest}`;
    }
    match =
      /^\$\(\s*(['"])(.+?)\1\s*\)\.(?:item|first\(\)|last\(\))\.json((?:\.|\[)[\s\S]*)?$/.exec(text) ??
      /^\$node\[\s*(['"])(.+?)\1\s*\]\.json((?:\.|\[)[\s\S]*)?$/.exec(text) ??
      /^\$items\(\s*(['"])(.+?)\1\s*\)\[0\]\.json((?:\.|\[)[\s\S]*)?$/.exec(text);
    if (match) {
      const from = this.outputs.get(match[2]!);
      const rest = tail(match[3] ?? "");
      if (!from || rest === null) return null;
      return `${from.item}${from.webhook ? rest.replace(/^\.query\b/, ".queryParams") : rest}`;
    }
    match = /^\$vars\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(text);
    return match ? `variables.${match[1]}` : null;
  }

  /** What a code step needs to run n8n's expressions: the nodes and variables they read, as its inputs. */
  private scope(node: N8nNode, codeText: string, source: Source): Record<string, unknown> {
    const nodes: Record<string, string> = {};
    for (const match of codeText.matchAll(/\$\(\s*(['"])(.+?)\1\s*\)|\$node\[\s*(['"])(.+?)\3\s*\]|\$items\(\s*(['"])(.+?)\5/g)) {
      const name = match[2] ?? match[4] ?? match[6] ?? "";
      const from = this.outputs.get(name);
      if (from) nodes[name] = `{{${from.list}}}`;
      else this.note(node.name, "left out", `It reads ${name}, which comes later or isn't converted.`);
    }
    const vars = Object.fromEntries([...codeText.matchAll(/\$vars\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => [match[1], `{{variables.${match[1]}}}`]));
    if (/\$env\b/.test(codeText)) this.note(node.name, "left out", "It reads $env, n8n's environment, which a flow here can't: use the room's variables.");
    if (/\$now\b|\$today\b|\bDateTime\b/.test(codeText)) this.note(node.name, "changed", "$now and $today are plain JavaScript dates here, not n8n's Luxon ones.");
    if (/\brequire\s*\(/.test(codeText)) this.note(node.name, "changed", "It loads packages; a code step here has only Node's own unless you add them to it.");
    return { items: `{{${source.list}}}`, ...(Object.keys(nodes).length && { nodes }), ...(Object.keys(vars).length && { vars }) };
  }

  // ——— Nodes with more to them ———

  private editFields(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    if (p.mode === "raw") {
      const json = textOf(p.jsonOutput);
      const keep = Boolean(p.includeOtherFields);
      const body = `    const set = ${jsOf(json.startsWith("=") ? json : `=${json}`, true)};\n    return ${keep ? "{ ...$json, ...(typeof set === \"string\" ? JSON.parse(set) : set) }" : "typeof set === \"string\" ? JSON.parse(set) : set"};`;
      return { steps: [this.code(node, perItem(this.workflow.name, body), this.scope(node, json, source))], output: listSource(this.lastName()), ok: true };
    }
    const version = Number(node.typeVersion ?? 1);
    const assignments: Array<{ name: string; value: unknown; type: string }> = [];
    if (version >= 3.3) for (const each of listOf(record(p.assignments).assignments).map(record)) assignments.push({ name: textOf(each.name), value: each.value, type: textOf(each.type) || "string" });
    else if (version >= 3) for (const each of listOf(record(p.fields).values).map(record)) assignments.push({ name: textOf(each.name), value: each[`${textOf(each.type).replace(/Value$/, "") || "string"}Value`] ?? each.stringValue, type: textOf(each.type).replace(/Value$/, "") || "string" });
    else for (const [kind, list] of Object.entries(record(p.values))) for (const each of listOf(list).map(record)) assignments.push({ name: textOf(each.name), value: each.value, type: kind });
    const keepOthers = version >= 3.3 ? p.includeOtherFields === true : version >= 3 ? p.include === "all" : p.keepOnlySet !== true;
    // Plain values and values that only read the item's own fields are Edit Fields; anything worked out is a code step.
    const plain = keepOthers && assignments.every((each) => !textOf(each.value).startsWith("=") || /^=\{\{\s*\$json(\.[A-Za-z_$][\w$]*)+\s*\}\}$/.test(textOf(each.value).trim()));
    if (plain && assignments.every((each) => !each.name.includes("."))) {
      const fields = Object.fromEntries(assignments.map((each) => {
        const value = textOf(each.value);
        return [each.name, value.startsWith("=") ? `$item${/\$json([\w$.]+)/.exec(value)![1]}` : typed(each.value, each.type)];
      }));
      return { steps: [this.builtin(node, "edit_fields", { items: `{{${source.list}}}`, mode: "set", fields })], output: listSource(this.lastName()), ok: true };
    }
    const lines = assignments.map((each) => `    put(out, ${JSON.stringify(each.name)}, ${textOf(each.value).startsWith("=") ? jsOf(textOf(each.value), true) : JSON.stringify(typed(each.value, each.type))});`);
    const body = `    const out = ${keepOthers ? "{ ...$json }" : "{}"};\n${lines.join("\n")}\n    return out;`;
    return { steps: [this.code(node, perItem(this.workflow.name, body), this.scope(node, assignments.map((each) => textOf(each.value)).join("\n"), source))], output: listSource(this.lastName()), ok: true };
  }

  private filter(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const rule = conditionsOf(p.conditions, p.combineOperation);
    const [only] = rule.conditions;
    const test = only && rule.conditions.length === 1 ? FILTER_TESTS[`${only.type}:${only.op}`] ?? FILTER_TESTS[`any:${only.op}`] : undefined;
    const field = only ? /^=\{\{\s*\$json((?:\.[A-Za-z_$][\w$]*)+)\s*\}\}$/.exec(textOf(only.left).trim())?.[1]?.slice(1) : undefined;
    if (test && field !== undefined && !textOf(only?.right).startsWith("=") && rule.exact) {
      return { steps: [this.builtin(node, "filter", { items: `{{${source.list}}}`, field, test, value: textOf(only?.right), keep: "passing" })], output: listSource(this.lastName()), ok: true };
    }
    const body = `  return list(inputs.items).filter(($json, $itemIndex) => {\n    const $input = { ...input, item: { json: $json } };\n    return ${ruleJs(rule)};\n  });`;
    return { steps: [this.code(node, codeWith(this.workflow.name, body), this.scope(node, JSON.stringify(rule), source))], output: listSource(this.lastName()), ok: true };
  }

  private ifRule(p: Record<string, unknown>): Rule {
    return conditionsOf(p.conditions, p.combineOperation);
  }

  private switch(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const version = Number(node.typeVersion ?? 1);
    const options = record(p.options);
    if (p.mode === "expression") {
      const outputs = Number(p.numberOutputs ?? 4);
      const rules: Rule[] = Array.from({ length: outputs }, (_, index) => ({ conditions: [{ type: "number", op: "equals", left: p.output, right: index }], and: true, exact: true }));
      return this.branches(node, rules, source, { names: rules.map((_, index) => `Output ${index}`) });
    }
    let rules: Rule[];
    let names: string[];
    if (version >= 3) {
      const values = listOf(record(p.rules).values).map(record);
      rules = values.map((value) => conditionsOf(value.conditions));
      names = values.map((value, index) => (value.renameOutput && textOf(value.outputKey) ? textOf(value.outputKey) : `Rule ${index + 1}`));
    } else {
      const type = textOf(p.dataType) || "number";
      const values = listOf(record(p.rules).rules).map(record);
      rules = values.map((value) => ({ conditions: [{ type, op: OLD_OPERATIONS[textOf(value.operation)] ?? textOf(value.operation), left: p.value1, right: value.value2 }], and: true, exact: true }));
      names = values.map((_, index) => `Rule ${index + 1}`);
    }
    const fallback = version >= 3 ? options.fallbackOutput : p.fallbackOutput;
    const extra = fallback === "extra" ? rules.length : typeof fallback === "number" && fallback >= 0 ? -2 : -1;
    if (extra === -2) this.note(node.name, "changed", "n8n sent what matched no rule to one of the rules' outputs; here it goes nowhere.");
    return this.branches(node, rules, source, { names, fallbackOutput: extra >= 0 ? extra : undefined, all: options.allMatchingOutputs === true });
  }

  /** IF and Switch: a router, with its conditions as ours when each only compares a value, or worked out first by a code step when not. */
  private branches(node: N8nNode, rules: Rule[], source: Source, options: { names: string[]; fallbackOutput?: number; all?: boolean }): Converted {
    const simple = rules.map((rule) => this.routerConditions(rule, source));
    const steps: FlowStep[] = [];
    let conditions: Condition[][][];
    if (simple.every((each): each is Condition[][] => each !== null)) conditions = simple;
    else {
      const body = `  const $json = list(inputs.items)[0];\n  const $itemIndex = 0;\n  const $input = { ...input, item: { json: $json } };\n  return { matches: [\n${rules.map((rule) => `    ${ruleJs(rule)},`).join("\n")}\n  ] };`;
      const test = this.code(node, codeWith(this.workflow.name, body), this.scope(node, JSON.stringify(rules), source), "_test", `${node.name}: the test`);
      steps.push(test);
      conditions = rules.map((_, index) => [[{ operator: "BOOLEAN_IS_TRUE", firstValue: `{{${test.name}.output.matches[${index}]}}`, secondValue: "", caseSensitive: false }]]);
    }
    if (source.many) this.note(node.name, "changed", "n8n sent each item down its own branch; here the first item chooses the branch.");
    const router: FlowStep = { name: this.stepName(node), type: "ROUTER", displayName: node.name, valid: true, skip: false, settings: { executionType: options.all ? "EXECUTE_ALL_MATCH" : "EXECUTE_FIRST_MATCH", branches: [] as Branch[] }, children: [], nextAction: null };
    const branches: Branch[] = conditions.map((each, index) => ({ branchName: options.names[index] ?? `Branch ${index + 1}`, branchType: "CONDITION", conditions: each }));
    branches.push({ branchName: options.fallbackOutput !== undefined ? (options.names[options.fallbackOutput] ?? "Otherwise") : "Otherwise", branchType: "FALLBACK" });
    router.settings = { ...router.settings, branches };
    steps.push(router);
    return { steps, output: source, ok: true, router: { step: router, outputs: [...conditions.map((_, index) => index), options.fallbackOutput ?? -1] } };
  }

  /** A rule as a router's conditions (alternatives, each all of its conditions), or null when one is more than a value compared. */
  private routerConditions(rule: Rule, source: Source): Condition[][] | null {
    const each: Condition[] = [];
    for (const condition of rule.conditions) {
      const operator = ROUTER_OPERATORS[`${condition.type}:${condition.op}`] ?? ROUTER_OPERATORS[`any:${condition.op}`];
      const first = this.plainValue(condition.left, source);
      const second = this.plainValue(condition.right, source);
      if (!operator || first === null || second === null) return null;
      each.push({ operator, firstValue: first, secondValue: second, caseSensitive: rule.exact });
    }
    return rule.and ? [each] : each.map((condition) => [condition]);
  }

  /** A value with no expression, or one that only reads a value; null otherwise. */
  private plainValue(value: unknown, source: Source): string | null {
    const text = value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value);
    if (!text.startsWith("=")) return text;
    let fine = true;
    const out = text.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (_, inner: string) => {
      const path = this.pathOf(inner, source);
      if (path === null) fine = false;
      return `{{${path}}}`;
    });
    return fine ? out : null;
  }

  private merge(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const sources = this.joinSources.get(node.name) ?? new Map<number, Source>();
    if (sources.size < 2) {
      this.note(node.name, "changed", "Only one of its inputs is connected, so it hands that on.");
      return { steps: [], output: source, ok: true };
    }
    const first = sources.get(0) ?? source;
    const second = sources.get(1) ?? source;
    if ((sources.size || 1) > 2 || Number(p.numberInputs ?? 2) > 2) this.note(node.name, "changed", "It merges the first two inputs; n8n merged more.");
    const version = Number(node.typeVersion ?? 1);
    const mode = textOf(p.mode) || "append";
    const how = version >= 3 && mode === "combine" ? textOf(p.combineBy) || "combineByFields" : version < 3 && mode === "combine" ? ({ mergeByFields: "combineByFields", mergeByPosition: "combineByPosition", multiplex: "combineAll" } as Record<string, string>)[textOf(p.combinationMode) || "mergeByFields"] ?? "" : mode;
    const base = { first: `{{${first.list}}}`, second: `{{${second.list}}}` };
    if (how === "append") return { steps: [this.builtin(node, "merge", { ...base, mode: "append" })], output: listSource(this.lastName()), ok: true };
    if (how === "combineByPosition") return { steps: [this.builtin(node, "merge", { ...base, mode: "position" })], output: listSource(this.lastName()), ok: true };
    if (how === "combineAll") return { steps: [this.builtin(node, "merge", { ...base, mode: "every_pair" })], output: listSource(this.lastName()), ok: true };
    if (how === "combineByFields") {
      const pair = listOf(record(p.mergeByFields).values).map(record)[0];
      const fields = textOf(p.fieldsToMatchString).split(",").map((each) => each.trim()).filter(Boolean);
      const keep = ({ keepMatches: "both", keepEverything: "all", enrichInput1: "all_first", keepNonMatches: "unmatched" } as Record<string, string>)[textOf(p.joinMode) || "keepMatches"];
      if (!keep) this.note(node.name, "changed", "n8n kept the second input's items with their matches; here it's only the matches.");
      return { steps: [this.builtin(node, "merge", { ...base, mode: "match", first_key: textOf(pair?.field1) || fields[0] || "", second_key: textOf(pair?.field2) || fields[0] || "", keep: keep ?? "both" })], output: listSource(this.lastName()), ok: true };
    }
    if (mode === "chooseBranch") {
      this.note(node.name, "changed", "n8n's Choose Branch: it hands on what came on the chosen input, after both have run.");
      return { steps: [], output: textOf(p.output) === "input2" ? second : first, ok: true };
    }
    return this.standIn(node, source, "Merging with SQL isn't converted.");
  }

  private codeNode(node: N8nNode, p: Record<string, unknown>, source: Source, type: string): Converted {
    const python = p.language === "python" || p.language === "pythonNative";
    if (python) return this.standIn(node, source, "Python code isn't converted: a code step here is JavaScript. Its code is in a comment, to rewrite.");
    const userCode = type === "code" ? textOf(p.jsCode) || textOf(p.functionCode) : textOf(p.functionCode);
    const eachItem = type === "functionItem" || (type === "code" && p.mode === "runOnceForEachItem");
    const indented = userCode.split("\n").map((line) => `      ${line}`).join("\n");
    const body = eachItem
      ? `  const all = list(inputs.items);\n  const results = [];\n  for (const [$itemIndex, json] of all.entries()) {\n    const out = await (async ($json, item, $input) => {\n${indented}\n    })(json, json, { ...input, item: { json } });\n    results.push(...asItems(out));\n  }\n  return results;`
      : `  const $input = input;\n  const out = await (async (items) => {\n${indented}\n  })(input.all());\n  return asItems(out);`;
    this.note(node.name, "changed", "Its code runs as n8n's would, with $input, $json and items; check it on a run, as n8n's own helpers aren't all here.");
    return { steps: [this.code(node, codeWith(this.workflow.name, body), this.scope(node, userCode, source))], output: listSource(this.lastName()), ok: true };
  }

  private wait(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const resume = textOf(p.resume) || "timeInterval";
    if (resume === "timeInterval") {
      const unit = ["seconds", "minutes", "hours", "days"].includes(textOf(p.unit)) ? textOf(p.unit) : "hours";
      return { steps: [this.piece(node, "delay", "delayFor", { delayFor: Number(p.amount ?? 1), unit })], output: source, ok: true };
    }
    if (resume === "specificTime") return { steps: [this.piece(node, "delay", "delay_until", { delayUntilTimestamp: this.template(node, p.dateTime, source) })], output: source, ok: true };
    if (resume === "webhook") {
      this.note(node.name, "changed", "It waits for its address to be called, as n8n's did; the address is the run's own.");
      return { steps: [this.piece(node, "webhook", "return_response_and_wait_for_next_webhook", { responseType: "json", fields: { status: 200, body: { waiting: true } } })], output: { list: `${this.lastName()}.output.body`, item: `${this.lastName()}.output.body`, many: false }, ok: true };
    }
    return this.standIn(node, source, "Waiting for a form isn't here yet.");
  }

  private http(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const version = Number(node.typeVersion ?? 1);
    const pairs = (value: unknown, key = "parameters") => Object.fromEntries(listOf(record(value)[key]).map(record).map((each) => [textOf(each.name), this.values(node, each.value, source)]).filter(([name]) => name));
    const method = textOf(version >= 3 ? p.method : p.requestMethod) || "GET";
    let headers: Record<string, unknown> = {};
    let query: Record<string, unknown> = {};
    let bodyType = "none";
    let body: Record<string, unknown> = {};
    if (version >= 3) {
      if (p.sendHeaders) headers = p.specifyHeaders === "json" ? record(this.json(node, p.jsonHeaders, source)) : pairs(p.headerParameters);
      if (p.sendQuery) query = p.specifyQuery === "json" ? record(this.json(node, p.jsonQuery, source)) : pairs(p.queryParameters);
      if (p.sendBody) {
        const type = textOf(p.contentType) || "json";
        if (type === "raw") ((bodyType = "raw"), (body = { data: this.template(node, p.body, source) }));
        else if (type === "binaryData") this.note(node.name, "left out", "It sent a file's bytes; choose what to send here.");
        else {
          bodyType = type === "json" ? "json" : "form_data";
          const data = p.specifyBody === "json" ? this.json(node, p.jsonBody, source) : pairs(p.bodyParameters);
          if (typeof data === "string") ((bodyType = "raw"), (body = { data }));
          else body = { data };
          if (type !== "json") this.note(node.name, "changed", "Its body is sent as form data.");
        }
      }
    } else {
      headers = pairs(p.headerParametersUi, "parameter");
      query = pairs(p.queryParametersUi, "parameter");
      if (method !== "GET") {
        const data = p.jsonParameters ? this.json(node, p.bodyParametersJson, source) : pairs(p.bodyParametersUi, "parameter");
        if (typeof data === "string") ((bodyType = "raw"), (body = { data }));
        else if (Object.keys(record(data)).length) ((bodyType = "json"), (body = { data }));
      }
    }
    if (p.authentication && p.authentication !== "none") this.note(node.name, "left out", "Its sign-in isn't brought over (n8n never exports credentials): set it on the step, with a connection.");
    const step = this.piece(node, "http", "send_request", { method, url: this.template(node, p.url, source), headers, queryParams: query, authType: "NONE", authFields: {}, body_type: bodyType, body, use_proxy: false, proxy_settings: {}, response_is_binary: false, failureMode: "continue_none" });
    if (source.many) this.note(node.name, "changed", "n8n sent a request for each item; here it sends one, with the first. To send one for each, put it in a Loop on items.");
    return { steps: [step], output: { list: `${step.name}.output.body`, item: `${step.name}.output.body`, many: false }, ok: true };
  }

  /** JSON written in a field, with its expressions made into paths: an object, or the text when it isn't JSON. */
  private json(node: N8nNode, value: unknown, source: Source): unknown {
    if (value && typeof value === "object") return this.values(node, value, source);
    const text = this.template(node, textOf(value), source);
    try {
      return JSON.parse(text);
    } catch {
      try {
        // n8n allows an expression unquoted, for a number or a whole object: quoted, the path's value is used as it is.
        return JSON.parse(text.replace(/(?<!")\{\{([^{}]*)\}\}(?!")/g, '"{{$1}}"'));
      } catch {
        return text;
      }
    }
  }

  private respond(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const how = textOf(p.respondWith) || "firstIncomingItem";
    const status = Number(record(p.options).responseCode ?? 200);
    const body = how === "json" ? this.json(node, p.responseBody, source) : how === "text" ? this.template(node, p.responseBody, source) : how === "allIncomingItems" ? `{{${source.list}}}` : how === "noData" ? {} : `{{${source.item}}}`;
    if (how === "redirect") return { steps: [this.piece(node, "webhook", "return_response", { responseType: "redirect", fields: { url: this.template(node, p.redirectURL, source) }, respond: "respond" })], output: source, ok: true };
    this.note(node.name, "changed", "For the caller to get this answer, choose \"when the flow finishes\" in the trigger's settings when you turn the flow on.");
    return { steps: [this.piece(node, "webhook", "return_response", { responseType: how === "text" ? "raw" : "json", fields: { status, body }, respond: "respond" })], output: source, ok: true };
  }

  private classify(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const categories = listOf(record(p.categories).categories).map(record).map((each) => ({ name: textOf(each.category), description: textOf(each.description) }));
    const options = record(p.options);
    const other = options.fallback === "other";
    const step = this.builtin(node, "ai_classify", { text: this.template(node, p.inputText, source), categories: categories.map((each) => (each.description ? `${each.name}: ${each.description}` : each.name)).join("\n"), multiple: Boolean(options.multiClass), fallback: other ? "Other" : "" });
    if (source.many) this.note(node.name, "changed", "n8n sorted each item; here it sorts the first.");
    const outputs = this.outs.get(node.name) ?? [];
    if (!outputs.some((targets) => targets.length)) return { steps: [step], output: objectSource(step.name), ok: true };
    const router: FlowStep = { name: this.stepName(node, "_route"), type: "ROUTER", displayName: `${node.name}: by category`, valid: true, skip: false, settings: { executionType: options.multiClass ? "EXECUTE_ALL_MATCH" : "EXECUTE_FIRST_MATCH", branches: [] }, children: [], nextAction: null };
    const branches: Branch[] = categories.map((each) => ({ branchName: each.name, branchType: "CONDITION", conditions: [[{ operator: "LIST_CONTAINS", firstValue: `{{${step.name}.output.categories}}`, secondValue: each.name, caseSensitive: false }]] }));
    branches.push({ branchName: "Other", branchType: "FALLBACK" });
    router.settings = { ...router.settings, branches };
    return { steps: [step, router], output: source, ok: true, router: { step: router, outputs: [...categories.map((_, index) => index), other ? categories.length : -1] } };
  }

  private sentiment(node: N8nNode, p: Record<string, unknown>, source: Source): Converted {
    const options = record(p.options);
    const categories = (textOf(options.categories) || "Positive, Neutral, Negative").split(",").map((each) => each.trim()).filter(Boolean);
    const step = this.builtin(node, "ai_sentiment", { text: this.template(node, p.inputText, source), categories: categories.join(", "), detailed: Boolean(options.includeDetailedResults) });
    if (source.many) this.note(node.name, "changed", "n8n judged each item; here it judges the first.");
    const outputs = this.outs.get(node.name) ?? [];
    if (!outputs.some((targets) => targets.length)) return { steps: [step], output: objectSource(step.name), ok: true };
    const router: FlowStep = { name: this.stepName(node, "_route"), type: "ROUTER", displayName: `${node.name}: by sentiment`, valid: true, skip: false, settings: { executionType: "EXECUTE_FIRST_MATCH", branches: [] }, children: [], nextAction: null };
    const branches: Branch[] = categories.map((each) => ({ branchName: each, branchType: "CONDITION", conditions: [[{ operator: "TEXT_EXACTLY_MATCHES", firstValue: `{{${step.name}.output.sentiment}}`, secondValue: each, caseSensitive: false }]] }));
    branches.push({ branchName: "Otherwise", branchType: "FALLBACK" });
    router.settings = { ...router.settings, branches };
    return { steps: [step, router], output: source, ok: true, router: { step: router, outputs: [...categories.map((_, index) => index), -1] } };
  }

  // ——— The trigger, settings, notes ———

  private trigger(node: N8nNode | null): { step: FlowStep; output: Source } {
    const webhook = (displayName: string): FlowStep => ({ name: "trigger", type: "PIECE_TRIGGER", displayName, valid: true, settings: { pieceName: `${PIECE}webhook`, pieceVersion: "", triggerName: "catch_webhook", input: { authType: "none", authFields: {} }, propertySettings: {} }, nextAction: null });
    const called = { list: "trigger.output", item: "trigger.output", many: false, webhook: true };
    if (!node) {
      this.notes.push({ node: "", kind: "changed", text: "It had no trigger, so it starts when it's called, or with Run." });
      return { step: webhook("When called"), output: called };
    }
    const p = record(node.parameters);
    const type = shortType(node.type);
    if (type === "webhook") {
      if (p.authentication && p.authentication !== "none") this.note(node.name, "left out", "Its check on callers isn't brought over: set one in the trigger's settings.");
      if (p.responseMode === "lastNode") this.note(node.name, "changed", "It answered when the flow finished: choose that in the trigger's settings when you turn the flow on.");
      this.note(node.name, "changed", `Its address is new: n8n's was /${textOf(p.path)} (${textOf(p.httpMethod) || "GET"}).`);
      return { step: webhook(node.name), output: called };
    }
    if (type === "scheduleTrigger" || type === "cron" || type === "interval") {
      const schedule = this.schedule(node, p);
      if (schedule) return { step: { name: "trigger", type: "PIECE_TRIGGER", displayName: node.name, valid: true, settings: { pieceName: `${PIECE}schedule`, pieceVersion: "", triggerName: schedule.trigger, input: schedule.input, propertySettings: {} }, nextAction: null }, output: { list: "trigger.output", item: "trigger.output", many: false } };
      this.note(node.name, "left out", "Its schedule couldn't be read, so it starts when it's called; set a schedule on the trigger.");
      return { step: webhook(node.name), output: called };
    }
    // Those n8n starts from another workflow are events of the room here: what's sent is the trigger's output itself.
    const event = type === "executeWorkflowTrigger" ? CALLED_FLOW_EVENT : type === "errorTrigger" ? ERROR_FLOW_EVENT : null;
    if (event) {
      this.note(node.name, "changed", event === CALLED_FLOW_EVENT ? "Another flow's Call a flow step or AI agent can start it, with what it sends." : "Choose it as another flow's error flow, in that flow's settings. What it's told has other names here than in n8n.");
      const step = webhook(node.name);
      step.settings = { ...step.settings, room: { event } };
      return { step, output: { list: "trigger.output", item: "trigger.output", many: false } };
    }
    const instead: Record<string, string> = {
      manualTrigger: "Started by hand in n8n: here, use Run, or call its address.",
      start: "Started by hand in n8n: here, use Run, or call its address.",
      formTrigger: "Forms aren't here yet: it starts when it's called.",
      "lc.chatTrigger": "A chat trigger isn't here yet: it starts when it's called.",
    };
    const text = instead[type] ?? `n8n's ${node.type} isn't here: it starts when it's called. Point the service's webhook at its address, or choose the service's own trigger.`;
    this.note(node.name, instead[type] ? "changed" : "left out", text);
    return { step: webhook(node.name), output: called };
  }

  private schedule(node: N8nNode, p: Record<string, unknown>): { trigger: string; input: Record<string, unknown> } | null {
    const timezone = textOf(this.workflow.settings?.timezone);
    const zone = { timezone: timezone && timezone !== "DEFAULT" ? timezone : "UTC" };
    const cron = (cronExpression: string) => ({ trigger: "cron_expression", input: { cronExpression, ...zone } });
    if (shortType(node.type) === "cron") {
      const [time] = listOf(record(p.triggerTimes).item).map(record);
      if (!time) return null;
      const hour = Number(time.hour ?? 0), minute = Number(time.minute ?? 0);
      if (time.mode === "everyMinute") return { trigger: "every_x_minutes", input: { minutes: 1 } };
      if (time.mode === "everyHour") return cron(`${minute} * * * *`);
      if (time.mode === "everyDay") return cron(`${minute} ${hour} * * *`);
      if (time.mode === "everyWeek") return cron(`${minute} ${hour} * * ${Number(time.weekday ?? 1)}`);
      if (time.mode === "custom") return cron(textOf(time.cronExpression).split(/\s+/).slice(-5).join(" "));
      return null;
    }
    const [rule] = listOf(record(p.rule).interval).map(record);
    const field = textOf(rule?.field) || "days";
    const hour = Number(rule?.triggerAtHour ?? 0), minute = Number(rule?.triggerAtMinute ?? 0);
    if (field === "seconds") {
      this.note(node.name, "changed", "n8n ran it every few seconds; the shortest here is a minute.");
      return { trigger: "every_x_minutes", input: { minutes: 1 } };
    }
    if (field === "minutes") {
      const every = Math.max(1, Math.min(59, Number(rule?.minutesInterval ?? 5)));
      return { trigger: "every_x_minutes", input: { minutes: every } };
    }
    if (field === "hours") {
      const every = Number(rule?.hoursInterval ?? 1);
      return every === 1 && minute === 0 ? { trigger: "every_hour", input: { run_on_weekends: true } } : cron(`${minute} ${every === 1 ? "*" : `*/${every}`} * * *`);
    }
    if (field === "days") {
      const every = Number(rule?.daysInterval ?? 1);
      return every === 1 && minute === 0 ? { trigger: "every_day", input: { hour_of_the_day: hour, run_on_weekends: true, ...zone } } : cron(`${minute} ${hour} ${every === 1 ? "*" : `*/${every}`} * *`);
    }
    if (field === "weeks") {
      const days = listOf(rule?.triggerAtDay).map(Number);
      if (Number(rule?.weeksInterval ?? 1) > 1) this.note(node.name, "changed", "n8n ran it every few weeks; here it's every week.");
      return days.length <= 1 && minute === 0 ? { trigger: "every_week", input: { day_of_the_week: days[0] ?? 0, hour_of_the_day: hour, ...zone } } : cron(`${minute} ${hour} * * ${days.length ? days.join(",") : "0"}`);
    }
    if (field === "months") {
      const day = Number(rule?.triggerAtDayOfMonth ?? 1);
      const every = Number(rule?.monthsInterval ?? 1);
      return every === 1 && minute === 0 ? { trigger: "every_month", input: { day_of_the_month: day, hour_of_the_day: hour, ...zone } } : cron(`${minute} ${hour} ${day} ${every === 1 ? "*" : `*/${every}`} *`);
    }
    if (field === "cronExpression") {
      const parts = textOf(rule?.expression).trim().split(/\s+/);
      if (parts.length === 6) this.note(node.name, "changed", "Its schedule had seconds, which are left out.");
      return parts.length >= 5 ? cron(parts.slice(-5).join(" ")) : null;
    }
    return null;
  }

  private settings(): FlowSettingValues {
    const s = record(this.workflow.settings);
    const settings: FlowSettingValues = {};
    if (typeof s.timezone === "string" && s.timezone && s.timezone !== "DEFAULT") settings.timezone = s.timezone;
    if (Number(s.executionTimeout) > 0) settings.timeoutSeconds = Number(s.executionTimeout);
    if (s.saveDataSuccessExecution === "none") settings.saveSucceeded = false;
    if (s.saveDataErrorExecution === "none") settings.saveFailed = false;
    if (s.errorWorkflow) this.notes.push({ node: "", kind: "left out", text: "Its error workflow isn't brought over: choose an error flow in its settings." });
    return settings;
  }

  /** n8n's sticky notes, kept where they were relative to the rest. */
  private stickies(): FlowSticky[] {
    const all = this.workflow.nodes.filter((node) => shortType(node.type) === "stickyNote");
    if (!all.length) return [];
    const at = this.workflow.nodes.map((node): [number, number] => node.position ?? [0, 0]);
    const left = Math.min(...at.map(([x]) => x)), top = Math.min(...at.map(([, y]) => y));
    return all.slice(0, 50).map((node, index) => {
      const p = record(node.parameters);
      const [x, y] = node.position ?? [0, 0];
      return { id: `note_n8n${index + 1}`, text: textOf(p.content).slice(0, 4000), x: Math.round(x - left), y: Math.round(y - top), width: Math.max(120, Number(p.width ?? 240)), height: Math.max(60, Number(p.height ?? 160)) };
    });
  }

  /** n8n's pinned data, for the steps where it means the same: by hand only, as there. */
  private pin(node: N8nNode, result: Converted) {
    const items = listOf(this.workflow.pinData?.[node.name]).map((each) => record(each).json);
    const [step] = result.steps;
    if (!items.length || !step || (step.type !== "CODE" && step.type !== "PIECE")) return;
    this.pinned[step.name] = step.type === "CODE" ? items : items[0];
  }

  private note(node: string, kind: ImportNote["kind"], text: string) {
    this.notes.push({ node, kind, text });
  }

  private addNote(step: string, text: string) {
    this.stepNotes[step] = this.stepNotes[step] ? `${this.stepNotes[step]}\n${text}` : text;
  }
}

function append(a: Built, b: Built): Built {
  const arrived = new Map(a.arrived);
  for (const [join, count] of b.arrived) arrived.set(join, (arrived.get(join) ?? 0) + count);
  if (!a.first) return { first: b.first, last: b.last, arrived };
  if (!b.first) return { first: a.first, last: a.last, arrived };
  a.last!.nextAction = b.first;
  return { first: a.first, last: b.last, arrived };
}

const listSource = (step: string): Source => ({ list: `${step}.output`, item: `${step}.output[0]`, many: true });
const objectSource = (step: string): Source => ({ list: `${step}.output`, item: `${step}.output`, many: false });
const TAIL = /^(?:\.[A-Za-z_$][\w$]*|\[(?:\d+|"[^"]*"|'[^']*')\])*$/;

function isTrigger(type: string): boolean {
  const short = shortType(type);
  return /Trigger$/.test(short) || ["webhook", "cron", "interval", "start"].includes(short);
}

function typed(value: unknown, type: string): unknown {
  if (typeof value !== "string") return value;
  if (type === "number") return Number(value);
  if (type === "boolean") return value === "true";
  if (type === "array" || type === "object" || type === "json") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

// ——— n8n's conditions ———

type Rule = { conditions: Array<{ type: string; op: string; left: unknown; right: unknown }>; and: boolean; exact: boolean };

/** Conditions as n8n 1.0's filter writes them, or its older IF's lists by type. */
function conditionsOf(value: unknown, combine?: unknown): Rule {
  const c = record(value);
  if (Array.isArray(c.conditions)) {
    return {
      conditions: c.conditions.map(record).map((each) => ({ type: textOf(record(each.operator).type) || "string", op: textOf(record(each.operator).operation) || "equals", left: each.leftValue, right: each.rightValue })),
      and: c.combinator !== "or",
      exact: record(c.options).caseSensitive !== false,
    };
  }
  const conditions: Rule["conditions"] = [];
  for (const [type, list] of Object.entries(c)) for (const each of listOf(list).map(record)) conditions.push({ type: type === "dateTime" ? "dateTime" : type, op: OLD_OPERATIONS[textOf(each.operation)] ?? (textOf(each.operation) || "equals"), left: each.value1, right: each.value2 });
  return { conditions, and: combine !== "any", exact: true };
}

/** The older IF's and Switch's operation names, as 1.0's. */
const OLD_OPERATIONS: Record<string, string> = { equal: "equals", notEqual: "notEquals", smaller: "lt", smallerEqual: "lte", larger: "gt", largerEqual: "gte", isEmpty: "empty", isNotEmpty: "notEmpty", notContains: "notContains", contains: "contains", startsWith: "startsWith", endsWith: "endsWith", regex: "regex", notRegex: "notRegex", after: "after", before: "before" };

const ROUTER_OPERATORS: Record<string, string> = {
  "string:equals": "TEXT_EXACTLY_MATCHES",
  "string:notEquals": "TEXT_DOES_NOT_EXACTLY_MATCH",
  "string:contains": "TEXT_CONTAINS",
  "string:notContains": "TEXT_DOES_NOT_CONTAIN",
  "string:startsWith": "TEXT_START_WITH",
  "string:notStartsWith": "TEXT_DOES_NOT_START_WITH",
  "string:endsWith": "TEXT_ENDS_WITH",
  "string:notEndsWith": "TEXT_DOES_NOT_END_WITH",
  "number:equals": "NUMBER_IS_EQUAL_TO",
  "number:gt": "NUMBER_IS_GREATER_THAN",
  "number:lt": "NUMBER_IS_LESS_THAN",
  "boolean:true": "BOOLEAN_IS_TRUE",
  "boolean:false": "BOOLEAN_IS_FALSE",
  "dateTime:after": "DATE_IS_AFTER",
  "dateTime:before": "DATE_IS_BEFORE",
  "dateTime:equals": "DATE_IS_EQUAL",
  "array:contains": "LIST_CONTAINS",
  "array:notContains": "LIST_DOES_NOT_CONTAIN",
  "array:empty": "LIST_IS_EMPTY",
  "array:notEmpty": "LIST_IS_NOT_EMPTY",
  "any:exists": "EXISTS",
  "any:notExists": "DOES_NOT_EXIST",
};

const FILTER_TESTS: Record<string, string> = {
  "string:equals": "equals",
  "string:notEquals": "not_equals",
  "string:contains": "contains",
  "string:notContains": "not_contains",
  "string:startsWith": "starts_with",
  "string:endsWith": "ends_with",
  "string:regex": "matches",
  "number:equals": "equals",
  "number:gt": "greater",
  "number:lt": "less",
  "number:gte": "at_least",
  "number:lte": "at_most",
  "dateTime:after": "after",
  "dateTime:before": "before",
  "boolean:true": "is_true",
  "boolean:false": "is_false",
  "any:exists": "exists",
  "any:notExists": "not_exists",
  "any:empty": "empty",
  "any:notEmpty": "not_empty",
};

/** A rule as JavaScript, for a code step: test() is in the code's helpers. */
function ruleJs(rule: Rule): string {
  if (!rule.conditions.length) return "true";
  return rule.conditions.map((each) => `test(${JSON.stringify(each.type)}, ${JSON.stringify(each.op)}, ${jsOf(each.left)}, ${jsOf(each.right)}, ${rule.exact})`).join(rule.and ? " && " : " || ");
}

/** An n8n value as JavaScript: its expressions as they are (they're JavaScript), the rest as text. `whole` keeps a lone expression's type. */
function jsOf(value: unknown, whole = true): string {
  if (typeof value !== "string") return JSON.stringify(value ?? null);
  if (!value.startsWith("=")) return JSON.stringify(value);
  const text = value.slice(1);
  const lone = /^\s*\{\{([\s\S]*?)\}\}\s*$/.exec(text);
  if (whole && lone && !lone[1]!.includes("}}")) return `(${lone[1]!.trim()})`;
  const parts: string[] = [];
  let at = 0;
  for (const match of text.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    const index = match.index ?? 0;
    parts.push(text.slice(at, index).replace(/[\\`]/g, (c) => `\\${c}`).replace(/\$\{/g, "\\${"));
    parts.push(`\${str(${match[1]!.trim()})}`);
    at = index + match[0].length;
  }
  parts.push(text.slice(at).replace(/[\\`]/g, (c) => `\\${c}`).replace(/\$\{/g, "\\${"));
  return `\`${parts.join("")}\``;
}

/** The helpers a code step from n8n has: n8n's $ names, and test() for conditions. */
function helpers(workflowName: string | undefined): string {
  return `  // Converted from n8n: these stand in for what n8n's expressions and Code node have.
  const list = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
  const str = (value) => (value !== null && typeof value === "object" ? JSON.stringify(value) : String(value ?? ""));
  const blank = (value) => value === undefined || value === null || value === "" || (typeof value === "object" && Object.keys(value).length === 0);
  const asItems = (value) => list(value).map((each) => (each && typeof each === "object" && "json" in each ? each.json : each));
  const put = (target, path, value) => {
    const keys = String(path).split(".");
    let at = target;
    for (const key of keys.slice(0, -1)) at = at[key] = at[key] && typeof at[key] === "object" ? at[key] : {};
    at[keys[keys.length - 1]] = value;
  };
  const nodes = inputs.nodes ?? {};
  const $ = (name) => {
    const all = list(nodes[name]).map((json) => ({ json }));
    return { all: () => all, first: () => all[0], last: () => all[all.length - 1], item: all[0], isExecuted: all.length > 0 };
  };
  const $node = new Proxy({}, { get: (_, name) => ({ json: list(nodes[name])[0] }) });
  const $items = (name) => $(name).all();
  const $vars = inputs.vars ?? {};
  const $now = new Date();
  const $today = new Date(new Date().toDateString());
  const $if = (when, yes, no) => (when ? yes : no);
  const $ifEmpty = (value, other) => (blank(value) ? other : value);
  const $min = Math.min;
  const $max = Math.max;
  const $workflow = { id: "", name: ${JSON.stringify(workflowName ?? "")}, active: true };
  const $execution = { id: "", mode: "production", resumeUrl: "" };
  const $runIndex = 0;
  const input = (() => {
    const all = list(inputs.items).map((json) => ({ json }));
    return { all: () => all, first: () => all[0], last: () => all[all.length - 1], item: all[0] };
  })();
  const test = (type, op, left, right, exact) => {
    if (op === "exists") return left !== undefined && left !== null;
    if (op === "notExists") return left === undefined || left === null;
    if (op === "empty") return blank(left);
    if (op === "notEmpty") return !blank(left);
    if (op === "true") return left === true || left === "true";
    if (op === "false") return left === false || left === "false";
    if (type === "number" || type === "dateTime") {
      const a = type === "number" ? Number(left) : new Date(left).getTime();
      const b = type === "number" ? Number(right) : new Date(right).getTime();
      switch (op) {
        case "equals": return a === b;
        case "notEquals": return a !== b;
        case "gt": case "after": return a > b;
        case "lt": case "before": return a < b;
        case "gte": case "afterOrEquals": return a >= b;
        case "lte": case "beforeOrEquals": return a <= b;
        default: return false;
      }
    }
    if (type === "array") {
      const all = list(left);
      const n = Number(right);
      switch (op) {
        case "contains": return all.some((each) => str(each) === str(right));
        case "notContains": return !all.some((each) => str(each) === str(right));
        case "lengthEquals": return all.length === n;
        case "lengthNotEquals": return all.length !== n;
        case "lengthGt": return all.length > n;
        case "lengthLt": return all.length < n;
        case "lengthGte": return all.length >= n;
        case "lengthLte": return all.length <= n;
        default: return false;
      }
    }
    if (type === "boolean") {
      const truth = (value) => value === true || value === "true";
      return op === "equals" ? truth(left) === truth(right) : op === "notEquals" ? truth(left) !== truth(right) : false;
    }
    const a = exact ? str(left) : str(left).toLowerCase();
    const b = exact ? str(right) : str(right).toLowerCase();
    switch (op) {
      case "equals": return a === b;
      case "notEquals": return a !== b;
      case "contains": return a.includes(b);
      case "notContains": return !a.includes(b);
      case "startsWith": return a.startsWith(b);
      case "notStartsWith": return !a.startsWith(b);
      case "endsWith": return a.endsWith(b);
      case "notEndsWith": return !a.endsWith(b);
      case "regex": return new RegExp(str(right), exact ? "" : "i").test(str(left));
      case "notRegex": return !new RegExp(str(right), exact ? "" : "i").test(str(left));
      default: return false;
    }
  };`;
}

/** A code step's whole source, with the helpers before its own lines. */
function codeWith(workflowName: string | undefined, body: string): string {
  return `export const code = async (inputs) => {\n${helpers(workflowName)}\n${body}\n};\n`;
}

/** A code step working out something for each item, n8n's way: $json is the item. */
function perItem(workflowName: string | undefined, body: string): string {
  return codeWith(workflowName, `  return list(inputs.items).map(($json, $itemIndex) => {\n    const $input = { ...input, item: { json: $json } };\n${body}\n  });`);
}
