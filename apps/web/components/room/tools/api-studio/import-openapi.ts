/** Parse bounded, untrusted OpenAPI JSON/YAML into plain import data without fetching or touching the shared document. */
import { baseName, emptyAuth, type FormField, type HttpMethod, type KeyValue, type OAuthGrant, type RequestAuth, type RequestBody } from "@codechatter/contracts";
import { parseDocument } from "yaml";

import { STATUS_NAMES } from "./example";

export type ImportFolder = { id: string; name: string; parentId: string | null };
export type ImportVariable = { key: string; value: string; secret: boolean; enabled: boolean };
/** What a request answers, for the mock server. */
export type ImportExample = { name?: string; status: number; statusText: string; headers: Array<[string, string]>; body: string; bodyEncoding: "text" };
export type ImportRequest = {
  example?: ImportExample;
  /** What else it answers, such as its errors. */
  others?: ImportExample[];
  folderId: string | null;
  name: string;
  method: HttpMethod;
  url: string;
  headers: KeyValue[];
  params: KeyValue[];
  body: RequestBody;
  auth: RequestAuth;
  /** A Postman collection's scripts, only when asked for (parsePostman's `scripts`). */
  preScript?: string;
  testScript?: string;
};
export type ImportCounts = { remoteRefs: number; files: number; scripts: number; unsupported: number; secretValues: number; truncated: number; cycles: number };
export type ImportPlan = { name: string; format: "openapi" | "swagger" | "postman"; folders: ImportFolder[]; requests: ImportRequest[]; variables: ImportVariable[]; warnings: string[]; counts: ImportCounts };
type Obj = Record<string, unknown>;
const BAD = new Set(["__proto__", "constructor", "prototype"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
export const IMPORT_TEXT_LIMIT = 5 * 1024 * 1024;
const MAX_DEPTH = 200;
// By whole words, so apiKey, api_key and X-Auth-Token count, and keyword, monkey and tokenize don't: their values are often what a request is for.
const SECRET_WORD = /^(?:[a-z]*(?:token|secret|password|passwd|credential)s?|(?:api|access|auth|private|secret|client|session|signing|encryption)key|key|pwd|authorization|cookie)$/;
const has = (value: Obj, key: string) => Object.hasOwn(value, key);
export const record = (value: unknown): Obj | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Obj : undefined;
export const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const string = (value: unknown): string => typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "";
export const emptyImportBody = (): RequestBody => ({ mode: "none", text: "", form: [], query: "", variables: "" });
export const emptyImportAuth = (): RequestAuth => emptyAuth();
export const secretName = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => SECRET_WORD.test(word));
const decodedQueryKey = (key: string): string => { try { return decodeURIComponent(key.replace(/\+/g, " ")); } catch { return key; } };

/** Structured query fields are literals; the collection's row model stores raw URI spans. */
export function encodeStructuredQuery(row: KeyValue): KeyValue {
  const encode = (value: string): string => {
    const literal = (part: string): string => {
      try { return encodeURIComponent(part); }
      catch { return encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(part))); }
    };
    let text = "", previous = 0;
    for (const match of value.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) {
      text += literal(value.slice(previous, match.index)) + match[0];
      previous = match.index + match[0].length;
    }
    return text + literal(value.slice(previous));
  };
  return { key: encode(row.key), value: encode(row.value), enabled: row.enabled };
}

/** Limit text before parsing; JSON/YAML exception messages never reveal input excerpts. */
export function parseImportInput(text: string, yaml = false): unknown {
  if (text.length > IMPORT_TEXT_LIMIT || new TextEncoder().encode(text).length > IMPORT_TEXT_LIMIT) throw new Error("That file is over 5 MB. Split it into smaller files.");
  text = text.replace(/^\uFEFF/, "");
  let value: unknown;
  if (!text.trim()) throw new Error("Paste a document or choose a file first.");
  try { value = JSON.parse(text); }
  catch {
    if (!yaml) throw new Error("That is not valid JSON. Choose a Postman collection JSON file.");
    try {
      const doc = parseDocument(text, { schema: "core", version: "1.2", strict: true, uniqueKeys: true, prettyErrors: false });
      if (doc.errors.length || doc.warnings.length) throw new Error("InvalidYaml");
      value = doc.toJS({ maxAliasCount: 0 });
    } catch { throw new Error("That is not valid JSON or YAML. YAML aliases, custom tags and multiple documents are not supported."); }
  }
  // Iterate instead of recursing so deeply nested JSON cannot overflow our stack.
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  const visited = new WeakSet<object>();
  let nodes = 0;
  while (stack.length) {
    const item = stack.pop()!;
    if (item.depth > MAX_DEPTH) throw new Error("That document is nested more than 200 levels. Split or simplify it.");
    if (++nodes > 150_000) throw new Error("That document has too many fields. Split it into smaller files.");
    if (!item.value || typeof item.value !== "object") continue;
    if (visited.has(item.value)) throw new Error("That document contains a cycle or repeated YAML alias. Remove its aliases.");
    visited.add(item.value);
    if (!Array.isArray(item.value) && Object.getPrototypeOf(item.value) !== Object.prototype && Object.getPrototypeOf(item.value) !== null) throw new Error("Use only plain document data.");
    for (const child of Object.values(item.value)) stack.push({ value: child, depth: item.depth + 1 });
  }
  return value;
}

