/** Asking the AI how a room's app starts: which of its files to send, and the settings read out of the answer. Nothing it says is saved or run until someone has looked at it. */
import { DATABASE_KINDS, RoomConfig, RoomTool, type AiChatInput, type DatabaseKind } from "@codechatter/contracts";

const FILES = 6;
const FILE_CHARS = 8_000;
const PATHS = 300;

/** What says how a project starts, the most telling first. */
const TELLING = [
  /^readme(\.\w+)?$/i,
  /^(package\.json|pyproject\.toml|requirements\.txt|go\.mod|cargo\.toml|gemfile|composer\.json|mix\.exs|build\.gradle(\.kts)?|pom\.xml|deno\.jsonc?|build\.zig|dub\.json|shard\.yml|project\.clj|deps\.edn|build\.sbt|stack\.yaml|dune-project|pubspec\.yaml|package\.swift|cmakelists\.txt|.+\.(csproj|fsproj|cabal|nimble|gemspec|rockspec))$/i,
  /^(makefile|justfile|procfile|taskfile\.ya?ml|dockerfile|containerfile|(docker-)?compose\.ya?ml|devcontainer\.json)$/i,
  /^(main|app|server|index|manage|start|run)\.\w+$/i,
];
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const depth = (path: string) => path.split("/").length;
/** Where secrets are kept: its name may go, never what's in it. */
const PRIVATE = /(^|\/)(\.env[^/]*|\.npmrc|\.pypirc|\.netrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx)|[^/]*(secret|credential)[^/]*)$/i;

/** The files worth reading, and the names of the rest, those nearest the top first. */
export function setupContext(paths: readonly string[], read: (path: string) => string): AiChatInput["context"] {
  const byDepth = [...paths].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  const rank = (path: string) => TELLING.findIndex((pattern) => pattern.test(nameOf(path)));
  const chosen = byDepth
    .filter((path) => rank(path) >= 0 && !PRIVATE.test(path))
    .sort((a, b) => depth(a) - depth(b) || rank(a) - rank(b))
    .slice(0, FILES);
  return { runOutput: false, paths: byDepth.slice(0, PATHS), extraFiles: chosen.map((path) => ({ path, text: read(path).slice(0, FILE_CHARS) })) };
}

export type AiSetup = { config: Pick<RoomConfig, "dev" | "install" | "installed" | "port" | "tools" | "databases">; why: string };

/** The settings in an answer, each kept only if room.json could hold it; null when there's no start command to offer. */
export function setupFrom(answer: string): AiSetup | null {
  const from = answer.indexOf("{");
  const to = answer.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  let said: Record<string, unknown>;
  try {
    said = JSON.parse(answer.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const command = (key: "dev" | "install" | "installed") => {
    const value = RoomConfig.shape[key].safeParse(said[key]);
    // One line: it goes in a one-line box, where the rest of a longer one would be hidden from whoever checks it.
    return value.success && value.data && !/[\r\n]/.test(value.data) ? value.data : undefined;
  };
  const dev = command("dev");
  if (!dev) return null;
  const port = RoomConfig.shape.port.safeParse(said.port);
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const tools = list(said.tools).flatMap((tool) => {
    const parsed = RoomTool.safeParse(tool);
    return parsed.success ? [parsed.data] : [];
  });
  const databases = list(said.databases).filter((kind): kind is DatabaseKind => (DATABASE_KINDS as readonly unknown[]).includes(kind));
  const install = command("install");
  const installed = command("installed");
  return {
    config: {
      dev,
      ...(install && { install }),
      ...(install && installed && { installed }),
      ...(port.success && port.data && { port: port.data }),
      ...(tools.length > 0 && { tools: [...new Set(tools)].slice(0, 10) }),
      ...(databases.length > 0 && { databases: [...new Set(databases)] }),
    },
    why: typeof said.why === "string" ? said.why.replace(/\s+/g, " ").trim().slice(0, 300) : "",
  };
}
