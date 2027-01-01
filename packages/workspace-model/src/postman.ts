/**
 * Saved API requests as Postman reads them: a collection (v2.1) and its environments, for API Studio's Export and an organisation's export. {{variables}} are written
 * the same way in both. Checks and values to save, which are filled in without code here, become the lines of a test script that do the same.
 */
export type SavedNode = Record<string, unknown>;
type Row = Record<string, unknown>;

const SCHEMA = "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";
/** Folders deeper than this aren't followed. */
export const DEEPEST = 200;

const str = (value: unknown) => (typeof value === "string" ? value : "");
const record = (value: unknown): Row => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : []);
const off = (row: Row) => (row.enabled === false ? { disabled: true } : {});

export type PostmanExport = {
  collection: Record<string, unknown>;
  requests: number;
  folders: number;
  /** WebSocket requests, which Postman's collections have no place for. */
  sockets: string[];
  /** Requests with a password, token or key written in them, not as a {{variable}}. */
  withCredentials: string[];
};

/** An address cut at each `by`. Dots, slashes and colons inside a {{variable}} belong to its name. */
export function pieces(text: string, by: string): string[] {
  const out = [""];
  for (const part of text.match(/\{\{[^{}]*\}\}|[\s\S]/g) ?? []) {
    if (part === by) out.push("");
    else out[out.length - 1] += part;
  }
  return out;
}

