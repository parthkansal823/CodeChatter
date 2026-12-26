/**
 * A project's devcontainer.json (containers.dev), read as a room's settings. The room doesn't build its image: it takes what the file says about
 * languages and their versions, what to install, the port and the databases, and says what it leaves out. Used by detect-app.ts.
 */
import type { DatabaseKind } from "./databases.js";
import { parseJsonc } from "./jsonc.js";
import { RoomTool, type RoomConfig } from "./room-config.js";

export const DEVCONTAINER_PATHS = [".devcontainer/devcontainer.json", ".devcontainer.json"];

export type Devcontainer = {
  name: string | null;
  /** Its create commands, in the order they run. */
  install: string[];
  /** What it runs once someone's in: in Codespaces' templates, the dev server. */
  attach: string | null;
  start: string | null;
  ports: number[];
  env: Record<string, string>;
  tools: string[];
  databases: DatabaseKind[];
  notes: string[];
};

/** Images and features by name, with what conda-forge calls the same thing, and whether every room has it already. */
const TOOLS: Array<[names: RegExp, tool: string, inRooms: boolean]> = [
  [/^(?:node|javascript-node|typescript-node)$/, "nodejs", true],
  [/^(?:python|anaconda|miniconda)$/, "python", true],
  [/^(?:go|golang)$/, "go", true],
  [/^rust$/, "rust", true],
  [/^(?:java|openjdk|eclipse-temurin)$/, "openjdk", true],
  [/^ruby$/, "ruby", true],
  [/^php$/, "php", true],
  [/^(?:dotnet|dotnetcore|dotnet-fsharp|sdk)$/, "dotnet-sdk", false],
  [/^deno$/, "deno", false],
  [/^bun$/, "bun", false],
  [/^(?:julia|juliaup)$/, "julia", false],
  [/^(?:r-ver|r-apt|rstudio)$/, "r-base", false],
  [/^elixir(?:-asdf)?$/, "elixir", true],
  [/^dart(?:-sdk)?$/, "dart-sdk", false],
  [/^zig$/, "zig", false],
  [/^terraform$/, "terraform", false],
  [/^github-cli$/, "gh", false],
  [/^aws-cli$/, "awscli", false],
  [/^azure-cli$/, "azure-cli", false],
];
const DATABASE_IMAGES: Array<[RegExp, DatabaseKind]> = [
  [/postgres|postgis|pgvector/, "postgres"],
  [/mariadb/, "mariadb"],
  [/mysql/, "mysql"],
  [/mongo/, "mongo"],
  [/redis|valkey/, "redis"],
];
const DATABASE_PORTS: Record<number, DatabaseKind> = { 5432: "postgres", 3306: "mysql", 27017: "mongo", 6379: "redis" };

/** What a package manager does by itself, which the project's own files already say (detect-app.ts). */
const PLAIN_INSTALL = /^(?:(?:npm|pnpm|yarn|bun)(?: (?:i|ci|install))?(?: --?[\w-]+)*|(?:python3? -m )?pip3? install(?: --user)? -r requirements\.txt|bundle install|composer install|go mod download|cargo fetch|dotnet restore)$/;
/** What only an administrator may do, which nobody is in a room. */
const PRIVILEGED = /\b(?:sudo|apt-get|apt|apk|yum|dnf|service|systemctl)\s|(?:^|\s)\/(?:usr|opt|etc)\//;
/** Languages whose "3" or "1" only says which one it is: any of them will do. */
const MAJOR_SAYS_LITTLE = new Set(["python", "ruby", "go", "rust", "php"]);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

/** A lifecycle command is a line, a list of words, or several by name (which it would run at once; here one by one). */
function commandsOf(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.every((word) => typeof word === "string") && value.length > 0 ? [value.map(quote).join(" ")] : [];
  return Object.values(record(value)).flatMap(commandsOf);
}

/** "1-3.12-bookworm" is Python 3.12 in the first edition of the image; "3.12-slim" is 3.12. */
function versionIn(tag: string): string | null {
  const [first = "", second = ""] = tag.split("-");
  const version = /^\d$/.test(first) && /^\d/.test(second) ? second : first;
  return /^\d+(?:\.\d+){0,2}$/.test(version) ? version : null;
}

