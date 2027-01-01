/** An example response's type and headers, as they're written by hand. */
type Headers = Array<[string, string]>;

export const CONTENT_TYPES = [
  { id: "application/json", label: "JSON" },
  { id: "text/plain", label: "Text" },
  { id: "text/csv", label: "CSV" },
  { id: "application/xml", label: "XML" },
];

export const STATUS_NAMES: Readonly<Record<number, string>> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

/** What an example is called: by whoever wrote it, or by its status. */
export const exampleName = ({ name, status, statusText }: { name?: string; status: number; statusText: string }): string => name?.trim() || statusText || STATUS_NAMES[status] || "";

/** What one more example is most likely for: what the frontend shows when it goes wrong. */
export function nextExample(taken: readonly number[]): { status: number; statusText: string; headers: Headers; body: string } {
  const status = [404, 500, 401, 422, 403, 429].find((code) => !taken.includes(code)) ?? 200;
  const statusText = STATUS_NAMES[status]!;
  return { status, statusText, headers: [["Content-Type", "application/json"]], body: status === 200 ? "{\n  \n}" : JSON.stringify({ error: statusText }, null, 2) };
}

const isType = ([name]: [string, string]) => name.trim().toLowerCase() === "content-type";

/** Without its charset: the mock server says that itself. */
export const contentTypeOf = (headers: Headers): string => headers.find(isType)?.[1].split(";")[0]!.trim().toLowerCase() ?? "";

export const withContentType = (headers: Headers, type: string): Headers => [...(type ? ([["Content-Type", type]] as Headers) : []), ...headers.filter((header) => !isType(header))];

/** Every header but the type, which has a field of its own. */
export const headerLines = (headers: Headers): string => headers.filter((header) => !isType(header)).map(([name, value]) => `${name}: ${value}`).join("\n");

export function parseHeaderLines(text: string): Headers {
  return text.split("\n").flatMap((line): Headers => {
    const at = line.indexOf(":");
    const name = line.slice(0, at).trim();
    return at > 0 && /^[\w-]{1,64}$/.test(name) ? [[name, line.slice(at + 1).trim().slice(0, 2048)]] : [];
  }).slice(0, 50);
}
