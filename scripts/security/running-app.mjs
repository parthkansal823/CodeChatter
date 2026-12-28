// Security checks on the app while it runs (`pnpm dev` first): `pnpm security:app`, or one of them: `pnpm security:app api`.
//   api    Schemathesis makes up requests from the public REST API's own description, looking for crashes, answers that don't match it, and ways in
//          without a token. An API of its own on :4044, a throwaway room and token. SEED=… (it prints its own) sends the same requests again.
//   web    OWASP ZAP opens every page, signed out and signed in, and looks for missing headers, cookies without their flags, leaks and other known
//          mistakes. It only looks.
//   attack OWASP ZAP tries injections (SQL, scripts, paths, commands, templates, headers, addresses) in what the API takes from people: an API of its
//          own, a throwaway room.
//   load   k6: many people at once, and what they did counted afterwards (load.js)
// Each tool runs in its own container. Run it from the repository's root with .env: node --env-file=.env scripts/security/running-app.mjs
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { APP } from "./accepted.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const IMAGE = {
  schemathesis: "schemathesis/schemathesis@sha256:99257264f68626e01d55a07478fc8a58f4f6a4a09d1899c1ddc5a98fb3239ba4", // 4.36.5
  zap: "ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c", // 2.17.1
  k6: "grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e", // 2.4.0
};
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4044;
const OWN = `http://127.0.0.1:${PORT}`;
// Docker Desktop's containers reach this computer by a name of its own; on Linux they can share its network.
const linux = process.platform === "linux";
const NETWORK = linux ? ["--network", "host"] : [];
const fromContainer = (url) => (linux ? url : url.replace(/\/\/(?:localhost|127\.0\.0\.1)/, "//host.docker.internal"));