/** Shared safety and description builder; it holds no browser, React or Yjs state. */
export class ImportBuilder {
  readonly plan: ImportPlan;
  private readonly variables = new Map<string, ImportVariable>();
  private readonly warned = new Set<string>();
  /** The credentials taken out, by variable. Only a person's own cURL command keeps them, on their device: a plan never carries them. */
  readonly taken = new Map<string, string>();
  /** While an example response is made: it's data to look at, so it adds no variables, and nothing about it is counted or said. */
  answering = false;
  private readonly answers = { expanded: 0, steps: 0, output: 0, full: false };
  private readonly later: Array<() => void> = [];
  private output = 0;
  private expanded = 0;
  private requestsSeen = 0;
  steps = 0;
  constructor(name: unknown, format: ImportPlan["format"]) {
    this.plan = { name: this.clip(name, 120) || "Imported API", format, folders: [], requests: [], variables: [], warnings: [], counts: { remoteRefs: 0, files: 0, scripts: 0, unsupported: 0, secretValues: 0, truncated: 0, cycles: 0 } };
  }
  private charge(size: number) {
    this.expanded += size;
    if (this.expanded > 24 * 1024 * 1024) throw new Error("That import needs too much expansion. Split or simplify it.");
  }
  tick() { this.charge(16); if (++this.steps > 200_000) throw new Error("That import needs too much expansion. Split or simplify it."); }
  clip(value: unknown, limit = 8192): string {
    const raw = string(value).replace(/\0/g, "");
    const clipped = raw.slice(0, limit);
    // A JSON code unit can occupy six escaped characters. Charge before the
    // example is assembled/stringified so a small reference DAG stays bounded.
    this.charge(clipped.length * 6);
    if (raw.length > limit && this.plan) this.plan.counts.truncated++;
    return clipped;
  }
  warn(message: string) { if (!this.answering) this.warned.add(message); }
  unsupported(message = "Unsupported fields or request methods were skipped.") { this.plan.counts.unsupported++; this.warn(message); }
  publicText(value: unknown, limit = 8192): string {
    let raw = this.clip(value, limit);
    if (!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(raw)) return raw;
    raw = raw.replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*)@/i, (_all, prefix: string) => { this.plan.counts.secretValues++; this.warn("Credentials embedded in URLs were discarded."); return prefix; });
    const at = raw.indexOf("?");
    if (at < 0) return raw;
    const params: string[] = [];
    // A URL stored inside a variable cannot depend on recursively resolved
    // secret placeholders. Remove its credential query rows altogether.
    for (const part of raw.slice(at + 1).split("&")) {
      if (secretName(decodedQueryKey(part.split("=", 1)[0]!))) { this.plan.counts.secretValues++; this.warn("Credential query fields in URL values were removed. Configure them on the request before sending."); }
      else params.push(part);
    }
    return raw.slice(0, at) + (params.length ? `?${params.join("&")}` : "");
  }
  folder(name: unknown, parentId: string | null): string {
    if (this.plan.folders.length >= 2000) throw new Error("That file has more than 2,000 folders. Split it into smaller files.");
    const id = `folder-${this.plan.folders.length + 1}`;
    this.plan.folders.push({ id, name: this.clip(name, 120) || "Folder", parentId });
    return id;
  }
  variable(key: unknown, value: unknown = "", secret = false): string {
    const name = this.clip(key, 128).replace(/\s/g, "_");
    if (!name || BAD.has(name) || /[{}]/.test(name)) { this.unsupported("Unsafe or unsupported variable names were skipped."); return ""; }
    if (this.answering) return "example";
    const sensitive = secret || secretName(name);
    const raw = sensitive ? this.clip(value) : this.publicText(value);
    if (sensitive && raw) {
      this.plan.counts.secretValues++;
      this.taken.set(name, raw);
    }
    const previous = this.variables.get(name);
    if (previous) {
      if (sensitive) { previous.secret = true; previous.value = ""; }
      else if (!previous.secret && !previous.value) previous.value = raw;
    } else this.variables.set(name, { key: name, value: sensitive ? "" : raw, secret: sensitive, enabled: true });
    return `{{${name}}}`;
  }
  credential(value: unknown, fallback: string): string {
    const raw = this.clip(value);
    const placeholder = /^\{\{\s*([^{}\s]+)\s*\}\}$/.exec(raw);
    return this.variable(placeholder?.[1] ?? fallback, placeholder ? "" : raw, true);
  }
  value(key: string, value: unknown): string {
    return secretName(key) ? this.credential(value, key) : this.publicText(value);
  }
  row(key: unknown, value: unknown, enabled = true): KeyValue | undefined {
    const name = this.clip(key, 256).replace(/[\r\n]/g, "");
    if (!name || BAD.has(name)) { this.unsupported(); return undefined; }
    return { key: name, value: this.value(name, value), enabled };
  }
  /** A form's file field: its name and type come along, never where it was on somebody's machine. */
  fileRow(key: unknown, path: unknown, enabled = true, contentType?: unknown): FormField | undefined {
    const row = this.row(key, "", enabled);
    if (!row) return undefined;
    this.plan.counts.files++;
    const fileName = baseName(this.clip(path, 1024)).slice(0, 255);
    const type = this.clip(contentType, 256);
    return { ...row, value: "", kind: "file", ...(fileName && { fileName }), ...(type && { contentType: type }) };
  }
  method(value: unknown): HttpMethod | undefined {
    if (++this.requestsSeen > 2000) throw new Error("That file has more than 2,000 requests. Split it into smaller files.");
    const name = string(value).toUpperCase();
    if (!METHODS.has(name)) { this.unsupported(); return undefined; }
    return name as HttpMethod;
  }
  /** Examples come along as far as there's room, with a budget of their own: a large document is still imported without them. */
  example(make: () => Omit<ImportExample, "bodyEncoding" | "statusText"> | undefined): Pick<ImportRequest, "example"> {
    if (this.answers.full) return {};
    const { expanded, steps } = this;
    const counts = { ...this.plan.counts };
    this.expanded = this.answers.expanded;
    this.steps = this.answers.steps;
    this.answering = true;
    try {
      const made = make();
      this.answers.output += made?.body.length ?? 0;
      if (!made || made.body.length > 256 * 1024 || this.answers.output > 4 * 1024 * 1024) return {};
      return { example: { ...made, statusText: STATUS_NAMES[made.status] ?? "", bodyEncoding: "text" } };
    } catch {
      this.answers.full = true;
      return {};
    } finally {
      this.answers.expanded = this.expanded;
      this.answers.steps = this.steps;
      this.expanded = expanded;
      this.steps = steps;
      this.answering = false;
      Object.assign(this.plan.counts, counts);
      if (this.answers.full) this.warn("Some example responses were left out: there are too many to bring along.");
    }
  }
  /** A request's other answers. They're made when every request has its good one, so that there's room for those first. */
  others(request: ImportRequest, makes: Array<Parameters<ImportBuilder["example"]>[0]>) {
    if (makes.length === 0) return;
    this.later.push(() => {
      const others = makes.flatMap((make) => this.example(make).example ?? []);
      if (others.length) request.others = others;
    });
  }
  add(request: ImportRequest): ImportRequest {
    // An example has its own limit.
    this.output += JSON.stringify({ ...request, example: undefined }).length;
    if (this.output > 12 * 1024 * 1024) throw new Error("The expanded import is too large. Split it into smaller collections.");
    this.plan.requests.push(request);
    return request;
  }
  finish(): ImportPlan {
    for (const make of this.later) make();
    this.plan.variables = [...this.variables.values()];
    // Every unresolved placeholder gets a visible row in the new environment.
    for (const request of this.plan.requests) {
      for (const match of JSON.stringify({ ...request, example: undefined, others: undefined }).matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) {
        const name = match[1]!;
        if (["$timestamp", "$isoTimestamp", "$randomUUID", "$guid", "$randomInt"].includes(name)) {
          this.warn("Supported dynamic variables get fresh values when you send a request.");
          continue;
        }
        const existing = this.variables.has(name);
        this.variable(name);
        if (name.startsWith("$") && !existing) {
          const variable = this.variables.get(name);
          if (variable) variable.enabled = false;
          this.warn("Unsupported dynamic variables need manual values. Configure and enable their environment rows before sending.");
        }
      }
    }
    this.plan.variables = [...this.variables.values()];
    if (this.plan.counts.remoteRefs) this.warn("Remote references were skipped. Import never fetches them.");
    if (this.plan.counts.cycles) this.warn("Cyclic or very deep references were stopped.");
    if (this.plan.counts.files) this.warn("Files don't come with an import, only their names. Choose them in the Body tab before sending.");
    if (this.plan.counts.scripts) this.warn("Scripts were not imported.");
    if (this.plan.counts.secretValues) this.warn("Imported credential values were discarded. Add secret values on your own device.");
    if (this.plan.counts.truncated) this.warn("Long names or values were shortened. Review the imported requests.");
    this.plan.warnings = [...this.warned];
    return this.plan;
  }
}

