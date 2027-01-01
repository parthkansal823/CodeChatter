#!/usr/bin/env node
/**
 * Run the end-to-end suites one after another against the running dev stack: what CI's
 * "End-to-end" workflow runs (.github/workflows/e2e.yml), and the same here.
 *   node scripts/e2e-ci.mjs              every suite
 *   node scripts/e2e-ci.mjs git files    only these
 *   node scripts/e2e-ci.mjs --list       their names
 *   node scripts/e2e-ci.mjs --part=2/3   the second of three parts, for CI's three machines
 *
 * Only suites that work on the base sandbox image, with no paid AI key and without real
 * GitHub (which allows 60 requests an hour without a token). Each suite's output goes to
 * e2e-logs/<name>.log; browser suites get one retry, since a slower machine can miss a
 * time limit. On GitHub each failure becomes an annotation, with what the servers
 * warned of meanwhile, and the table goes on the run's page.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const LOGS = join(ROOT, "e2e-logs");
const LIMIT_MINUTES = 12;

const service = (cwd, names) => names.map(([name, file]) => ({ name, cwd, file: `test/${file}.e2e.mjs`, browser: false }));
const SUITES = [
  ...service("apps/runner", [
    ["runner", "runner"],
    ["many-files", "many-files"],
    // On a Docker without gVisor, only that a missing runtime starts nothing.
    ["runtime", "runtime"],
    ["disk-limit", "disk-limit"],
    ["sandbox-size-runner", "size"],
    // Without ANDROID_LICENCE it stops before the licence is accepted, and builds nothing: accepting it is for a person.
    ["android-runner", "android"],
    ["react-native", "react-native"],
    ["flutter-runner", "flutter"],
    ["judge", "judge"],
    ["judge-isolated", "judge-isolated"],
    ["when-broke-runner", "when-broke"],
    ["isolation", "isolation"],
    ["preview-doors", "preview-doors"],
    ["slow-reader", "slow-reader"],
    ["look-only", "look-only"],
    ["network", "network"],
    ["sandbox-binary-files", "blobs"],
    ["sandbox-git-runner", "git"],
    ["debug-runner", "debug"],
    ["debug-node-runner", "debug-node"],
    ["dev-runner", "dev"],
    ["analysis-runner", "analysis"],
    ["mcp-runner", "mcp"],
    // These three, and automation-agent, put their own model on Ollama's port: AI_PROVIDER=ollama, and Ollama itself not running.
    ["werk-runner", "werk"],
    ["evals-text", "evals-text"],
    ["meaning-runner", "meaning"],
    ["data-summary-runner", "data-summary"],
    ["flow-runner", "flow"],
    ["pipelines-runner", "pipelines"],
    ["pipeline-starts", "pipeline-starts"],
    ["automations-runner", "automations"],
    ["automation-hooks", "automation-hooks"],
    ["automation-schedules", "automation-schedules"],
    ["automation-events", "automation-events"],
    ["automation-error-flow", "automation-error-flow"],
    ["automation-subflows", "automation-subflows"],
    ["automation-wait", "automation-wait"],
    ["automation-activity", "automation-activity"],
    ["automation-codechatter", "automation-codechatter"],
    ["automation-connections", "automation-connections"],
    ["automation-polling", "automation-polling"],
    ["automation-internet", "automation-internet"],
    ["automation-files", "automation-files"],
    ["automation-run-from", "automation-run-from"],
    ["automation-variables", "automation-variables"],
    ["automation-run-data", "automation-run-data"],
    ["automation-insights", "automation-insights"],
    ["automation-kept", "automation-kept"],
    ["automation-notes", "automation-notes"],
    ["automation-tables-runner", "automation-tables"],
    ["automation-agent-runner", "automation-agent"],
    ["lighthouse-runner", "lighthouse"],
  ]),
  // All five databases' images are gigabytes to fetch: only when they're named, as on CI's gVisor machine.
  ...service("apps/runner", [["databases-runner", "databases"], ["table-previews", "table-previews"]]).map((suite) => ({ ...suite, onlyNamed: true })),
  ...service("apps/collab", [
    ["collab", "collab"],
    ["collab-replicas", "replicas"],
    ["checkpoints", "checkpoints"],
    ["odd-messages", "odd-messages"],
    ["line-story-rules", "line-story"],
    ["notes-access", "notes-access"],
    ["interview-rules", "interviews"],
    ["room-people-access", "room-people"],
    ["room-owners-access", "room-owners"],
    ["leaving-access", "leaving"],
    ["policies-access", "policies"],
    ["interview-papers", "interview-papers"],
    ["interview-scorecards-rules", "interview-scorecards"],
    ["interview-recording-rules", "interview-recording"],
  ]),
  ...service("apps/api", [
    ["api-binary-files", "blobs"],
    ["api-automation-starts", "automation-starts"],
    ["unused-files", "unused-files"],
    ["account-data-rules", "account-data"],
    ["api-audit", "audit"],
    ["agents-rules", "agents"],
    ["public-api", "public-api"],
    ["public-api-files", "public-api-files"],
    ["retention", "retention"],
    ["room-use", "room-use"],
    ["demo", "demo"],
    ["ai-budget", "ai-budget"],
    ["api-sandbox-hours", "sandbox-hours"],
    ["api-org-ai", "org-ai"],
    ["api-sso", "sso"],
    ["api-scim", "scim"],
    ["join-by-domain", "join-by-domain"],
    ["api-secret-shield", "secret-shield"],
    ["api-ai-tricks", "ai-tricks"],
    ["api-security-events", "security-events"],
    ["api-vault", "vault"],
    ["api-org-export", "org-export"],
    ["api-webhooks", "webhooks-out"],
    ["api-notifications", "notifications"],
    ["api-chat-unread", "chat-unread"],
    ["person-status", "person-status"],
    ["api-source-control", "source-control"],
    ["api-repo-binaries", "repo-binaries"],
    ["api-interview-ai-review", "interview-ai-review"],
    ["api-interview-access", "interview-access"],
    ["api-assessment-reminders", "assessment-reminders"],
    ["api-admin", "admin"],
    ["api-prompts", "prompts"],
    ["api-route-access", "route-access"],
    ["api-room-rights", "room-rights"],
    ["api-published", "published"],
    ["api-mock-server", "mock-server"],
    ["api-app-links", "app-links"],
    ["api-limits", "api-limits"],
    ["api-floods", "floods"],
    ["api-wrong-passwords", "wrong-passwords"],
    ["api-preview-paths", "preview-paths"],
    ["api-signed-out", "signed-out"],
    ["api-run-lost", "run-lost"],
    ["api-studio-live-rules", "api-studio-live"],
    ["api-upgrades", "upgrades"],
    ["api-ai-gateway", "gateway"],
    ["api-ai-traces", "traces"],
  ]),
  ...[
    "new-room",
    "editor",
    "files",
    "binary-files",
    "repo-pictures",
    "deleted-files",
    "sandbox-git",
    "sandbox-size",
    "android",
    "interviews",
    "interview-modes",
    "interview-scorecards",
    "interview-ai-batch",
    "org-members",
    "org-rules",
    "policies",
    "usage",
    "org-export",
    "account-security",
    "sso",
    "account-data",
    "sign-out-device",
    "before-scripts",
    "room-disk",
    "analysis",
    "prompts",
    "evals",
    "ask-codebase",
    "explain-data",
    "ai-summary-chat",
    "ai-agent",
    "ai-diagram",
    "ai-setup",
    "ask-command",
    "file-icons",
    "traces",
    "mcp",
    "werk",
    "secret-shield",
    "ai-tricks",
    "ai-templates",
    "meaning-search",
    "security",
    "agents",
    "page-errors",
    "flow",
    "api-studio",
    "api-studio-cookies",
    "api-studio-import",
    "api-studio-live",
    "api-studio-oauth",
    "api-studio-mock",
    "task-board",
    "docs",
    "docs-blocks",
    "docs-live-blocks",
    "print",
    "maths",
    "published",
    "code-tours",
    "preferences",
    "two-factor-replay",
    "admin",
    "pipelines",
    "automations",
    "automation-versions",
    "automation-tables",
    "automation-n8n-import",
    "automation-agent",
    "a11y",
    "interview-recording",
    "csp",
    "history",
    "when-broke",
    "when-broke-click",
    "line-story",
    "secret-warnings",
    "code-comments",
    "notes",
    "notifications",
    "public-rooms",
    "present",
    "room-people",
    "status",
    "chat-unread",
    "room-members",
    "room-owners",
    "search",
    "shortcuts",
    "keys",
    "mermaid",
    "markdown-mermaid",
    "diagrams",
    "canvas",
    "canvas-groups",
    "canvas-styles",
    "design-to-code",
    "preview",
    "room-browser",
    "room-welcome",
    "themes",
    "navigation-stability",
    "account-settings",
    "outline",
    "snippets",
    "problems",
    "secret-scan",
    "grid",
    "launch",
    "tasks",
    "format",
    "sqlite",
    "duckdb",
    "debugger",
    "npm-scripts",
    "notebook",
  ].map((name) => ({ name, cwd: "apps/web", file: `test/${name}.e2e.mjs`, browser: true })),
];

// A name is also its log's: two the same would share one, and be run together by name.
if (new Set(SUITES.map((suite) => suite.name)).size !== SUITES.length) throw new Error("Two suites have the same name");

const args = process.argv.slice(2);
const partArg = args.find((arg) => arg.startsWith("--part="));
const names = args.filter((arg) => arg !== partArg && arg !== "--list");
const [part, parts] = (/^--part=(\d+)\/(\d+)$/.exec(partArg ?? "--part=1/1") ?? []).slice(1).map(Number);
if (!parts || !part || part > parts) {
  console.error(`${partArg} isn't a part: --part=2/3 is the second of three`);
  process.exit(2);
}
const unknown = names.filter((name) => !SUITES.some((suite) => suite.name === name));
if (unknown.length) {
  console.error(`No such suite: ${unknown.join(", ")} (--list names them)`);
  process.exit(2);
}
// Dealt out one by one, so the slow ones, which sit together in the list, end up apart.
const chosen = SUITES.filter((suite) => (names.length ? names.includes(suite.name) : !suite.onlyNamed || args.includes("--list"))).filter((_, index) => index % parts === part - 1);
if (args.includes("--list")) {
  for (const suite of chosen) console.log(suite.name);
  process.exit(0);
}
mkdirSync(LOGS, { recursive: true });

const onGitHub = process.env.GITHUB_ACTIONS === "true";
/** An annotation's text, escaped as GitHub's workflow commands want it. */
const escapeCommand = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const clock = (ms) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