function docker(args) {
  return new Promise((done, fail) => {
    const child = spawn("docker", ["run", "--rm", "--quiet", ...NETWORK, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("error", fail);
    child.on("close", (code) => done({ code, out }));
  });
}

async function signIn(base) {
  const response = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  const ask = async (method, path, body) => {
    const answer = await fetch(`${base}/api${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  return Object.assign(ask, { cookie });
}

/** An API of this check's own, from the dev watcher's dist, without the limits that would answer instead of the code behind them. */
async function ownApi() {
  let log = "";
  const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
    cwd: join(root, "apps/api"),
    env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "error", NODE_ENV: "test", AGENT_RATE_LIMIT: "1000000", API_RATE_LIMIT: "0", API_ADDRESS_RATE_LIMIT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (log = (log + chunk).slice(-200_000)));
  for (let tries = 0; tries < 120; tries += 1) {
    if (child.exitCode !== null) throw new Error(`The API stopped: ${log.slice(-800)}`);
    if (await fetch(`${OWN}/api/healthz`).then((answer) => answer.ok, () => false)) return { stop: () => child.kill(), log: () => log };
    await sleep(500);
  }
  child.kill();
  throw new Error("The API didn't start.");
}

/** Something done against an API of its own, in a room made for it, with a token for that room. What the API logged as broken counts as failing. */
async function inThrowawayRoom(work) {
  const server = await ownApi();
  let app;
  let room;
  let agent;
  try {
    app = await signIn(OWN);
    room = (await app("POST", "/rooms", { name: "Made-up requests", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).id;
    const made = await app("POST", "/me/agents", { name: "Security check", access: "run", rooms: [room], days: 7 });
    agent = made.agent.id;
    const { ok, report } = await work({ app, room, token: made.token });
    const broke = [...new Set(server.log().split("\n").filter((line) => /"level":(?:50|60)|Error:/.test(line)).map((line) => line.replace(/^.*?(?=\w*Error:)/, "")))];
    return { ok: ok && broke.length === 0, report: report.replaceAll(made.token, "[token]").replaceAll(app.cookie, "[cookie]") + (broke.length ? `\nIn the API's log:\n${broke.slice(0, 10).join("\n")}` : "") };
  } finally {
    if (agent) await app("DELETE", `/me/agents/${agent}`).catch(() => {});
    if (room) await app("DELETE", `/rooms/${room}`).catch(() => {});
    server.stop();
  }
}

const api = () =>
  inThrowawayRoom(async ({ room, token }) => {
    const { code, out } = await docker([
      "-v", `${join(root, "scripts/security")}:/config:ro`, "-e", `ROOM=${room}`, "-e", `TOKEN=${token}`, "-e", "NO_COLOR=1",
      IMAGE.schemathesis, "--config-file", "/config/schemathesis.toml", "run", fromContainer(`${OWN}/api/v1/openapi.json`), "--url", fromContainer(`${OWN}/api/v1`),
      ...(process.env.SEED ? ["--seed", process.env.SEED] : []),
    ]);
    return { ok: code === 0, report: out };
  });

const RISK = ["for information", "low", "medium", "high"];

/** ZAP, sending these requests and then doing these jobs. What it found and we haven't accepted (accepted.mjs) fails. */
async function zap(origin, requests, jobs) {
  const folder = mkdtempSync(join(tmpdir(), "cc-zap-"));
  chmodSync(folder, 0o777); // the container's user isn't ours on Linux
  try {
    const plan = {
      env: { contexts: [{ name: "app", urls: [fromContainer(origin)] }], parameters: { failOnError: false, failOnWarning: false, progressToStdout: true } },
      jobs: [
        { type: "passiveScan-config", parameters: { maxAlertsPerRule: 0, scanOnlyInScope: true } },
        { type: "requestor", requests: requests.map(({ path, ...rest }) => ({ url: fromContainer(`${origin}${path}`), ...rest })) },
        { type: "passiveScan-wait", parameters: { maxDuration: 2 } },
        ...jobs,
        { type: "report", parameters: { template: "traditional-json", reportDir: "/zap/wrk", reportFile: "report.json" } },
      ],
    };
    writeFileSync(join(folder, "plan.yaml"), JSON.stringify(plan)); // JSON is YAML too
    // ZAP opens a proxy of its own even so. Its usual port is 8080, which is the app's where they share a network.
    const { out } = await docker(["-v", `${folder}:/zap/wrk:rw`, IMAGE.zap, "zap.sh", "-host", "127.0.0.1", "-port", "18099", "-cmd", "-silent", "-autorun", "/zap/wrk/plan.yaml"]);
    let found;
    try {
      found = JSON.parse(readFileSync(join(folder, "report.json"), "utf8"));
    } catch {
      throw new Error(`ZAP wrote no report: ${out.slice(-2500)}`);
    }
    const wrong = out.split("\n").filter((line) => /requestor.*(?:unexpected|error)|expected.*received|Job.*(?:error|fail)/i.test(line));
    const alerts = found.site.flatMap((site) => site.alerts).flatMap(({ pluginid, name, riskcode, instances }) => instances.map((each) => ({ rule: pluginid, name, risk: Number(riskcode), at: `${each.method} ${new URL(each.uri).pathname}`, what: [each.param, each.attack, each.evidence, each.otherinfo].filter(Boolean).join(" | ") })));
    const accepted = (alert) => APP.find((one) => one.rule === alert.rule && (!one.at || one.at.test(alert.at)) && (!one.what || one.what.test(alert.what)));
    const left = alerts.filter((alert) => alert.risk > 0 && !accepted(alert));
    const lines = [...new Map(left.map((alert) => [`${alert.rule} ${alert.at} ${alert.what}`, alert])).values()].map(({ rule, name, risk, at, what }) => `${RISK[risk]}  ${name} (${rule})  ${at}  ${what.replace(/\s+/g, " ").slice(0, 160)}`);
    return { ok: left.length === 0 && wrong.length === 0, report: [`${requests.length} requests, ${alerts.length} notes, ${left.length} of them not accepted`, ...wrong.slice(0, 15), ...lines.slice(0, 60)].join("\n") };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Every page, and what a browser asks for with it: signed out, then signed in. */
async function web() {
  const { cookie } = await signIn(ORIGIN);
  const out = ["/", "/sign-in", "/sign-up", "/forgot-password", "/reset-password?token=none", "/two-factor", "/join-organisation", "/interview/none", "/p/TEAM22/none/none", "/not-a-page", "/manifest.webmanifest", "/sw.js", "/cc.mjs", "/api/healthz", "/api/meta", "/api/auth/get-session", "/api/me", "/api/v1/openapi.json"];
  const inside = ["/dashboard", "/explore", "/new", "/orgs/new", "/interviews", "/admin", "/settings", "/settings/account", "/settings/agents", "/settings/ai", "/settings/audit", "/settings/export", "/settings/members", "/settings/policies", "/settings/preferences", "/settings/sso", "/settings/usage", "/settings/webhooks", "/rooms/E2ETST", "/api/me", "/api/rooms", "/api/rooms/E2ETST", "/api/rooms/E2ETST/messages", "/api/me/notifications", "/api/me/agents", "/api/auth/get-session"];
  // The dev server compiles a page the first time it's asked for, which can take longer than ZAP waits.
  for (const path of [...out, ...inside]) await fetch(`${ORIGIN}${path}`, { headers: { cookie }, redirect: "manual", signal: AbortSignal.timeout(280_000) }).then((page) => page.arrayBuffer(), () => {});
  return zap(ORIGIN, [...out.map((path) => ({ path, name: `out ${path}`, method: "GET" })), ...inside.map((path) => ({ path, name: `in ${path}`, method: "GET", headers: [`Cookie: ${cookie}`] }))], []);
}

/** ZAP's rules that try something, by number. The rest look for other people's software (old frameworks, SOAP, .htaccess). */
const ATTACKS = [6, 7, 20019, 30001, 30002, 40003, 40008, 40009, 40012, 40014, 40018, 40022, 90019, 90020, 90021, 90023, 90035];

const attack = () =>
  inThrowawayRoom(async ({ app, room, token }) => {
    const own = [`Cookie: ${app.cookie}`, `Origin: ${ORIGIN}`];
    const agents = [`Authorization: Bearer ${token}`];
    const get = (path, headers = own) => ({ path, name: `GET ${path}`, method: "GET", headers });
    const send = (method, path, body, headers = own) => ({ path, name: `${method} ${path}`, method, headers: [...headers, "Content-Type: application/json"], data: JSON.stringify(body) });
    return zap(OWN, [
      send("POST", `/api/v1/rooms/${room}/files/change`, { write: [{ path: "src/notes.txt", content: "hello" }] }, agents),
      send("POST", `/api/v1/rooms/${room}/files/read`, { paths: ["src/notes.txt"] }, agents),
      send("POST", `/api/v1/rooms/${room}/messages`, { text: "hello" }, agents),
      send("POST", `/api/v1/rooms/${room}/pipelines/runs`, { pipeline: "check" }, agents),
      send("POST", "/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: { room, path: "src/notes.txt" } } }, [...agents, "Accept: application/json, text/event-stream"]),
      get(`/api/v1/rooms/${room}/file?path=src/notes.txt`, agents),
      get(`/api/v1/rooms/${room}/messages?count=5`, agents),
      get(`/api/rooms/${room}`),
      get(`/api/rooms/${room}/messages/search?q=hello`),
      get("/api/rooms/explore?q=team"),
      get("/api/me/notifications?before=2026-01-01T00:00:00Z"),
      get("/api/sso/for?domain=example.com", []),
      send("PATCH", `/api/rooms/${room}`, { name: "Made-up requests", description: "x" }),
      send("POST", "/api/rooms/join", { code: room }),
    ], [
      { type: "activeScan", parameters: { context: "app", maxRuleDurationInMins: 1, maxScanDurationInMins: 5, threadPerHost: 8, maxAlertsPerRule: 5, addQueryParam: false }, policyDefinition: { defaultStrength: "low", defaultThreshold: "off", rules: ATTACKS.map((id) => ({ id, strength: "low", threshold: "medium" })) } },
      { type: "passiveScan-wait", parameters: { maxDuration: 1 } },
    ]);
  });

/** k6 (load.js), then what's really there: every message once, a count nobody wrote over, and no limit passed by asking twice at once. */
const load = () =>
  inThrowawayRoom(async ({ app, room, token }) => {
    const mark = `load-${Date.now()}`;
    const agent = async (path, body) => (await fetch(`${OWN}/api/v1/rooms/${room}/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    await agent("files/change", { write: [{ path: "count.txt", content: "0" }] });
    try {
      const { code, out } = await docker([
        "-v", `${join(root, "scripts/security")}:/scripts:ro`, "-e", `API=${fromContainer(OWN)}`, "-e", `ROOM=${room}`, "-e", `COOKIE=${app.cookie}`, "-e", `TOKEN=${token}`, "-e", `ORIGIN=${ORIGIN}`, "-e", `MARK=${mark}`,
        IMAGE.k6, "run", "--quiet", "--no-usage-report", "/scripts/load.js",
      ]);
      const summary = JSON.parse(/^K6 (.+)$/m.exec(out)?.[1] ?? "null");
      if (!summary) throw new Error(`k6 gave no summary: ${out.slice(-2000)}`);
      const messages = [];
      // Newest first, a page at a time.
      for (let page = await app("GET", `/rooms/${room}/messages?limit=100`); page.length; page = await app("GET", `/rooms/${room}/messages?limit=100&before=${page.at(-1).id}`)) messages.push(...page);
      const said = messages.map((each) => each.body).filter((text) => text.includes(mark));
      const count = (await agent("files/read", { paths: ["count.txt"] })).files[0].content;
      const agents = await app("GET", "/me/agents");
      const variables = await app("GET", `/rooms/${room}/automations/variables`);
      const triggers = await app("GET", `/rooms/${room}/automations/triggers`);
      const facts = [
        ["every message is there, once", said.length === 200 && new Set(said).size === 200, `${said.length} of 200, ${new Set(said).size} different`],
        ["no count was written over", count === "40", `${count} of 40`],
        ["nobody has more agents than they may", agents.length <= 20 && agents.some((each) => each.name === mark), `${agents.length} of at most 20`],
        ["every variable was kept", variables.length === 30, `${variables.length} of 30`],
        ["a flow is turned on once", triggers.length === 1, `${triggers.length} times`],
      ];
      const reads = summary.reads;
      return {
        ok: code === 0 && facts.every(([, ok]) => ok),
        report: [`${summary.requests} requests. Reading, 40 people at once: half within ${reads.middle} ms, 95% within ${reads.p95} ms, the slowest ${reads.slowest} ms. ${summary.done} changes done, ${summary.refused} refused, ${summary.broke} broken.`, ...facts.map(([name, ok, detail]) => `${ok ? "yes" : "NO "}  ${name} (${detail})`), ...out.split("\n").filter((line) => /level=error|thresholds/.test(line)).slice(0, 10)].join("\n"),
      };
    } finally {
      for (const each of await app("GET", "/me/agents")) if (each.name.startsWith("load-")) await app("DELETE", `/me/agents/${each.id}`).catch(() => {});
    }
  });

const CHECKS = { api, web, attack, load };
const chosen = process.argv.slice(2);
const names = chosen.length ? chosen : Object.keys(CHECKS);
let failed = 0;
for (const name of names) {
  if (!(name in CHECKS)) throw new Error(`There's no check called ${name}. There are: ${Object.keys(CHECKS).join(", ")}.`);
  const { ok, report } = await CHECKS[name]().catch((error) => ({ ok: false, report: String(error.stack ?? error) }));
  if (!ok) failed += 1;
  // On GitHub, what failed goes on the run's page too: its log is only for people who are signed in.
  if (!ok && process.env.GITHUB_ACTIONS) console.log(`::error title=Security check: ${name}::${report.trim().slice(-6000).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}\n${report.trim().split("\n").map((line) => `  ${line}`).join("\n")}`);
}
process.exit(failed ? 1 : 0);