/** Remove URL user-info and separate raw query rows without making a network request. */
export function importUrl(builder: ImportBuilder, input: unknown): { url: string; params: KeyValue[]; credentials: boolean } {
  let url = builder.clip(input, 8192);
  let credentials = false;
  url = url.replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*)@/i, (_all, protocol: string) => { credentials = true; builder.plan.counts.secretValues++; return protocol; });
  if (credentials) builder.warn("Credentials embedded in URLs were discarded.");
  const hashAt = url.indexOf("#");
  if (hashAt !== -1) { url = url.slice(0, hashAt); builder.unsupported("URL fragments were removed."); }
  const queryAt = url.indexOf("?");
  if (queryAt === -1) return { url, params: [], credentials };
  const params: KeyValue[] = [];
  for (const entry of url.slice(queryAt + 1).split("&").slice(0, 256)) {
    if (!entry) continue;
    const eq = entry.indexOf("=");
    const key = eq === -1 ? entry : entry.slice(0, eq);
    const row = builder.row(key, eq === -1 ? "" : entry.slice(eq + 1));
    const decodedKey = decodedQueryKey(key);
    if (row && secretName(decodedKey) && !secretName(key)) row.value = builder.credential(eq === -1 ? "" : entry.slice(eq + 1), decodedKey);
    if (row) params.push(row);
  }
  return { url: url.slice(0, queryAt), params, credentials };
}