/**
 * Forget recent sign-ins and requests in the dev stack's Valkey. The limits (10 sign-ins a minute
 * per address, and the API's requests a minute per person) stay as they are, and tests check them;
 * but suites run back to back would hit them together, so each one starts with a clean count.
 */
function forgetRequests() {
  const script = `for pattern in 'ba:*|/sign-in/email' 'api:person:*' 'api:address:*'; do valkey-cli --scan --pattern "$pattern"; done | while read -r key; do valkey-cli del "$key" > /dev/null; done`;
  spawnSync("docker", ["compose", "-f", "infra/compose.dev.yaml", "exec", "-T", "valkey", "sh", "-c", script], { cwd: ROOT, stdio: "ignore" });
}

/** What a suite that stopped halfway says of it: the error, what it was waiting for and where, not the braces and the Node.js version that come last. */
function whyItStopped(output) {
  const lines = output.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((line) => line.trim()).filter(Boolean);
  const at = lines.findLastIndex((line) => /^(?:Uncaught |\[?cause\]?: )?[\w.]*(?:Error|Exception)\b.*:/.test(line));
  if (at === -1) return lines.slice(-3).join(" | ").slice(0, 400);
  const where = lines.slice(at).find((line) => /^at .*\/test\//.test(line));
  return [...lines.slice(at, at + 4).filter((line) => !/^(?:at |Node\.js v)/.test(line)), ...(where ? [where.replace(/file:\/\/\S*\/(apps|scripts)\//, "$1/")] : [])].join(" | ").slice(0, 600);
}

/** What the dev servers print on GitHub (e2e.yml), and the warnings and errors they've added to it since it was this long: often why a suite failed. */
const SERVERS = join(ROOT, "e2e-dev.log");
const serversSoFar = () => (existsSync(SERVERS) ? statSync(SERVERS).size : 0);
function serversSaid(since) {
  if (!existsSync(SERVERS)) return [];
  const lines = readFileSync(SERVERS).subarray(since).toString("utf8").replace(/\x1b\[[0-9;]*m/g, "").split("\n");
  return [...new Set(lines.filter((line) => /\] (?:warn|error): |\bERROR\b/.test(line)).map((line) => line.trim().slice(0, 400)))].slice(-6);
}

/** One attempt: its output goes to the suite's log, and comes back to read its results. */
function attempt(suite, number) {
  forgetRequests();
  const started = Date.now();
  const log = createWriteStream(join(LOGS, `${suite.name}.log`), { flags: number === 1 ? "w" : "a" });
  if (number > 1) log.write(`\n--- attempt ${number} ---\n`);
  const child = spawn(process.execPath, [...(suite.browser ? [] : ["--env-file-if-exists=../../.env"]), suite.file], {
    cwd: join(ROOT, suite.cwd),
    env: { ...process.env, SHOT_DIR: LOGS, FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const keep = (chunk) => {
    output += chunk.toString("utf8");
    log.write(chunk);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, LIMIT_MINUTES * 60_000);
  return new Promise((done) => {
    const finish = (code) => {
      clearTimeout(timer);
      log.end();
      const failures = output.split("\n").filter((line) => line.startsWith("FAIL"));
      if (timedOut) failures.push(`FAIL  the suite took over ${LIMIT_MINUTES} minutes and was stopped`);
      else if (code !== 0 && failures.length === 0) failures.push(`FAIL  exited with code ${code}: ${whyItStopped(output)}`);
      done({ passed: code === 0 && !timedOut, failures, tally: /(\d+)\/(\d+) passed/.exec(output)?.[0] ?? "", ms: Date.now() - started });
    };
    child.on("error", (error) => {
      output += `\n${error.message}`;
      finish(1);
    });
    child.on("close", (code) => finish(code ?? 1));
  });
}

const rows = [];
for (const suite of chosen) {
  const before = serversSoFar();
  let result = await attempt(suite, 1);
  let note = "";
  if (!result.passed && suite.browser) {
    const first = result.failures;
    console.log(`again  ${suite.name}: ${first[0] ?? "failed"}`);
    result = await attempt(suite, 2);
    if (result.passed) note = `passed on the second try; first: ${first[0]?.slice(0, 500) ?? "failed"}`;
  }
  console.log(`${result.passed ? "PASS" : "FAIL"}  ${suite.name}  ${result.tally}  (${clock(result.ms)})${note ? `  ${note}` : ""}`);
  for (const failure of result.failures.slice(0, result.passed ? 0 : 10)) {
    console.log(`        ${failure}`);
    if (onGitHub) console.log(`::error title=E2E ${suite.name}::${escapeCommand(failure)}`);
  }
  if (onGitHub && (note || !result.passed)) for (const line of serversSaid(before)) console.log(`::warning title=E2E ${suite.name}, the servers::${escapeCommand(line)}`);
  if (onGitHub && note) console.log(`::warning title=E2E ${suite.name}::${escapeCommand(note)}`);
  rows.push({ suite, ...result, note });
}

const passed = rows.filter((row) => row.passed).length;
console.log(`\n${passed}/${rows.length} suites passed`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const table = rows.map((row) => `| ${row.passed ? "✅" : "❌"} | ${row.suite.name} | ${row.tally} | ${clock(row.ms)} | ${row.note || (row.passed ? "" : (row.failures[0] ?? "").replaceAll("|", "\\|").slice(0, 160))} |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### End-to-end: ${passed}/${rows.length} suites passed`, "", "| | Suite | Checks | Time | Note |", "|---|---|---|---|---|", ...table, ""].join("\n"));
}
process.exit(passed === rows.length ? 0 : 1);
