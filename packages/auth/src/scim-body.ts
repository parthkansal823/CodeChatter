/**
 * What a company's directory (SCIM) says about someone, cut down to what's needed here: their name, their address, and whether they should be in.
 * Directories often send phone numbers, home addresses, managers and even passwords. None of that is kept, or gets as far as the database.
 */
const KEPT = new Map(["schemas", "externalId", "userName", "displayName", "name", "emails", "active"].map((name) => [name.toLowerCase(), name]));
const CORE = "urn:ietf:params:scim:schemas:core:2.0:user";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether an attribute, as a directory writes it (`emails[type eq "work"].value`, `name.givenName`, with or without the schema before it), is one that's kept. */
export function isKept(path: string): boolean {
  let said = path.trim();
  if (said.toLowerCase().startsWith("urn:")) {
    if (!said.toLowerCase().startsWith(`${CORE}:`)) return false;
    said = said.slice(CORE.length + 1);
  }
  return KEPT.has((/^[A-Za-z]+/.exec(said)?.[0] ?? "").toLowerCase());
}

const onlyKept = (resource: Record<string, unknown>) => Object.fromEntries(Object.entries(resource).filter(([name]) => isKept(name)));

/** The request's body without the rest, or null for a change that has nothing left in it. */
export function tidyUserBody(method: string, body: unknown): unknown {
  if (!isObject(body)) return body;
  if (method !== "PATCH") {
    const kept = onlyKept(body);
    // The extensions it names aren't there any more.
    if (Array.isArray(kept.schemas)) kept.schemas = kept.schemas.filter((schema) => typeof schema !== "string" || schema.toLowerCase() === CORE);
    return kept;
  }
  const key = Object.keys(body).find((name) => name.toLowerCase() === "operations");
  const operations = key ? body[key] : null;
  // Said wrongly: whoever reads it next says so.
  if (!key || !Array.isArray(operations) || !operations.length) return body;
  const left = operations.flatMap((operation: unknown) => {
    if (!isObject(operation)) return [operation];
    if (typeof operation.path === "string" && operation.path.trim()) return isKept(operation.path) ? [operation] : [];
    if (!isObject(operation.value)) return [operation];
    const value = onlyKept(operation.value);
    return Object.keys(value).length ? [{ ...operation, value }] : [];
  });
  return left.length ? { ...body, [key]: left } : null;
}