/** The address in the pieces Postman puts it together from. */
function urlOf(address: string, params: Row[]): Record<string, unknown> {
  const raw = address.trim();
  const [, beforeHash = "", hash] = /^([^#]*)(?:#(.*))?$/s.exec(raw) ?? [];
  const at = beforeHash.indexOf("?");
  const base = at < 0 ? beforeHash : beforeHash.slice(0, at);
  const [, protocol, rest = ""] = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(.*)$/is.exec(base) ?? [];
  const [host = "", ...path] = pieces(rest, "/");
  const port = /:(\d+|\{\{[^{}]*\}\})$/.exec(host)?.[1];
  const name = port ? host.slice(0, -port.length - 1) : host;
  // Switched-off parameters are only in the rows: the address has those that are sent.
  const query = params.length ? params.map((row) => ({ key: str(row.key), value: str(row.value), ...off(row) })) : at < 0 ? [] : beforeHash.slice(at + 1).split("&").filter(Boolean).map((pair) => ({ key: pair.split("=", 1)[0], value: pair.includes("=") ? pair.slice(pair.indexOf("=") + 1) : null }));
  return {
    raw,
    ...(protocol && { protocol }),
    host: name.startsWith("[") ? [name] : pieces(name, "."),
    ...(port && { port }),
    ...(path.length > 0 && { path }),
    ...(query.length > 0 && { query }),
    ...(hash && { hash }),
  };
}

const field = (key: string, value: unknown) => ({ key, value: str(value), type: "string" });

function authOf(auth: Row): Record<string, unknown> {
  if (auth.type === "bearer") return { type: "bearer", bearer: [field("token", auth.token)] };
  if (auth.type === "basic") return { type: "basic", basic: [field("username", auth.username), field("password", auth.password)] };
  if (auth.type === "apiKey") return { type: "apikey", apikey: [field("key", auth.key), field("value", auth.value), field("in", auth.in === "query" ? "query" : "header")] };
  if (auth.type === "oauth2") {
    const grant = { authorizationCode: "authorization_code_with_pkce", password: "password_credentials" }[str(auth.grant)] ?? "client_credentials";
    const said = (key: string, value: unknown) => (str(value) ? [field(key, value)] : []);
    return {
      type: "oauth2",
      oauth2: [
        field("grant_type", grant),
        ...(auth.grant === "authorizationCode" ? [field("authUrl", auth.authUrl), field("challengeAlgorithm", "S256")] : []),
        field("accessTokenUrl", auth.tokenUrl),
        field("clientId", auth.clientId),
        ...said("clientSecret", auth.clientSecret),
        ...(auth.grant === "password" ? [field("username", auth.username), field("password", auth.password)] : []),
        ...said("scope", auth.scope),
        ...said("audience", auth.audience),
        field("client_authentication", auth.clientIn === "body" ? "body" : "header"),
        field("addTokenTo", "header"),
      ],
    };
  }
  // Said, or it would take that of whatever folder it's put in.
  return { type: "noauth" };
}

function bodyOf(body: Row): Record<string, unknown> | null {
  const form = rows(body.form);
  switch (body.mode) {
    case "json":
    case "text":
      return { mode: "raw", raw: str(body.text), options: { raw: { language: body.mode } } };
    case "form":
      return { mode: "urlencoded", urlencoded: form.filter((row) => row.kind !== "file").map((row) => ({ key: str(row.key), value: str(row.value), type: "text", ...off(row) })) };
    case "multipart":
      return {
        mode: "formdata",
        formdata: form.map((row) => ({
          key: str(row.key),
          // Only which file: its name here, or where it is in the room. Its contents aren't in the collection.
          ...(row.kind === "file" ? { type: "file", src: str(row.fileName) || [] } : { type: "text", value: str(row.value) }),
          ...(str(row.contentType) && { contentType: str(row.contentType) }),
          ...off(row),
        })),
      };
    case "graphql":
      return { mode: "graphql", graphql: { query: str(body.query), variables: str(body.variables) } };
    default:
      return null;
  }
}

/** As it's written in a script. JSON leaves two characters that end a line there, and a comment with it. */
const code = (value: unknown) => (JSON.stringify(value) ?? "undefined").replace(/[\u2028\u2029]/g, (end) => `\\u${end.charCodeAt(0).toString(16)}`);

/** $.data.items[0].id as ["data","items",0,"id"], as the check itself reads it (contracts: http-studio/checks.ts). Null if it isn't a path. */
function stepsOf(path: string): Array<string | number> | null {
  let text = path.trim().replace(/^\$/, "");
  const steps: Array<string | number> = [];
  while (text) {
    const found = /^\[\s*(?:(\d+)|(["'])(.*?)\2)\s*\]/.exec(text) ?? (steps.length === 0 || text.startsWith(".") ? /^\.?([^.[\]]+)/.exec(text) : null);
    if (!found) return null;
    steps.push(found.length === 2 ? found[1]! : (found[3] ?? Number(found[1])));
    text = text.slice(found[0].length);
  }
  return steps;
}

const OPS: Record<string, string> = { equals: "equals", notEquals: "isn't", contains: "contains", exists: "exists", notExists: "doesn't exist", below: "is below", above: "is above", matches: "matches" };

/** One check as Postman's script would have it. */
function checkLines(check: Row): string {
  const target = str(check.target);
  const expected = str(check.expected);
  const op = str(check.op);
  const steps = stepsOf(target);
  const subject = check.kind === "status" ? "Status" : check.kind === "time" ? "Response time" : check.kind === "body" ? "Body" : check.kind === "header" ? `Header ${target}` : `JSON ${target || "$"}`;
  const value = check.kind === "status" ? "pm.response.code" : check.kind === "time" ? "pm.response.responseTime" : check.kind === "body" ? "pm.response.text()" : check.kind === "header" ? `pm.response.headers.get(${code(target.trim())})` : `at(${(steps ?? []).map(code).join(", ")})`;
  const lines: string[] = [];
  if (check.kind === "json" && !steps) lines.push(`throw new Error(${code(`${target} isn't a JSON path like $.data[0].id.`)});`);
  else if (op === "exists") lines.push(`pm.expect(${value}).to.not.equal(undefined);`);
  // What isn't JSON has nothing anywhere, which isn't what was asked.
  else if (op === "notExists") lines.push(...(check.kind === "json" ? ["pm.response.json();"] : []), `pm.expect(${value}).to.equal(undefined);`);
  else if (op === "below" || op === "above") lines.push(`pm.expect(parseFloat(${value})).to.be.${op}(${Number.isFinite(Number(expected)) && expected.trim() ? Number(expected) : code(expected)});`);
  else if (op === "matches") lines.push(`pm.expect(text(${value})).to.match(new RegExp(${code(expected)}));`);
  else if (op === "contains") lines.push(`pm.expect(contains(${value}, ${code(expected)})).to.equal(true);`);
  else {
    if (op === "notEquals") lines.push(`pm.expect(${value}).to.not.equal(undefined);`);
    // As it's typed there: 200 is the number, and so is the text "200".
    let same = `pm.expect(text(${value})).to${op === "notEquals" ? ".not" : ""}.equal(${code(expected)});`;
    try {
      const parsed: unknown = JSON.parse(expected);
      if (typeof parsed === "string") same = `pm.expect(${value}).to${op === "notEquals" ? ".not" : ""}.equal(${code(parsed)});`;
      else if (check.kind === "status" && typeof parsed === "number") same = `pm.expect(${value}).to${op === "notEquals" ? ".not" : ""}.equal(${parsed});`;
      else same = `pm.expect(text(${value})).to${op === "notEquals" ? ".not" : ""}.equal(${code(JSON.stringify(parsed))});`;
    } catch {
      // Words, not JSON.
    }
    lines.push(same);
  }
  const name = `${subject} ${OPS[op] ?? op}${op === "exists" || op === "notExists" ? "" : ` ${expected}${check.kind === "time" ? " ms" : ""}`}`;
  return [`pm.test(${code(name)}, () => {`, ...lines.map((line) => `  ${line}`), "});"].map((line) => (check.enabled === false ? `// ${line}` : line)).join("\n");
}

function saveLine(save: Row): string {
  const path = str(save.path);
  const steps = stepsOf(path);
  const value = save.source === "status" ? "pm.response.code" : save.source === "body" ? "pm.response.text()" : save.source === "header" ? `pm.response.headers.get(${code(path.trim())})` : steps ? `at(${steps.map(code).join(", ")})` : "undefined";
  return `${save.enabled === false ? "// " : ""}keep(${code(str(save.variable).trim())}, ${value});`;
}

/** The checks and values to save of a request as a script, with what it needs and no more. In a block, so its names aren't those of a script after it. */
function checksAsScript(checks: Row[], saves: Row[]): string {
  const lines = [...checks.map(checkLines), ...saves.filter((save) => str(save.variable).trim()).map(saveLine)];
  if (lines.length === 0) return "";
  const all = lines.join("\n");
  const helpers = [
    /\bat\(/.test(all) && 'const body = (() => { try { return pm.response.json(); } catch { return undefined; } })();\nconst at = (...steps) => steps.reduce((value, step) => (value === null || value === undefined ? undefined : value[step]), body);',
    /\btext\((?!\))/.test(all) && 'const text = (value) => (typeof value === "string" ? value : JSON.stringify(value));',
    /\bcontains\(/.test(all) &&
      'const contains = (value, part) => typeof value === "string" ? value.includes(part) : Array.isArray(value) ? value.some((one) => one === part || JSON.stringify(one) === part) : value !== null && typeof value === "object" && Object.keys(value).includes(part);',
    /\bkeep\(/.test(all) && 'const keep = (name, value) => { if (value !== undefined) pm.environment.set(name, typeof value === "string" ? value : JSON.stringify(value)); };',
  ].filter((helper): helper is string => Boolean(helper));
  return `// The request's checks, and what it saves from the response.\n{\n${[...helpers, all].join("\n").split("\n").map((line) => `  ${line}`).join("\n")}\n}`;
}

const event = (listen: "prerequest" | "test", script: string) => (script.trim() ? [{ listen, script: { type: "text/javascript", exec: script.split("\n") } }] : []);

function example(saved: Row, request: Record<string, unknown>): Record<string, unknown>[] {
  // Postman keeps text only.
  if (typeof saved.status !== "number" || saved.bodyEncoding === "base64") return [];
  const headers = (Array.isArray(saved.headers) ? saved.headers : []).filter(Array.isArray).map(([key, value]) => ({ key: str(key), value: str(value) }));
  const json = headers.some(({ key, value }) => /^content-type$/i.test(key) && /[/+]json/i.test(value));
  return [{ name: str(saved.name).trim() || `${saved.status} ${str(saved.statusText)}`.trim(), originalRequest: request, status: str(saved.statusText), code: saved.status, _postman_previewlanguage: json ? "json" : "text", header: headers, cookie: [], body: str(saved.body) }];
}

const isVariable = (value: unknown) => /^\s*$|\{\{[^{}]+\}\}/.test(str(value));
const SIGN_IN_HEADER = /^\s*(?:(?:proxy-)?authorization|cookie|(?:x-)?api-?key|x-(?:auth|access)-token)\s*$/i;
/** A password, token or key is written in it, where a {{variable}} could be. */
const hasCredential = (auth: Row, headers: Row[]) =>
  (auth.type === "bearer" && !isVariable(auth.token)) || (auth.type === "basic" && !isVariable(auth.password)) || (auth.type === "apiKey" && !isVariable(auth.value)) || (auth.type === "oauth2" && !(isVariable(auth.clientSecret) && (auth.grant !== "password" || isVariable(auth.password)))) || headers.some((row) => SIGN_IN_HEADER.test(str(row.key)) && !isVariable(row.value));

/** Another example is under a name of its own in the request, so two people who add one at once keep both. */
const ANOTHER = "example:";
/** What one request can have. */
export const MOST_EXAMPLES = 20;

/** A request's examples, the first one written first. `key` is where each is kept in the request. */
export function examplesOf(node: SavedNode): Array<{ key: string; saved: Row }> {
  const others = Object.entries(node).filter(([key]) => key.startsWith(ANOTHER)).map(([key, saved]): [string, SavedNode] => [key, record(saved)]).sort(inOrder);
  return [["example", record(node.example)] as [string, SavedNode], ...others].filter(([, saved]) => saved.status !== undefined).slice(0, MOST_EXAMPLES).map(([key, saved]) => ({ key, saved }));
}

/** Where a request's next example goes. */
export const newExampleKey = (taken: readonly string[], id: string): string => (taken.length === 0 ? "example" : `${ANOTHER}${id}`);

/** The example that answers, unless a call asks for another: the one somebody chose, or the first. */
export const sentExample = <T extends { key: string }>(node: SavedNode, examples: readonly T[]): T | undefined => examples.find(({ key }) => key === node.sentExample) ?? examples[0];

/** A name in the same order for everybody: two made at once can have the same place. */
const inOrder = ([a, one]: [string, SavedNode], [b, other]: [string, SavedNode]) => Number(one.order ?? 0) - Number(other.order ?? 0) || (a < b ? -1 : 1);

/** What's in each folder, and at the top (null), in order. One whose folder is gone is at the top, as API Studio shows it. */
export function byFolder(nodes: Readonly<Record<string, SavedNode>>): Map<string | null, Array<[string, SavedNode]>> {
  const children = new Map<string | null, Array<[string, SavedNode]>>();
  for (const [id, node] of Object.entries(nodes)) {
    const parent = typeof node.parentId === "string" && nodes[node.parentId]?.kind === "folder" ? node.parentId : null;
    const beside = children.get(parent);
    if (beside) beside.push([id, node]);
    else children.set(parent, [[id, node]]);
  }
  for (const list of children.values()) list.sort(inOrder);
  return children;
}

/** `nodes` is the document's map of requests and folders (apps/web: tools/api-studio/model.ts), all of it or what's in one folder. */
export function postmanCollection(nodes: Readonly<Record<string, SavedNode>>, { name, folder = null }: { name: string; folder?: string | null }): PostmanExport {
  const out: PostmanExport = { collection: {}, requests: 0, folders: 0, sockets: [], withCredentials: [] };
  const children = byFolder(nodes);

  const requestOf = (node: SavedNode): Record<string, unknown> | null => {
    const title = str(node.name) || "Request";
    if (node.protocol === "ws") {
      out.sockets.push(title);
      return null;
    }
    out.requests += 1;
    const auth = record(node.auth);
    if (hasCredential(auth, rows(node.headers))) out.withCredentials.push(title);
    const body = record(node.body);
    const written = node.method === "HEAD" ? null : bodyOf(body);
    const request = {
      method: str(node.method) || "GET",
      // A multipart body's type says where its parts are divided, which is made when it's sent.
      header: rows(node.headers)
        .filter((row) => str(row.key) && !(written?.mode === "formdata" && /^content-type$/i.test(str(row.key).trim()) && /^\s*multipart\//i.test(str(row.value))))
        .map((row) => ({ key: str(row.key), value: str(row.value), ...off(row) })),
      url: urlOf(str(node.url), rows(node.params)),
      auth: authOf(auth),
      ...(written && { body: written }),
    };
    const after = [checksAsScript(rows(node.assertions), rows(node.extracts)), str(node.testScript)].filter((part) => part.trim()).join("\n\n");
    return {
      name: title,
      request,
      ...((str(node.preScript).trim() || after) && { event: [...event("prerequest", str(node.preScript)), ...event("test", after)] }),
      ...(node.useCookieJar === false && { protocolProfileBehavior: { disableCookies: true, disabledSystemHeaders: {} } }),
      response: examplesOf(node).flatMap(({ saved }) => example(saved, request)),
    };
  };
  const under = (parent: string | null, depth: number): Record<string, unknown>[] =>
    depth > DEEPEST
      ? []
      : (children.get(parent) ?? []).flatMap(([id, node]) => {
          if (node.kind === "folder") {
            out.folders += 1;
            return [{ name: str(node.name) || "Folder", item: under(id, depth + 1) }];
          }
          const request = requestOf(node);
          return request ? [request] : [];
        });
  const item = under(folder, 0);
  out.collection = { info: { name, schema: SCHEMA }, item };
  return out;
}

/** One environment, as Postman's own export has it. A secret's value is on the device of whoever typed it and nowhere else, so only its name is here. */
export function postmanEnvironment({ name, variables }: { name: string; variables: ReadonlyArray<{ key?: unknown; value?: unknown; secret?: unknown; enabled?: unknown }> }): Record<string, unknown> {
  return {
    name,
    values: variables.filter(({ key }) => str(key)).map(({ key, value, secret, enabled }) => ({ key: str(key), value: secret === true ? "" : str(value), type: secret === true ? "secret" : "default", enabled: enabled !== false })),
    _postman_variable_scope: "environment",
  };
}
