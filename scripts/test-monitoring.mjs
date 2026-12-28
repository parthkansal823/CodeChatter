// Checks the monitoring (docs/metrics.md) with the real programs in throwaway containers: `pnpm test:monitoring`.
//   - the alerts' rules and their tests, and that each has its part in docs/alerts.md
//   - that every number the alerts and dashboards ask for is one a service gives
//   - infra/compose.monitoring.yaml, running: numbers read with the token, an alert to mail over TLS with a password and to a webhook,
//     the heartbeat, the server's own numbers, and Grafana behind its password with both dashboards
// Its containers are a Compose project of their own (cc-monitoring-test), and it removes them. About a minute.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const slashes = (path) => path.replaceAll("\\", "/");
const run = promisify(execFile);
let failed = 0;
function check(name, passed, detail = "") {
  if (!passed) failed += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${passed || !detail ? "" : `\n      ${String(detail).trim().slice(0, 1500).replaceAll("\n", "\n      ")}`}`);
}
const docker = (args, options = {}) => run("docker", args, { cwd: root, maxBuffer: 20e6, env: { ...process.env, MSYS_NO_PATHCONV: "1" }, ...options })
  .then(({ stdout, stderr }) => ({ ok: true, out: stdout + stderr }), (error) => ({ ok: false, out: `${error.stdout ?? ""}${error.stderr ?? ""}` || String(error) }));

const compose = read("infra/compose.monitoring.yaml");
const image = (name) => compose.split(/image: |\n/).find((part) => part.startsWith(`${name}:`));
const promtool = (...args) => docker(["run", "--rm", "--entrypoint", "promtool", "-v", `${slashes(root)}/infra/prometheus:/etc/prometheus:ro`, "-w", "/etc/prometheus", image("prom/prometheus"), ...args]);

// What's read from the files alone.
const rules = ["alerts.yml", "alerts.production.yml"].map((name) => read(`infra/prometheus/${name}`)).join("\n");
const dashboards = readdirSync(join(root, "infra/grafana/dashboards")).map((name) => JSON.parse(read(`infra/grafana/dashboards/${name}`)));
const queries = dashboards.flatMap(({ title, panels }) => panels.flatMap((panel) => (panel.targets ?? []).map(({ expr }) => ({ where: `${title}, ${panel.title}`, expr }))));
const given = ["apps/api/src/metrics/metrics.ts", "apps/api/src/telemetry/web-metrics.ts", "apps/collab/src/extensions/metrics.ts", "apps/runner/src/metrics.ts"].map(read).join("\n");
const asked = new Set([...(rules.replace(/^\s*#.*$/gm, "") + queries.map(({ expr }) => expr).join("\n")).matchAll(/\bcodechatter_[a-z0-9_]+/g)].map(([name]) => name.replace(/_(bucket|sum|count)$/, "")));
// The numbers every Node program gives, from prom-client itself.
const own = (name) => given.includes(`"${name}"`) || /^codechatter_(process|nodejs)_/.test(name);
const unknown = [...asked].filter((name) => !own(name));
check("every number the alerts and dashboards ask for is one a service gives", unknown.length === 0 && asked.size > 15, unknown.join(", "));
const alerts = [...rules.matchAll(/- alert: (\w+)/g)].map(([, name]) => name);
const untested = alerts.filter((name) => !read("infra/prometheus/alerts.test.yml").includes(`alertname: ${name}\n`));
check("every alert has a test", untested.length === 0, untested.join(", "));

const [checked, tested, dev, production] = await Promise.all([
  promtool("check", "rules", "alerts.yml", "alerts.production.yml"), promtool("test", "rules", "alerts.test.yml"),
  promtool("check", "config", "--syntax-only", "prometheus.yml"), promtool("check", "config", "--syntax-only", "prometheus.production.yml"),
]);
check("the alerts are rules Prometheus reads", checked.ok, checked.out);
check("each alert comes when it should, and not before", tested.ok, tested.out);
check("both of Prometheus's settings are right", dev.ok && production.ok, dev.out + production.out);

// The real files, running. What the services would be is one small server that wants the token.
const TOKEN = "monitoring-test-token";
const PASSWORD = "it's-a-mail-password";
const temp = mkdtempSync(join(tmpdir(), "cc-monitoring-"));
const project = "cc-monitoring-test";
const env = read("infra/.env.production.example").split("\n").filter((line) => /^[A-Z]/.test(line)).map((line) => line.split("=")[0]);
const settings = {
  ...Object.fromEntries(env.map((name) => [name, "test"])), METRICS_TOKEN: TOKEN, GRAFANA_PASSWORD: "grafana-test-password",
  SMTP_HOST: "mail", SMTP_PORT: "465", SMTP_USER: "codechatter", SMTP_PASS: PASSWORD, MAIL_FROM: "CodeChatter <no-reply@example.com>",
  ALERT_EMAIL: "ops@example.com, night@example.com", ALERT_WEBHOOK_URL: "http://api:4000/webhook", ALERT_HEARTBEAT_URL: "http://api:4000/heartbeat",
};
const services = `
  const seen = [];
  const numbers = { 4000: "codechatter_dependency_up{name=\\"database\\"} 1\\n", 4100: "codechatter_collab_store_failures_total 0\\n", 4200: "codechatter_runner_sandboxes 0\\n" };
  for (const port of [4000, 4100, 4200]) require("node:http").createServer((req, res) => {
    let body = ""; req.on("data", (part) => (body += part)).on("end", () => {
      if (req.url === "/metrics") return res.writeHead(req.headers.authorization === "Bearer ${TOKEN}" ? 200 : 401, { "Content-Type": "text/plain; version=0.0.4" }).end(numbers[port]);
      if (req.method === "POST") { seen.push({ url: req.url, body }); return res.end(); }
      res.end(JSON.stringify(seen));
    });
  }).listen(port);`;
const override = {
  services: {
    stub: { image: "node:24-slim", command: ["node", "-e", services.replaceAll("$", "$$$$")], init: true, ports: ["127.0.0.1:14000:4000"], networks: { default: { aliases: ["api", "collab", "runner"] } } },
    mail: {
      image: "axllent/mailpit:latest", ports: ["127.0.0.1:18025:8025"], volumes: [`${slashes(temp)}:/certs:ro`],
      environment: { MP_SMTP_BIND_ADDR: "0.0.0.0:465", MP_SMTP_TLS_CERT: "/certs/cert.pem", MP_SMTP_TLS_KEY: "/certs/key.pem", MP_SMTP_REQUIRE_TLS: "true", MP_SMTP_AUTH_FILE: "/certs/people" },
    },
    alertmanager: { environment: { SSL_CERT_FILE: "/certs/cert.pem" }, volumes: [`${slashes(temp)}/cert.pem:/certs/cert.pem:ro`] },
  },
};
const PORTS = { prometheus: [19090, 9090], alertmanager: [19093, 9093], grafana: [13300, 3000] };
const files = ["infra/compose.yaml", "infra/compose.monitoring.yaml", join(temp, "override.yaml")];
const dc = (...args) => docker(["compose", "-p", project, "--env-file", join(temp, "env"), ...files.flatMap((file) => ["-f", file]), ...args]);
const get = (url, options) => fetch(url, { signal: AbortSignal.timeout(5_000), ...options });
const json = (url, options) => get(url, options).then((answer) => answer.json());
async function until(ask, seconds = 60) {
  for (const end = Date.now() + seconds * 1_000; ; await new Promise((done) => setTimeout(done, 500))) {
    const found = await Promise.resolve().then(ask).catch(() => null);
    if (found || Date.now() > end) return found;
  }
}

try {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=mail", "-addext", "subjectAltName=DNS:mail", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: temp, stdio: "pipe", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  writeFileSync(join(temp, "people"), `codechatter:${PASSWORD}\n`);
  writeFileSync(join(temp, "env"), Object.entries(settings).map(([name, value]) => `${name}="${value}"`).join("\n"));
  // Compose adds ports together unless it's told not to, and the real ones may be in use here.
  writeFileSync(join(temp, "override.yaml"), `${JSON.stringify(override).slice(0, -2)},${Object.entries(PORTS).filter(([name]) => name !== "alertmanager").map(([name, [host, inside]]) => `"${name}": {ports: !override ["127.0.0.1:${host}:${inside}"]}`).join(",")}}}`
    .replace('"alertmanager":{', `"alertmanager":{"ports": !override ["127.0.0.1:${PORTS.alertmanager[0]}:9093"],`));

  await dc("down", "-v", "--remove-orphans");
  const settled = await dc("config", "--quiet");
  check("the production files fit together", settled.ok, settled.out);
  writeFileSync(join(temp, "bare"), Object.entries(settings).filter(([name]) => !["METRICS_TOKEN", "ALERT_EMAIL", "GRAFANA_PASSWORD"].includes(name)).map(([name, value]) => `${name}="${value}"`).join("\n"));
  const bare = await docker(["compose", "-p", project, "--env-file", join(temp, "bare"), ...files.flatMap((file) => ["-f", file]), "config", "--quiet"]);
  check("they don't start without a token, a password for Grafana and someone to tell", !bare.ok && /set (METRICS_TOKEN|GRAFANA_PASSWORD|ALERT_EMAIL)/.test(bare.out), bare.out);

  const up = await dc("up", "-d", "--no-deps", "stub", "mail", "alertmanager", "prometheus", "server", "grafana");
  check("they start", up.ok, up.out);
  if (!up.ok) throw new Error("nothing more to check");

  const [prometheus, alertmanager, grafana] = Object.values(PORTS).map(([port]) => `http://127.0.0.1:${port}`);
  const value = async (query) => (await json(`${prometheus}/api/v1/query?query=${encodeURIComponent(query)}`)).data.result;
  const everyone = await until(async () => { const jobs = await value("up == 1"); return jobs.length === 4 && jobs; });
  check("Prometheus reads every service, with the token, and the server itself", everyone, JSON.stringify(await value("up").catch(String)));
  const server = await until(async () => { const [memory] = await value("node_memory_MemTotal_bytes"); const disks = await value("node_filesystem_size_bytes"); return memory && disks.length > 0 && { memory, disks }; });
  check("the server's memory and disks are known", server);
  const wrong = [];
  for (const { where, expr } of queries) {
    const answer = await json(`${prometheus}/api/v1/query?query=${encodeURIComponent(expr.replaceAll("$__rate_interval", "1m"))}`);
    if (answer.status !== "success") wrong.push(`${where}: ${answer.error}`);
  }
  check(`the dashboards' ${queries.length} queries are ones Prometheus answers`, wrong.length === 0, wrong.join("\n"));

  await until(() => get(`${alertmanager}/-/ready`).then(({ ok }) => ok));
  const alert = (endsAt) => get(`${alertmanager}/api/v2/alerts`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify([
      { labels: { alertname: "CodeChatterDiskFull", severity: "critical", job: "runner" }, annotations: { summary: "The disk is full, and no sandbox starts", description: "1GiB <left>." }, ...(endsAt ? { endsAt } : {}) },
      ...(endsAt ? [] : [{ labels: { alertname: "CodeChatterDiskFilling", severity: "warning", job: "runner" }, annotations: { summary: "The disk rooms are kept on is nearly full", description: "x" } }]),
    ]),
  });
  await alert();
  const inbox = () => json("http://127.0.0.1:18025/api/v1/messages").then(({ messages }) => messages);
  const seen = () => json("http://127.0.0.1:14000/seen");
  const mail = await until(async () => (await inbox()).find(({ Subject }) => Subject.startsWith("Urgent:")));
  check("an urgent alert is mail within seconds, over TLS and with the password", mail?.Subject === "Urgent: The disk is full, and no sandbox starts", mail?.Subject ?? (await dc("logs", "alertmanager", "mail")).out);
  check("to everyone on the list", mail && [mail.To, mail.Bcc, mail.Cc].flat().filter(Boolean).map(({ Address }) => Address).sort().join() === "night@example.com,ops@example.com", JSON.stringify(mail));
  const letter = mail && (await json(`http://127.0.0.1:18025/api/v1/message/${mail.ID}`));
  check("it says what's wrong, since when, and where to read what to do", letter && /1GiB <left>\./.test(letter.Text) && /docs\/alerts\.md, under CodeChatterDiskFull/.test(letter.Text) && /1GiB &lt;left&gt;/.test(letter.HTML) && /Since \d\d:\d\d on \d+ [A-Z][a-z]+ \(UTC\)/.test(letter.Text), letter?.Text);
  const hook = await until(async () => (await seen()).find(({ url, body }) => url === "/webhook" && body.includes("CodeChatterDiskFull")));
  check("the webhook gets it too", hook);
  const beat = await until(async () => (await seen()).find(({ url, body }) => url === "/heartbeat" && body.includes("CodeChatterWatchdog")));
  check("the heartbeat comes, all the way from Prometheus's own alert", beat, JSON.stringify(await value("ALERTS").catch(String)));
  await new Promise((done) => setTimeout(done, 1_000));
  check("a disk that's filling isn't told as well as one that's full, nor is the heartbeat mail", (await inbox()).every(({ Subject }) => !/nearly full|Monitoring is running/.test(Subject)) && (await seen()).every(({ url, body }) => url === "/heartbeat" || !/Watchdog|DiskFilling/.test(body)));
  const secrets = await get(`${alertmanager}/api/v2/status`).then((answer) => answer.text());
  check("Alertmanager's page doesn't show the mail password or the webhooks' addresses", !secrets.includes(PASSWORD) && !secrets.includes("api:4000"), secrets);

  const open = await until(() => get(`${grafana}/api/health`).then(({ ok }) => ok), 90);
  const signIn = { headers: { Authorization: `Basic ${Buffer.from(`admin:${settings.GRAFANA_PASSWORD}`).toString("base64")}` } };
  check("Grafana shows nothing without its password", open && (await get(`${grafana}/api/search`)).status === 401);
  const found = await until(async () => { const list = await json(`${grafana}/api/search?type=dash-db`, signIn); return list.length === dashboards.length && list; });
  check("and both dashboards with it", found && dashboards.every(({ uid }) => found.some((each) => each.uid === uid)), JSON.stringify(found));
} catch (error) {
  check("the rest", false, error.message);
} finally {
  await dc("down", "-v", "--remove-orphans");
  rmSync(temp, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : "\nThe monitoring works");
process.exit(failed ? 1 : 0);