/** The tool to ask for: with its version if one's named, or on its own if rooms don't have it. */
function toolFor(name: string, version: string | null): string | null {
  const found = TOOLS.find(([names]) => names.test(name));
  if (!found) return null;
  const [, tool, inRooms] = found;
  if (!version || (MAJOR_SAYS_LITTLE.has(tool) && !version.includes("."))) return inRooms ? null : tool;
  const asked = `${tool}=${version}`;
  return RoomTool.safeParse(asked).success ? asked : null;
}

function toolOfImage(image: string): string | null {
  const [path = "", tag = ""] = image.replace(/@sha256:.*$/, "").split(/:(?=[^/]*$)/);
  return toolFor(path.split("/").at(-1) ?? "", versionIn(tag));
}

/** The image a Dockerfile starts from, with its ARGs filled in. */
function imageOf(dockerfile: string, args: Record<string, unknown>): string | null {
  const from = [...dockerfile.matchAll(/^\s*FROM\s+(?:--\S+\s+)*(\S+)/gim)].at(-1)?.[1];
  const byDefault = Object.fromEntries([...dockerfile.matchAll(/^\s*ARG\s+(\w+)=["']?([^\s"']*)/gim)].map((found) => [found[1]!, found[2]!]));
  return from?.replace(/\$\{?(\w+)(?::?-[^}]*)?\}?/g, (_, name: string) => String(args[name] ?? byDefault[name] ?? "")) ?? null;
}

/** A path beside the devcontainer.json, as the room's files have it. */
function beside(path: string, file: string): string {
  const parts = path.split("/").slice(0, -1);
  for (const part of file.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** Null if the file can't be read. `read` gives a file of the room, or "" for one that isn't there. */
export function readDevcontainer(path: string, read: (path: string) => string): Devcontainer | null {
  let json: Record<string, unknown>;
  try {
    json = record(parseJsonc(read(path)));
  } catch {
    return null;
  }
  const notes: string[] = [];
  const build = record(json.build);
  const dockerfile = [build.dockerfile, json.dockerFile].find((file) => typeof file === "string");
  const composeFiles = [json.dockerComposeFile].flat().filter((file) => typeof file === "string");
  const compose = composeFiles.map((file) => read(beside(path, file))).join("\n");
  const composed = [...compose.matchAll(/^\s*image:\s*["']?([^\s"'#]+)/gm)].map((found) => found[1]!);
  const image = typeof json.image === "string" ? json.image : typeof dockerfile === "string" ? imageOf(read(beside(path, dockerfile)), record(build.args)) : null;
  if (typeof dockerfile === "string") notes.push(`Rooms don't build ${dockerfile}. If the app needs something it installs, add it under Tools.`);

  const tools = new Map<string, string>();
  const need = (tool: string | null) => tool && tools.set(tool.split("=")[0]!, tool);
  for (const from of [image, ...composed]) if (from) need(toolOfImage(from));
  for (const [feature, options] of Object.entries(record(json.features))) {
    const name = feature.replace(/@sha256:.*$/, "").split("/").at(-1)!.split(":")[0]!;
    const version = typeof options === "string" ? options : record(options).version;
    need(toolFor(name, typeof version === "string" ? versionIn(version) : null));
    if (/^docker-(?:in|outside-of|from)-docker$/.test(name)) notes.push("Rooms don't run Docker inside. Their databases are beside them: pick them below.");
  }

  // "db:5432" is another container's port; a room's databases have their own.
  const forwarded = [json.forwardPorts].flat().flatMap((port) => (typeof port === "number" ? [port] : typeof port === "string" ? [Number(/^(?:localhost:|127\.0\.0\.1:)?(\d+)$/.exec(port)?.[1])] : []));
  const allPorts = [json.forwardPorts].flat().map((port) => Number(/(\d+)$/.exec(String(port ?? ""))?.[1]));
  const databases = new Set<DatabaseKind>();
  for (const from of composed) for (const [image, kind] of DATABASE_IMAGES) if (image.test(from.split(":")[0]!.split("/").at(-1)!)) { databases.add(kind); break; }
  for (const port of allPorts) {
    const kind = DATABASE_PORTS[port];
    if (kind && !(kind === "mysql" && databases.has("mariadb"))) databases.add(kind);
  }

  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...record(json.containerEnv), ...record(json.remoteEnv) })) {
    // ${localEnv:…} and the like are from the person's own computer.
    if (/^[A-Za-z_]\w*$/.test(name) && typeof value === "string" && !value.includes("${")) env[name] = value;
  }

  const inRoom = (value: unknown) => commandsOf(value).map((command) => command.replaceAll(/\$\{containerWorkspaceFolder\}|\/workspaces\/[^/\s"']+/g, "."));
  return {
    name: typeof json.name === "string" && json.name.trim() ? json.name.trim().slice(0, 60) : null,
    install: [json.onCreateCommand, json.updateContentCommand, json.postCreateCommand].flatMap(inRoom),
    attach: inRoom(json.postAttachCommand).join(" && ") || null,
    start: inRoom(json.postStartCommand).join(" && ") || null,
    ports: [...new Set(forwarded.filter((port) => port >= 1 && port <= 65535 && !(port in DATABASE_PORTS)))],
    env,
    tools: [...tools.values()].slice(0, 20),
    databases: [...databases],
    notes: [...new Set(notes)],
  };
}

/** One of its install commands, less what the room does itself (`plain`) and what it can't. What's cut for rights is said in `left`. */
function trimmed(command: string, plain: boolean, left: string[]): string | null {
  // Taking a piece out of the middle of a quoted script would break it, so that's all or nothing.
  const parts = /["']/.test(command) ? [command] : command.split(/\s*&&\s*/);
  const kept = parts.filter((part) => {
    if (PRIVILEGED.test(part)) left.push(part);
    return part && !PRIVILEGED.test(part) && !(plain && PLAIN_INSTALL.test(part));
  });
  if (kept.every((part) => /^cd\s/.test(part))) return null;
  const line = kept.join(" && ");
  // In brackets, so that going somewhere else is only for this command.
  return /^cd\s|&& cd\s/.test(line) ? `(${line})` : line;
}

/** Over what the project's files suggest: the devcontainer's versions, what else it installs, its port, its databases. */
export function withDevcontainer(found: RoomConfig, container: Devcontainer): { config: RoomConfig; notes: string[] } {
  const notes = [...container.notes];
  // Installing the packages is known already, in the way a room does it (a .venv for Python). Only what it does besides is added.
  const left: string[] = [];
  const extra = container.install.map((command) => trimmed(command, Boolean(found.install), left)).filter((command) => command !== null);
  if (extra.length > 0 && found.installed === ".venv") extra.unshift(". .venv/bin/activate");
  const install = [found.install, ...extra].filter(Boolean).join(" && ");
  // A known framework's command is one that works in a room: from its .venv or its bundle, and where the preview can reach it.
  const attach = container.attach && !PRIVILEGED.test(container.attach) ? container.attach : null;
  const start = container.start && !PRIVILEGED.test(container.start) ? container.start : null;
  const dev = found.dev ?? attach ?? start;
  if (container.start && container.start !== dev) {
    if (PRIVILEGED.test(container.start)) left.push(container.start);
    else notes.push(`Not run here: "${container.start.slice(0, 120)}", which the project runs each time it opens.`);
  }
  if (left.length > 0) notes.push(`Left out, as it needs administrator rights: "${left.join('", "').slice(0, 200)}". Add what it installs under Tools instead.`);
  // A port of its own list, unless the app's known one is on it.
  const port = found.port && (container.ports.length === 0 || container.ports.includes(found.port)) ? found.port : (container.ports[0] ?? found.port);
  const env = Object.entries(container.env).map(([name, value]) => `export ${name}=${quote(value)}; `).join("");
  const tools = [...container.tools, ...(found.tools ?? []).filter((tool) => !container.tools.some((other) => other.split("=")[0] === tool.split("=")[0]))];
  const databases = [...new Set([...(found.databases ?? []), ...container.databases])];
  if (container.databases.length > 0) notes.push("Its databases are the room's own, with their addresses in variables such as POSTGRES_URL. Point the app at those.");
  // room.json's own limit is 1,000 characters a command; the variables are what can go.
  const fits = (command: string | null | undefined) => (command ? (`${env}${command}`.length <= 1000 ? `${env}${command}` : command.slice(0, 1000)) : undefined);
  const config: RoomConfig = {
    ...(install && { install: fits(install), ...(found.installed && { installed: found.installed }) }),
    ...(dev && { dev: fits(dev) }),
    ...(port && { port }),
    ...(tools.length > 0 && { tools }),
    ...(databases.length > 0 && { databases }),
  };
  return { config, notes };
}