/** How a described API gives its tokens: the way made for programs first, as it needs nobody to sign in. The implicit flow has no token address, and nobody should use it. */
const OAUTH_FLOWS = [["clientCredentials", ["clientCredentials", "application"]], ["authorizationCode", ["authorizationCode", "accessCode"]], ["password", ["password"]]] as const;
function oauthFlow(scheme: Obj): { grant: OAuthGrant; flow: Obj } | null {
  const flows = record(scheme.flows);
  for (const [grant, names] of OAUTH_FLOWS) for (const name of names) {
    // Swagger 2 has one, written on the scheme itself.
    const flow = flows ? record(flows[name]) : scheme.flow === name ? scheme : undefined;
    if (string(flow?.tokenUrl)) return { grant, flow: flow! };
  }
  return null;
}

/** Whether a field of a multipart schema is a file, as OpenAPI 3.0 and 3.1 say it. */
const isFileSchema = (schema: Obj | undefined): boolean => schema?.format === "binary" || schema?.format === "base64" || (typeof schema?.contentMediaType === "string" && schema.type !== "object" && !/json|^text\//.test(schema.contentMediaType));

/** Text of the kind a response would have, for a schema with no example. */
const SAMPLES: Readonly<Record<string, string>> = { "date-time": "2026-01-31T09:30:00Z", date: "2026-01-31", time: "09:30:00Z", email: "name@example.com", uuid: "3f2b8c1e-5d4a-4b6f-9c7e-1a2b3c4d5e6f", uri: "https://example.com", url: "https://example.com", hostname: "example.com", ipv4: "192.0.2.1" };
const sampleText = (format: unknown): string => (typeof format === "string" && Object.hasOwn(SAMPLES, format) ? SAMPLES[format]! : "text");

/** JSON examples remain data; credential-shaped fields become empty secret-variable references. */
export function safeExample(builder: ImportBuilder, value: unknown, depth = 0, seen = new Set<unknown>()): unknown {
  builder.tick();
  if (depth > 64 || seen.has(value)) { builder.plan.counts.cycles++; return null; }
  if (typeof value === "string") return builder.publicText(value, 65_536);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (!value || typeof value !== "object") return null;
  const next = new Set(seen).add(value);
  if (Array.isArray(value)) { if (value.length > 256) builder.plan.counts.truncated++; return value.slice(0, 256).map((item) => safeExample(builder, item, depth + 1, next)); }
  const out: Obj = Object.create(null) as Obj;
  for (const [key, item] of Object.entries(value)) {
    if (BAD.has(key)) { builder.unsupported("Prototype-shaped fields were skipped."); continue; }
    const name = builder.clip(key, 256);
    out[name] = secretName(name) ? builder.credential(item, name) : safeExample(builder, item, depth + 1, next);
  }
  return out;
}

/** OpenAPI3.0/3.1 and Swagger2.0 import with local-only, cycle-bounded reference resolution. */
export function parseOpenApi(text: string): ImportPlan {
  const document = record(parseImportInput(text, true));
  if (!document) throw new Error("Choose an OpenAPI or Swagger document object.");
  const swagger = document.swagger === "2.0";
  if (!swagger && !/^3\.(?:0|1)(?:\.|$)/.test(string(document.openapi))) throw new Error("Use OpenAPI 3.0 or 3.1, or Swagger 2.0.");
  const builder = new ImportBuilder(record(document.info)?.title, swagger ? "swagger" : "openapi");
  const remoteRefs = new Set<string>();
  const resolve = (input: unknown, depth = 0, refs = new Set<string>()): Obj | undefined => {
    builder.tick();
    const obj = record(input);
    if (!obj) return undefined;
    const ref = obj.$ref;
    if (typeof ref !== "string") return obj;
    if (!ref.startsWith("#/")) {
      if (ref === "#") builder.plan.counts.cycles++;
      else if (!remoteRefs.has(ref)) { remoteRefs.add(ref); builder.plan.counts.remoteRefs++; }
      return undefined;
    }
    if (depth >= 64 || refs.has(ref)) { builder.plan.counts.cycles++; return undefined; }
    let target: unknown = document;
    for (const encoded of ref.slice(2).split("/")) {
      let key: string;
      try { key = decodeURIComponent(encoded).replace(/~1/g, "/").replace(/~0/g, "~"); } catch { builder.unsupported("Invalid local references were skipped."); return undefined; }
      const container = record(target);
      if (!container || BAD.has(key) || !has(container, key)) { builder.unsupported("Missing local references were skipped."); return undefined; }
      target = container[key];
    }
    const result = resolve(target, depth + 1, new Set(refs).add(ref));
    if (!result) return undefined;
    const siblings = Object.entries(obj).filter(([key]) => key !== "$ref" && !BAD.has(key));
    return siblings.length ? Object.assign(Object.create(null), result, Object.fromEntries(siblings)) as Obj : result;
  };
  // Inventory all remote refs, including ones outside the selected first example.
  const inventory: unknown[] = [document];
  while (inventory.length) {
    const item = inventory.pop();
    if (!item || typeof item !== "object") continue;
    const ref = record(item)?.$ref;
    if (typeof ref === "string" && !ref.startsWith("#") && !remoteRefs.has(ref)) { remoteRefs.add(ref); builder.plan.counts.remoteRefs++; }
    for (const child of Object.values(item)) inventory.push(child);
  }
  const example = (raw: unknown, depth = 0, seen = new Set<unknown>()): unknown => {
    builder.tick();
    if (depth >= 64 || seen.has(raw)) { builder.plan.counts.cycles++; return null; }
    const schema = resolve(raw);
    if (!schema) return null;
    if (seen.has(schema)) { builder.plan.counts.cycles++; return null; }
    const next = new Set(seen).add(raw).add(schema);
    if (has(schema, "example")) return safeExample(builder, schema.example);
    if (has(schema, "default")) return safeExample(builder, schema.default);
    if (has(schema, "const")) return safeExample(builder, schema.const);
    if (array(schema.enum).length) return safeExample(builder, array(schema.enum)[0]);
    if (array(schema.examples).length) return safeExample(builder, array(schema.examples)[0]);
    const choice = array(schema.oneOf)[0] ?? array(schema.anyOf)[0];
    if (choice) return example(choice, depth + 1, next);
    if (array(schema.allOf).length) {
      const combined: Obj = Object.create(null) as Obj;
      for (const branch of array(schema.allOf).slice(0, 64)) { const value = record(example(branch, depth + 1, next)); if (value) for (const [key, item] of Object.entries(value)) if (!BAD.has(key)) combined[key] = item; }
      return combined;
    }
    const type = Array.isArray(schema.type) ? schema.type.find((item) => item !== "null") : schema.type;
    if (type === "object" || record(schema.properties)) {
      const value: Obj = Object.create(null) as Obj;
      for (const [key, property] of Object.entries(record(schema.properties) ?? {})) {
        if (BAD.has(key)) { builder.unsupported("Prototype-shaped fields were skipped."); continue; }
        // What only the server sets isn't sent to it, and what's only sent to it doesn't come back.
        if (resolve(property)?.[builder.answering ? "writeOnly" : "readOnly"] === true) continue;
        value[builder.clip(key, 256)] = secretName(key) ? builder.variable(key, "", true) : example(property, depth + 1, next);
      }
      return value;
    }
    if (type === "array") return schema.items ? [example(schema.items, depth + 1, next)] : [];
    if (type === "integer" || type === "number") return builder.answering ? 1 : 0;
    if (type === "boolean") return false;
    if (type === "null") return null;
    return builder.answering ? sampleText(schema.format) : "";
  };
  const explicitExample = (obj: Obj): unknown => {
    if (has(obj, "example")) return safeExample(builder, obj.example);
    for (const value of Object.values(record(obj.examples) ?? {})) {
      const chosen = resolve(value);
      if (chosen && has(chosen, "value")) return safeExample(builder, chosen.value);
      if (chosen?.externalValue) { builder.plan.counts.remoteRefs++; builder.warn("Remote examples were skipped and never fetched."); }
    }
    return example(obj.schema);
  };
  /** The operation's first good response: its own example, or one made from its schema. */
  const goodOf = (responses: Obj) => Object.keys(responses).filter((key) => /^2\d\d$/.test(key)).sort()[0] ?? ["2XX", "default"].find((key) => has(responses, key));
  /** Its other answers' codes: what a frontend has to show when something's wrong, mostly. */
  const othersOf = (responses: Obj) => Object.keys(responses).filter((key) => /^[245]\d\d$/.test(key) && key !== goodOf(responses)).sort().slice(0, 4);
  const answerOf = (responses: Obj, code: string | undefined, named = false) => {
    const response = code ? resolve(responses[code]) : undefined;
    if (!response) return undefined;
    const status = /^\d/.test(code!) && !/X/.test(code!) ? Number(code) : 200;
    const name = named ? { name: builder.clip(response.description, 60).split("\n")[0]!.trim().replace(/\.$/, "") } : {};
    const content = swagger ? (record(response.examples) ?? {}) : (record(response.content) ?? {});
    const type = Object.keys(content).find((key) => /^application\/(?:[\w.-]+\+)?json\b/i.test(key));
    if (type || (swagger && response.schema)) {
      const value = swagger ? (type ? safeExample(builder, content[type]) : example(response.schema)) : explicitExample(resolve(content[type!]) ?? {});
      return { ...name, status, headers: [["Content-Type", type ? builder.clip(type, 128) : "application/json"]] as Array<[string, string]>, body: JSON.stringify(value, null, 2) };
    }
    // Something else, such as a file: nobody can make one up.
    return Object.keys(content).length ? undefined : { ...name, status, headers: [], body: "" };
  };
  let baseUrl = "";
  if (swagger) {
    const host = builder.clip(document.host, 2048);
    const scheme = array(document.schemes).map(string).find((item) => item === "http" || item === "https") ?? "https";
    baseUrl = host ? `${scheme}://${host}${builder.clip(document.basePath, 4096)}` : "";
  } else {
    const server = record(array(document.servers)[0]);
    let missingDefault = false;
    baseUrl = builder.clip(server?.url, 8192).replace(/\{([^{}]+)\}/g, (_whole, key: string) => {
      const value = record(record(server?.variables)?.[key]);
      if (value && has(value, "default")) {
        if (secretName(key)) { builder.credential(value.default, key); missingDefault = true; builder.warn("A server URL template contains a credential; baseUrl needs a value."); return ""; }
        return builder.publicText(value.default);
      }
      missingDefault = true;
      builder.warn("A server URL template has no default; baseUrl needs a value.");
      return "";
    });
    if (missingDefault) baseUrl = "";
  }
  const serverUrl = importUrl(builder, baseUrl);
  if (serverUrl.params.length) builder.unsupported("A server URL query was removed; add it to the request parameters if needed.");
  baseUrl = serverUrl.url.replace(/\/$/, "");
  builder.variable("baseUrl", baseUrl);
  const folders = new Map<string, string>();
  const folder = (name: unknown) => { const label = builder.clip(name, 120) || "Untagged"; let id = folders.get(label); if (!id) { id = builder.folder(label, null); folders.set(label, id); } return id; };
  for (const tag of array(document.tags)) if (record(tag)?.name) folder(record(tag)!.name);
  const securitySchemes = swagger ? record(document.securityDefinitions) ?? {} : record(record(document.components)?.securitySchemes) ?? {};
  // Reserve aliases against every path placeholder before processing operations,
  // including names that appear later in the file.
  const pathNames = new Set<string>(["baseUrl"]);
  for (const path of Object.keys(record(document.paths) ?? {})) {
    for (const match of path.replace(/\0/g, "").slice(0, 7000).matchAll(/\{([^{}]+)\}/g)) pathNames.add(match[1]!.replace(/\0/g, "").slice(0, 128).replace(/\s/g, "_"));
  }
  let baseUrlPathAlias = "pathBaseUrl";
  for (let suffix = 2; pathNames.has(baseUrlPathAlias); suffix++) baseUrlPathAlias = `pathBaseUrl${suffix}`;
  const applySecurity = (requirements: unknown, headers: KeyValue[], params: KeyValue[]): RequestAuth => {
    const auth = emptyImportAuth();
    const alternatives = array(requirements);
    if (!alternatives.length) return auth;
    if (alternatives.length > 1) builder.warn("Only the first security alternative was imported.");
    for (const name of Object.keys(record(alternatives[0]) ?? {})) {
      if (BAD.has(name)) continue;
      const scheme = resolve(securitySchemes[name]);
      if (!scheme) continue;
      if (scheme.type === "http" && string(scheme.scheme).toLowerCase() === "bearer") { auth.type = "bearer"; auth.token = builder.variable("token", "", true); }
      else if (scheme.type === "basic" || (scheme.type === "http" && string(scheme.scheme).toLowerCase() === "basic")) { auth.type = "basic"; auth.username = builder.variable("username", "", true); auth.password = builder.variable("password", "", true); }
      else if (scheme.type === "apiKey" && (scheme.in === "header" || scheme.in === "query")) {
        const row = builder.row(scheme.name, builder.variable(name, "", true));
        if (row) (scheme.in === "header" ? headers : params).push(scheme.in === "query" ? encodeStructuredQuery(row) : row);
      } else if (scheme.type === "oauth2" && oauthFlow(scheme)) {
        const { grant, flow } = oauthFlow(scheme)!;
        const wanted = array(record(alternatives[0])?.[name]).map((scope) => string(scope)).filter(Boolean);
        // OpenAPI 3 allows an address on the API itself.
        const address = (value: unknown) => { const url = builder.publicText(value, 2048); return url.startsWith("/") && !url.startsWith("//") ? `{{baseUrl}}${url}` : url; };
        Object.assign(auth, { type: "oauth2", grant, authUrl: grant === "authorizationCode" ? address(flow.authorizationUrl) : "", tokenUrl: address(flow.tokenUrl), scope: builder.clip(wanted.join(" "), 2048),
          clientId: builder.variable("clientId", ""), clientSecret: builder.variable("clientSecret", "", true) });
        if (grant === "password") { auth.username = builder.variable("username", "", true); auth.password = builder.variable("password", "", true); }
      } else builder.unsupported("Unsupported security schemes were skipped; add their credentials manually.");
    }
    return auth;
  };
  for (const [path, rawItem] of Object.entries(record(document.paths) ?? {})) {
    if (!path.startsWith("/")) continue;
    const item = resolve(rawItem);
    if (!item) continue;
    for (const [verb, rawOperation] of Object.entries(item)) {
      if (!["get", "post", "put", "patch", "delete", "head", "options", "trace", "connect"].includes(verb)) continue;
      const method = builder.method(verb);
      const operation = resolve(rawOperation);
      if (!method || !operation) continue;
      const tags = array(operation.tags);
      for (const tag of tags) folder(tag);
      if (tags.length > 1) builder.warn("Operations with several tags are placed in their first tag folder.");
      const folderId = folder(tags[0]);
      const parameters = new Map<string, Obj>();
      for (const rawParameter of [...array(item.parameters), ...array(operation.parameters)]) {
        const parameter = resolve(rawParameter);
        if (parameter) parameters.set(`${string(parameter.in)}:${string(parameter.name)}`, parameter);
      }
      const headers: KeyValue[] = [], params: KeyValue[] = [], form: FormField[] = [];
      let body = emptyImportBody();
      const templatePath = builder.clip(path, 7000).replace(/\{([^{}]+)\}/g, (_whole, key: string) => {
        const parameter = parameters.get(`path:${key}`);
        const schema = resolve(parameter?.schema) ?? parameter;
        const normalized = key.replace(/\0/g, "").slice(0, 128).replace(/\s/g, "_");
        if (normalized === "baseUrl") builder.warn(`Path parameter baseUrl was renamed to ${baseUrlPathAlias} to keep the server URL.`);
        return builder.variable(normalized === "baseUrl" ? baseUrlPathAlias : key, parameter?.example ?? schema?.example ?? schema?.default ?? "", secretName(key));
      });
      for (const parameter of parameters.values()) {
        const key = builder.clip(parameter.name, 256);
        const schema = resolve(parameter.schema) ?? parameter;
        const value = parameter.example ?? schema.example ?? schema.default ?? "";
        if (parameter.in === "query" || parameter.in === "header") {
          if ((parameter.in === "query" ? params : headers).length >= (parameter.in === "query" ? 256 : 63)) { builder.unsupported("Extra parameter rows were skipped."); continue; }
          const row = builder.row(key, typeof value === "object" ? JSON.stringify(safeExample(builder, value)) : value, parameter.required === true);
          if (row) { if (parameter.in === "header") row.value = row.value.replace(/[\r\n]/g, ""); (parameter.in === "query" ? params : headers).push(parameter.in === "query" ? encodeStructuredQuery(row) : row); }
        } else if (swagger && parameter.in === "body") { body = { ...body, mode: "json", text: JSON.stringify(explicitExample(parameter), null, 2) }; }
        else if (swagger && parameter.in === "formData") {
          const row = parameter.type === "file" ? builder.fileRow(key, "") : builder.row(key, value, true);
          if (row) form.push(row);
        }
      }
      if (swagger && form.length) {
        const multipart = form.some((row) => row.kind === "file") || array(operation.consumes ?? document.consumes).includes("multipart/form-data");
        body = { ...body, mode: multipart ? "multipart" : "form", form };
      }
      const requestBody = resolve(operation.requestBody);
      if (requestBody) {
        const content = record(requestBody.content) ?? {};
        const jsonType = Object.keys(content).find((key) => key === "application/json" || key.endsWith("+json"));
        const media = resolve(jsonType ? content[jsonType] : content["application/x-www-form-urlencoded"] ?? content["multipart/form-data"]);
        if (media && jsonType) body = { ...body, mode: "json", text: JSON.stringify(explicitExample(media), null, 2) };
        else if (media) {
          const schema = resolve(media.schema);
          for (const [key, rawProperty] of Object.entries(record(schema?.properties) ?? {})) {
            const property = resolve(rawProperty);
            // The part's own type, when the document names one and not a choice of them.
            const type = resolve(record(media.encoding)?.[key])?.contentType;
            const contentType = typeof type === "string" && !/[,*]/.test(type) ? builder.clip(type, 256) : "";
            if (isFileSchema(property) || isFileSchema(resolve(property?.items))) { const file = builder.fileRow(key, "", true, contentType); if (file) form.push(file); continue; }
            const row = builder.row(key, property?.example ?? property?.default ?? "", true); if (row) form.push({ ...row, ...(contentType && { contentType }) });
          }
          body = { ...body, mode: content["application/x-www-form-urlencoded"] ? "form" : "multipart", form };
        } else builder.unsupported("Unsupported request body media types were skipped.");
      }
      if (body.text.length > 512 * 1024) { body = emptyImportBody(); builder.unsupported("A body over 512 KB was skipped. Add a smaller example before sending."); }
      const auth = applySecurity(has(operation, "security") ? operation.security : document.security, headers, params);
      const requestUrl = importUrl(builder, `{{baseUrl}}${templatePath}`);
      params.push(...requestUrl.params);
      const responses = record(operation.responses) ?? {};
      const added = builder.add({ folderId, name: builder.clip(operation.summary || operation.operationId || `${method} ${path}`, 120), method, url: requestUrl.url, headers, params, body, auth, ...builder.example(() => answerOf(responses, goodOf(responses))) });
      builder.others(added, othersOf(responses).map((code) => () => answerOf(responses, code, true)));
    }
  }
  if (!builder.plan.requests.length) throw new Error("No supported HTTP operations were found in that document.");
  return builder.finish();
}
