/**
 * Read bounded Postman v2 collections as plain import data, excluding files and shared credential values. Scripts are left out unless asked for: then a
 * request gets its collection's, folders' and own pre-request and test scripts, in the order Postman runs them (they run in a sandbox with no network:
 * script-sandbox.ts).
 */
import type { FormField, KeyValue, RequestAuth, RequestBody } from "@codechatter/contracts";

import { ImportBuilder, array, emptyImportAuth, emptyImportBody, encodeStructuredQuery, importUrl, parseImportInput, record, safeExample, secretName, string, type ImportPlan } from "./import-openapi";

type Obj = Record<string, unknown>;

const SCRIPT_LIMIT = 64 * 1024;
/** An example's headers that were about that one connection, or about someone. */
const NOT_KEPT = /^(?:set-cookie|connection|content-(?:encoding|length)|date|keep-alive|server|transfer-encoding|vary|via|cf-.*|x-powered-by)$/i;
type Scripts = { pre: string[]; test: string[] };

/** Collection/folder auth is inherited only when a child does not explicitly override it. */
export function parsePostman(text: string, options: { scripts?: boolean } = {}): ImportPlan {
  const document = record(parseImportInput(text));
  const info = record(document?.info);
  if (!document || !info || !/\/v2\.(?:0|1)\.\d+\//.test(string(info.schema))) throw new Error("Choose a Postman Collection v2.0 or v2.1 JSON file.");
  const builder = new ImportBuilder(info.name, "postman");
  for (const raw of array(document.variable)) {
    const variable = record(raw);
    if (!variable) continue;
    const key = string(variable.key ?? variable.id);
    builder.variable(key, variable.value, variable.type === "secret");
  }
  const authFields = (auth: Obj, kind: string): Map<string, unknown> => {
    // v2.0 stores auth as an object; v2.1 uses an attribute array.
    const fields = record(auth[kind]);
    if (fields) return new Map(Object.entries(fields));
    return new Map(array(auth[kind]).map((item) => record(item)).filter((item): item is Obj => Boolean(item)).map((item) => [string(item.key), item.value]));
  };
  const inheritedAuth = (value: unknown, previous: Obj | undefined): Obj | undefined => {
    const obj = record(value);
    return !obj || obj.type === "inherit" ? previous : obj;
  };
  const oauthInto = (out: RequestAuth, fields: Map<string, unknown>): void => {
    if (fields.get("addTokenTo") === "queryParams") builder.warn("OAuth tokens are sent in the Authorization header, not in the address.");
    const text = (name: string) => builder.publicText(fields.get(name), 2048);
    if (!text("accessTokenUrl")) {
      // Somebody's token and no way to get another: it's sent as it is.
      out.type = "bearer"; out.token = builder.credential(fields.get("accessToken"), "token");
      return;
    }
    const grant = string(fields.get("grant_type")) || "authorization_code";
    if (grant === "implicit") builder.warn("OAuth's implicit sign-in isn't supported: those requests use an authorization code.");
    Object.assign(out, { type: "oauth2", grant: grant === "client_credentials" ? "clientCredentials" : grant.startsWith("password") ? "password" : "authorizationCode",
      authUrl: text("authUrl"), tokenUrl: text("accessTokenUrl"), clientId: builder.clip(fields.get("clientId"), 1024), scope: builder.clip(fields.get("scope"), 2048), audience: builder.clip(fields.get("audience"), 1024),
      clientIn: fields.get("client_authentication") === "body" ? "body" : "header" } satisfies Partial<RequestAuth>);
    if (string(fields.get("clientSecret"))) out.clientSecret = builder.credential(fields.get("clientSecret"), "clientSecret");
    if (out.grant === "password") { out.username = builder.credential(fields.get("username"), "username"); out.password = builder.credential(fields.get("password"), "password"); }
  };
  const requestAuth = (auth: Obj | undefined): RequestAuth => {
    const out = emptyImportAuth();
    if (!auth || auth.type === "noauth") return out;
    if (auth.type === "bearer") { out.type = "bearer"; out.token = builder.credential(authFields(auth, "bearer").get("token"), "token"); }
    else if (auth.type === "basic") {
      const fields = authFields(auth, "basic");
      out.type = "basic"; out.username = builder.credential(fields.get("username"), "username"); out.password = builder.credential(fields.get("password"), "password");
    } else if (auth.type === "apikey") {
      const fields = authFields(auth, "apikey");
      out.type = "apiKey"; out.key = builder.clip(fields.get("key"), 256); out.value = builder.credential(fields.get("value"), "apiKey"); out.in = fields.get("in") === "query" ? "query" : "header";
    } else if (auth.type === "oauth2") oauthInto(out, authFields(auth, "oauth2"));
    else builder.unsupported("Unsupported authentication was skipped. Configure it manually before sending.");
    return out;
  };
  const hasScript = (value: unknown): boolean => array(value).some((event) => Boolean(record(event)?.script));
  /** One level's scripts of a kind (collection, folder, item or request), marked with where they came from. */
  const scriptsOf = (events: unknown, where: string): Scripts => {
    const out: Scripts = { pre: [], test: [] };
    if (!options.scripts) return out;
    for (const raw of array(events)) {
      const event = record(raw);
      const script = record(event?.script);
      if (!event || !script || (event.listen !== "prerequest" && event.listen !== "test")) continue;
      const code = (Array.isArray(script.exec) ? script.exec.map((line) => string(line)).join("\n") : string(script.exec)).trim();
      if (code) (event.listen === "prerequest" ? out.pre : out.test).push(`// From ${where}\n${code}`);
    }
    return out;
  };
  const joined = (parts: string[]) => {
    const code = parts.join("\n\n");
    if (code.length > SCRIPT_LIMIT) {
      builder.plan.counts.truncated++;
      return code.slice(0, SCRIPT_LIMIT);
    }
    return code;
  };
  const both = (a: Scripts, b: Scripts): Scripts => ({ pre: [...a.pre, ...b.pre], test: [...a.test, ...b.test] });
  const rowList = (values: unknown, kind: "header" | "query" | "form"): FormField[] => {
    const rows: FormField[] = [];
    // The v2.0 header-list also accepts newline-separated header text.
    const source = kind === "header" && typeof values === "string" ? values.split(/\r?\n/, 64).map((line) => { const at = line.indexOf(":"); return at < 1 ? null : { key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() }; }) : array(values);
    for (const raw of source) {
      const item = record(raw);
      if (!item) continue;
      if (kind === "form" && item.type === "file") {
        // One field may have several files, which are sent as several fields of that name.
        for (const src of Array.isArray(item.src) && item.src.length ? item.src.slice(0, 32) : [item.src]) { const file = builder.fileRow(item.key, src, item.disabled !== true, item.contentType); if (file) rows.push(file); }
        continue;
      }
      const row: FormField | undefined = builder.row(item.key, item.value, item.disabled !== true);
      if (!row) continue;
      if (kind === "form" && item.contentType) row.contentType = builder.clip(item.contentType, 256);
      if (kind === "header") row.value = row.value.replace(/[\r\n]/g, "");
      rows.push(kind === "query" ? encodeStructuredQuery(row) : row);
      if (rows.length >= (kind === "header" ? 63 : 256)) { if (source.length > rows.length) builder.unsupported("Extra parameter rows were skipped."); break; }
    }
    return rows;
  };
  const makeUrl = (value: unknown): { url: string; params: KeyValue[] } => {
    if (typeof value === "string") return importUrl(builder, value.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (whole, key: string, offset: number) => offset > 0 && value[offset - 1] === "/" ? builder.variable(key) : whole));
    const url = record(value);
    if (!url) return { url: "", params: [] };
    for (const raw of array(url.variable)) {
      const variable = record(raw);
      if (variable) builder.variable(variable.key, variable.value);
    }
    let raw = string(url.raw);
    if (!raw) {
      const host = Array.isArray(url.host) ? url.host.map(string).join(".") : string(url.host);
      const path = Array.isArray(url.path) ? url.path.map(string).join("/") : string(url.path);
      raw = `${string(url.protocol) || "http"}://${host}${url.port ? `:${string(url.port)}` : ""}${path ? `/${path.replace(/^\//, "")}` : ""}`;
    }
    raw = raw.replace(/(^|\/):([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (_whole, prefix: string, key: string) => `${prefix}${builder.variable(key)}`);
    const parsed = importUrl(builder, raw);
    return { url: parsed.url, params: Array.isArray(url.query) ? rowList(url.query, "query") : parsed.params };
  };
  /** The first good response saved with a request, or the first of any. */
  const code = (response: Obj) => Number(response.code);
  const savedWith = (item: Obj) => {
    const responses = array(item.response).slice(0, 100).map(record).filter((one): one is Obj => Boolean(one));
    const first = responses.find((response) => code(response) >= 200 && code(response) < 300) ?? responses[0];
    return { first, others: responses.filter((response) => response !== first).slice(0, 10) };
  };
  const answerOf = (chosen: Obj | undefined, named = false) => {
    if (!chosen || !Number.isInteger(code(chosen)) || code(chosen) < 200 || code(chosen) > 599) return undefined;
    const headers = array(chosen.header).slice(0, 50).flatMap((raw): Array<[string, string]> => {
      const header = record(raw);
      const key = builder.clip(header?.key, 64).trim();
      return /^[\w-]+$/.test(key) && !secretName(key) && !NOT_KEPT.test(key) ? [[key, builder.clip(header?.value, 2048).replace(/[\r\n]/g, "")]] : [];
    });
    const text = string(chosen.body);
    if (text.length > 256 * 1024) { builder.warn("A saved response longer than 256 KB was left out."); return undefined; }
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { /* It isn't JSON. */ }
    // Outside the try: JSON whose keys can't be taken out isn't brought along as it came.
    const body = parsed !== null && typeof parsed === "object" ? JSON.stringify(safeExample(builder, parsed), null, 2) : builder.publicText(text, 256 * 1024);
    if (chosen._postman_previewlanguage === "json" && !headers.some(([key]) => /^content-type$/i.test(key))) headers.unshift(["Content-Type", "application/json"]);
    // "404 Not Found" is how Postman calls one that nobody has named.
    const name = builder.clip(chosen.name, 100).replace(new RegExp(`^${code(chosen)}\\b\\s*`), "").trim();
    return { ...(named && name && { name }), status: code(chosen), headers, body };
  };
  const makeBody = (input: unknown, headers: KeyValue[]): RequestBody => {
    const body = record(input);
    const out = emptyImportBody();
    if (!body || body.disabled === true) return out;
    if (body.mode === "raw") {
      const raw = builder.clip(body.raw, 512 * 1024);
      const json = record(record(body.options)?.raw)?.language === "json" || /^[\s]*[\[{]/.test(raw) || headers.some((row) => row.key.toLowerCase() === "content-type" && /(?:application\/json|\+json)/i.test(row.value));
      if (json) {
        let parsed: unknown;
        try { parsed = JSON.parse(raw); }
        catch { builder.unsupported("An invalid or truncated JSON body was skipped. Add a valid body before sending."); return out; }
        // Expansion errors must propagate, not fall back to the unsanitized raw body.
        return { ...out, mode: "json", text: JSON.stringify(safeExample(builder, parsed), null, 2) };
      }
      return { ...out, mode: "text", text: builder.publicText(raw, 512 * 1024) };
    }
    if (body.mode === "urlencoded") return { ...out, mode: "form", form: rowList(body.urlencoded, "form") };
    if (body.mode === "formdata") {
      // Its boundary is made when it's sent.
      for (let i = headers.length - 1; i >= 0; i--) if (headers[i]!.key.toLowerCase() === "content-type") headers.splice(i, 1);
      return { ...out, mode: "multipart", form: rowList(body.formdata, "form") };
    }
    if (body.mode === "graphql") {
      const graphql = record(body.graphql) ?? {};
      const given = typeof graphql.variables === "string" ? graphql.variables : graphql.variables ? JSON.stringify(graphql.variables) : "";
      let variables: unknown;
      if (given.trim()) {
        try { variables = JSON.parse(builder.clip(given, 64 * 1024)); }
        catch { builder.unsupported("GraphQL variables that aren't valid JSON were skipped."); }
      }
      return { ...out, mode: "graphql", query: builder.publicText(graphql.query, 512 * 1024), variables: variables === undefined ? "" : JSON.stringify(safeExample(builder, variables), null, 2) };
    }
    if (body.mode === "file") builder.unsupported("Binary request bodies were skipped.");
    else builder.unsupported("Unsupported body formats were skipped.");
    return out;
  };
  const stack: Array<{ items: unknown[]; parentId: string | null; auth: Obj | undefined; scripts: boolean; code: Scripts; depth: number }> = [
    { items: array(document.item), parentId: null, auth: record(document.auth), scripts: hasScript(document.event), code: scriptsOf(document.event, "the collection"), depth: 0 },
  ];
  while (stack.length) {
    const group = stack.pop()!;
    if (group.depth > 200) throw new Error("That collection is nested more than 200 levels. Split or simplify it.");
    // Reverse-push folders only; requests retain their file order within a folder.
    const children: typeof stack = [];
    for (const raw of group.items) {
      builder.tick();
      const item = record(raw);
      if (!item) continue;
      const auth = inheritedAuth(item.auth, group.auth);
      const scripts = group.scripts || hasScript(item.event);
      if (Array.isArray(item.item)) {
        const id = builder.folder(item.name, group.parentId);
        children.push({ items: item.item, parentId: id, auth, scripts, code: both(group.code, scriptsOf(item.event, `the folder "${builder.clip(item.name, 80)}"`)), depth: group.depth + 1 });
        continue;
      }
      const req = typeof item.request === "string" ? { url: item.request, method: "GET" } : record(item.request);
      if (!req) { builder.unsupported(); continue; }
      const method = builder.method(req.method ?? "GET");
      if (!method) continue;
      if (scripts || hasScript(req.event)) builder.plan.counts.scripts++;
      const headers = rowList(req.header, "header");
      const url = makeUrl(req.url);
      const body = makeBody(req.body, headers);
      const finalAuth = requestAuth(inheritedAuth(req.auth, auth));
      if (!url.url) { builder.unsupported("Requests without a URL were skipped."); continue; }
      const code = both(group.code, both(scriptsOf(item.event, "this request"), scriptsOf(req.event, "this request")));
      const { first, others } = savedWith(item);
      const added = builder.add({
        folderId: group.parentId,
        name: builder.clip(item.name, 120) || `${method} ${url.url}`.slice(0, 120),
        method,
        url: url.url,
        params: url.params,
        headers,
        body,
        auth: finalAuth,
        ...builder.example(() => answerOf(first, others.length > 0)),
        ...(code.pre.length && { preScript: joined(code.pre) }),
        ...(code.test.length && { testScript: joined(code.test) }),
      });
      builder.others(added, others.map((other) => () => answerOf(other, true)));
    }
    stack.push(...children.reverse());
  }
  if (!builder.plan.requests.length) throw new Error("No supported HTTP requests were found in that collection.");
  const plan = builder.finish();
  if (options.scripts) plan.warnings = plan.warnings.map((warning) => (warning === "Scripts were not imported." ? "Their scripts were brought too. They run when you send, in a sandbox with no network: read them first." : warning));
  return plan;
}
