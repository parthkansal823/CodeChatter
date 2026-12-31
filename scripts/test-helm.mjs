// Checks the Helm chart (infra/helm/codechatter): `node scripts/test-helm.mjs`, half a minute.
//   - it renders, with its defaults and with production's settings, and refuses the wrong ones
//   - its NetworkPolicies: for each part, each port and each kind of place outside, whether a connection is allowed, against the lists below
//   - every address a part is given in its settings is one it may reach, and it may reach no part it has no setting for
//   - METRICS_TOKEN gets to the services that read it, from the values or a Secret of yours
// With --cluster, about three minutes more: a throwaway Kubernetes (k3s, whose network plugin enforces policies) takes every one of those charts
// as its API server would, and small stand-ins with the chart's own labels and ports try every connection for real. That also checks this
// file's own reading of the policies. Its containers and networks are named ccnp-*, and it removes them.
// Helm is the one on this machine, or the full sandbox image's (HELM_IMAGE for another).
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BlockList, isIPv6 } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { parseAllDocuments } = createRequire(join(root, "apps/web/package.json"))("yaml");
let failed = 0;
function check(name, problems = []) {
  const wrong = Array.isArray(problems) ? problems : problems ? [] : [""];
  if (wrong.length) failed += 1;
  console.log(`${wrong.length ? "FAIL" : "PASS"}  ${name}${wrong.slice(0, 40).map((each) => (each ? `\n      ${String(each).trim().slice(0, 1500)}` : "")).join("")}`);
}
const run = (program, args, input = "") =>
  new Promise((done) => {
    const child = execFile(program, args, { maxBuffer: 300e6, encoding: "buffer", env: { ...process.env, MSYS_NO_PATHCONV: "1" } }, (error, out, err) => done({ ok: !error, out: out.toString(), raw: out, err: err.toString() || String(error ?? "") }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
const docker = (args, input) => run("docker", args, input);

// ---------------------------------------------------------------------------------------------------------------------
// The chart, rendered.

const RELEASE = "codechatter";
const NAMESPACE = "codechatter";
const chart = join(root, "infra/helm/codechatter");
const here = (() => { try { execFileSync("helm", ["version"], { stdio: "ignore" }); return !process.env.HELM_IMAGE; } catch { return false; } })();
if (!here) {
  await docker(["rm", "-f", "ccnp-helm"]);
  const { ok, err } = await docker(["run", "-d", "--rm", "--name", "ccnp-helm", "--network", "none", "-v", `${chart.replaceAll("\\", "/")}:/chart:ro`, "--entrypoint", "sleep", process.env.HELM_IMAGE ?? "codechatter-sandbox:full", "900"]);
  if (!ok) { console.error(`No Helm here, nor an image with it (pnpm sandbox:build:full, or HELM_IMAGE): ${err}`); process.exit(1); }
}
const helm = (command, input) => {
  const args = [...command, here ? chart : "/chart", ...(command[0] === "template" ? ["--namespace", NAMESPACE] : []), "-f", "-"];
  return here ? run("helm", args, input) : docker(["exec", "-i", "ccnp-helm", "helm", ...args], input);
};
async function end() {
  if (!here) await docker(["rm", "-f", "ccnp-helm"]);
  console.log(failed ? `\n${failed} failed` : `\nThe chart is right${process.argv.includes("--cluster") ? ", on a real cluster too" : ""}`);
  process.exit(failed ? 1 : 0);
}
const render = (values) => helm(["template", RELEASE], JSON.stringify(values));

// Something written twice is a mistake to it, as it is to kubeconform and Kustomize.
const read = (text) => parseAllDocuments(text).map((each) => { if (each.errors.length) throw each.errors[0]; return each.toJS(); }).filter(Boolean);
const podOf = (item) => (item.kind === "CronJob" ? item.spec.jobTemplate.spec.template : ["Deployment", "StatefulSet", "Job"].includes(item.kind) ? item.spec.template : null);

/** What a rendered chart has: its policies, and its parts by name with their labels, ports and settings. */
function readChart(text) {
  const items = read(text);
  const secrets = Object.fromEntries(items.filter(({ kind }) => kind === "Secret").map(({ metadata, stringData }) => [metadata.name, stringData]));
  const parts = {};
  for (const item of items) {
    const pod = podOf(item);
    if (!pod) continue;
    const name = pod.metadata.labels["app.kubernetes.io/component"];
    const all = [...(pod.spec.initContainers ?? []), ...pod.spec.containers];
    const env = all.flatMap((container) => container.env ?? []);
    parts[name] = {
      name, namespace: NAMESPACE, labels: pod.metadata.labels, spec: pod.spec,
      ports: all.flatMap((container) => container.ports ?? []).map(({ name: called, containerPort, protocol = "TCP" }) => ({ called, port: containerPort, protocol })),
      env: Object.fromEntries(env.map(({ name: key, value, valueFrom }) => [key, value ?? secrets[valueFrom?.secretKeyRef?.name]?.[valueFrom?.secretKeyRef?.key]])),
      from: Object.fromEntries(env.filter(({ valueFrom }) => valueFrom).map(({ name: key, valueFrom }) => [key, valueFrom.secretKeyRef])),
    };
  }
  return { items, secrets, parts, policies: items.filter(({ kind }) => kind === "NetworkPolicy"), services: items.filter(({ kind }) => kind === "Service") };
}

// ---------------------------------------------------------------------------------------------------------------------
// What NetworkPolicies allow, read as Kubernetes defines them. An end of a connection is a pod { namespace, labels, ip? } or an address { ip }.

const fits = (selector, labels) =>
  Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value) &&
  (selector.matchExpressions ?? []).every(({ key, operator, values = [] }) => (operator === "In" ? values.includes(labels[key]) : operator === "NotIn" ? !values.includes(labels[key]) : operator === "Exists" ? key in labels : !(key in labels)));
function inRange(ip, range) {
  const [address, bits] = range.split("/");
  if (isIPv6(ip) !== isIPv6(address)) return false;
  const family = isIPv6(ip) ? "ipv6" : "ipv4";
  const list = new BlockList();
  list.addSubnet(address, Number(bits), family);
  return list.check(ip, family);
}
function isPeer(peer, end, namespace) {
  if (peer.ipBlock) return end.ip !== undefined && inRange(end.ip, peer.ipBlock.cidr) && !(peer.ipBlock.except ?? []).some((range) => inRange(end.ip, range));
  if (!end.labels) return false;
  const near = peer.namespaceSelector ? fits(peer.namespaceSelector, { "kubernetes.io/metadata.name": end.namespace }) : end.namespace === namespace;
  return near && (!peer.podSelector || fits(peer.podSelector, end.labels));
}
function oneWay(policies, way, self, other, port, protocol) {
  if (!self.labels) return true;
  const own = policies.filter(({ metadata, spec }) => (metadata.namespace ?? NAMESPACE) === self.namespace && fits(spec.podSelector, self.labels) && (spec.policyTypes ?? ["Ingress"]).includes(way));
  if (!own.length) return true;
  return own.some(({ metadata, spec }) =>
    (spec[way.toLowerCase()] ?? []).some((rule) => {
      const peers = way === "Ingress" ? rule.from : rule.to;
      const right = !rule.ports?.length || rule.ports.some((each) => (each.protocol ?? "TCP") === protocol && (each.port === undefined || each.port === port || (each.endPort && port >= each.port && port <= each.endPort)));
      return right && (!peers?.length || peers.some((peer) => isPeer(peer, other, metadata.namespace ?? NAMESPACE)));
    }),
  );
}
const allowed = (policies, from, to, port, protocol = "TCP") => oneWay(policies, "Egress", from, to, port, protocol) && oneWay(policies, "Ingress", to, from, port, protocol);

// ---------------------------------------------------------------------------------------------------------------------
// What must work. Everything between two parts that isn't here must be refused.

const INSIDE = [
  ["edge", "web", 3000, "pages"],
  ["edge", "api", 4000, "REST, sign-in, sockets, terminals, previews"],
  ["edge", "collab", 4100, "live documents"],
  ["edge", "livekit", 7880, "calls' signalling"],
  ["edge", "mailpit", 8025, "the demo's mail page"],
  ["web", "api", 4000, "pages made on the server"],
  ["api", "runner", 4200, "runs, terminals, previews, databases"],
  ["api", "collab", 4100, "exports, published pages, its health"],
  ["api", "postgres", 5432, "the app's data, and migrations"],
  ["api", "valkey", 6379, "sessions, limits, messages between APIs"],
  ["api", "mailpit", 1025, "the demo's mail"],
  ["api", "edge", 8080, "LiveKit's own API, through the site's address"],
  ["collab", "postgres", 5432, "live documents, and migrations"],
  ["collab", "valkey", 6379, "messages between collabs"],
  ["runner", "api", 4000, "stored files, sandbox hours, the AI for rooms' code"],
  ["runner", "collab", 4100, "the live document, as a peer"],
  ["seed", "api", 4000, "waits for it"],
  ["seed", "postgres", 5432, "the demo's accounts and rooms"],
  ["seed", "valkey", 6379, "the same"],
  ["backup", "postgres", 5432, "the nightly dump"],
];
const PARTS = ["edge", "web", "api", "collab", "runner", "livekit", "postgres", "valkey", "mailpit", "seed", "backup"];
const NAMES_NOBODY = ["postgres", "valkey", "mailpit"];
const inNamespace = (namespace, labels = {}) => ({ namespace, labels });
const PLACES = {
  dns: inNamespace("kube-system", { "k8s-app": "kube-dns" }),
  room: inNamespace("cc-demo-abc123", { "codechatter.role": "sandbox" }),
  otherApp: inNamespace("default", { app: "something-else" }),
  // The app's namespace, and none of the chart's: nothing of the app may be reached by it.
  stranger: inNamespace(NAMESPACE, { app: "stranger" }),
  ingress: inNamespace("ingress-nginx", { app: "ingress" }),
  prometheus: inNamespace("monitoring", { app: "prometheus" }),
  internet: { ip: "8.8.8.8" },
  internet6: { ip: "2001:4860:4860::8888" },
  metadata: { ip: "169.254.169.254" },
  private: { ip: "10.20.0.5" },
  node: { ip: "172.18.0.2" },
};

// Two settings: what the demo runs, and a production with everything of its own, as an administrator would write it.
const DEMO = {};
const README_DEMO = { livekit: { rtc: { useExternalIp: false, nodeIp: "127.0.0.1", enableLoopbackCandidate: true }, turn: { allowRestrictedPeerCidrs: ["127.0.0.1/32"] } } };
const only = (name) => [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": name } } }];
const PRODUCTION = {
  url: "https://code.example.com", previewOrigin: "https://preview.example.net", seed: false,
  images: { registry: "registry.example.com/codechatter", tag: "1.2.3", pullPolicy: "IfNotPresent" },
  edge: { service: { type: "ClusterIP", port: 80 } },
  mail: { mailpit: false, smtp: { host: "smtp.example.com", port: 587, user: "codechatter", password: "x" } },
  postgres: { enabled: false, externalUrl: "postgres://app:p%40ss@db-1.internal:6432,db-2.internal:6433/codechatter?sslmode=require" },
  valkey: { enabled: false, externalUrl: "rediss://:secret@cache.internal/0" },
  objectStore: { endpoint: "http://minio.storage.svc:9000", bucket: "files", accessKey: "a", secretKey: "b" },
  ai: { provider: "ollama", env: { AI_MODEL: "hermes3", OLLAMA_URL: "http://ollama.ai.svc:11434", AI_ORG_PRIVATE_HOSTS: "litellm.internal, 10.0.0.5:8000" } },
  livekit: { rtc: { useExternalIp: false, nodeIp: "203.0.113.10" }, turn: { tls: { enabled: true, secretName: "turn-tls" } } },
  networkPolicies: { from: { edge: only("ingress-nginx"), metrics: only("monitoring") } },
};
const merge = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => [key, a[key] && b[key] && typeof b[key] === "object" && !Array.isArray(b[key]) ? merge(a[key], b[key]) : (b[key] ?? a[key])]));
const CHARTS = {
  "the defaults": DEMO,
  "the README's demo": README_DEMO,
  "a production of its own": PRODUCTION,
  "no policies": { networkPolicies: { enabled: false } },
  "no calls": { livekit: { enabled: false } },
  "calls at an address of their own": { livekit: { url: "wss://calls.example.com" } },
  "backups to a bucket": { backup: { s3: { url: "s3://dumps/codechatter", endpoint: "http://minio.storage.svc:9000", accessKey: "a", secretKey: "b" } } },
  "backups to a bucket in your Secret": { backup: { s3: { existingSecret: "bucket" } } },
  "narrowed": merge(PRODUCTION, {
    networkPolicies: {
      wholeNamespace: true, privateRanges: ["34.118.224.0/20", "2600:1f00::/24"],
      to: { dns: only("kube-system"), kubernetesApi: [{ ipBlock: { cidr: "172.18.0.2/32" } }], postgres: [{ ipBlock: { cidr: "10.20.0.5/32" } }], site: only("ingress-nginx"), objectStore: only("storage"), ai: only("ai") },
      extra: { api: { egress: [{ to: [{ ipBlock: { cidr: "10.9.9.9/32" } }], ports: [{ port: 8443 }] }] }, collab: { ingress: [{ from: only("default"), ports: [{ port: 4100 }] }] } },
    },
  }),
  "a metrics token from a Secret of yours": { metrics: { existingSecret: "watching" } },
};

const rendered = {};
const answers = await Promise.all(Object.values(CHARTS).map((values) => Promise.all([helm(["lint"], JSON.stringify(values)), render(values)])));
for (const [index, name] of Object.keys(CHARTS).entries()) {
  const [linted, made] = answers[index];
  check(`renders: ${name}`, [...(linted.ok ? [] : [linted.out + linted.err]), ...(made.ok ? [] : [made.err])]);
  try {
    if (made.ok) rendered[name] = { ...readChart(made.out), text: made.out };
  } catch (error) { check(`it's YAML that strict readers take: ${name}`, [error.message]); }
}
if (Object.keys(rendered).length < Object.keys(CHARTS).length) await end();

// ---------------------------------------------------------------------------------------------------------------------
// Between the parts: every pair, on every port the other listens on.

/** Pods as a plugin sees them that matches address ranges against pods too (Calico, k3s) and as one that doesn't (Cilium). */
const withAddress = (end, index = 0) => (end.labels && !end.ip ? { ...end, ip: `10.42.0.${10 + index}` } : end);
const says = (chartRead, from, to, port, protocol) => {
  const either = [allowed(chartRead.policies, from, to, port, protocol), allowed(chartRead.policies, withAddress(from), withAddress(to, 1), port, protocol)];
  return either[0] === either[1] ? either[0] : "depends on the plugin";
};
const wants = (parts) => INSIDE.filter(([from, to]) => parts[from] && parts[to]);
function betweenParts(chartRead, expected) {
  const { parts } = chartRead;
  const wrong = [];
  for (const from of Object.values(parts)) for (const to of Object.values(parts)) {
    if (from === to) continue;
    for (const { port, protocol } of to.ports) {
      const want = expected.some(([a, b, on]) => a === from.name && b === to.name && on === port);
      const got = says(chartRead, from, to, port, protocol);
      if (got !== want) wrong.push(`${from.name} to ${to.name} on ${protocol} ${port}: ${got === true ? "allowed" : got === false ? "refused" : got}, and it should be ${want ? "allowed" : "refused"}`);
    }
  }
  return wrong;
}
const demo = rendered["the defaults"];
check("the parts are the ones this file knows, each with a policy of its own", [
  ...Object.keys(demo.parts).filter((name) => !PARTS.includes(name)).map((name) => `${name} is new: say what it may reach in templates/network.yaml, and here`),
  ...PARTS.filter((name) => !demo.policies.some(({ metadata }) => metadata.name === `${RELEASE}-${name}`)).map((name) => `${name} has none`),
]);
for (const name of ["the defaults", "the README's demo", "no calls", "calls at an address of their own"]) check(`every part reaches the ones it uses and no others: ${name}`, betweenParts(rendered[name], wants(rendered[name].parts).filter(([from, to]) => name !== "no calls" || !(from === "api" && to === "edge"))));
for (const name of ["a production of its own", "narrowed", "backups to a bucket"]) check(`and with ${name === "backups to a bucket" ? name : `${name === "narrowed" ? "it narrowed to addresses" : name}`}`, betweenParts(rendered[name], wants(rendered[name].parts)));
check("without the policies, everything is open as before, and nothing else about the chart changes", [
  ...(rendered["no policies"].policies.length ? ["there are some"] : []),
  ...demo.items.filter(({ kind }) => kind !== "NetworkPolicy").map(({ kind, metadata }) => `${kind} ${metadata.name}`).filter((each) => !rendered["no policies"].items.some(({ kind, metadata }) => `${kind} ${metadata.name}` === each)),
]);

const edgeOf = (name) => rendered[name].items.find(({ kind, metadata }) => kind === "ConfigMap" && metadata.name === `${RELEASE}-edge`).data.Caddyfile;
check("no other site can show the app in a frame, and at an https address browsers stay on https", [
  ...["the defaults", "a production of its own"].filter((name) => !/^\theader @app X-Frame-Options SAMEORIGIN$/m.test(edgeOf(name))).map((name) => `${name}: no X-Frame-Options`),
  ...(/^\theader @app Strict-Transport-Security "max-age=\d{8}"$/m.test(edgeOf("a production of its own")) ? [] : ["https without Strict-Transport-Security"]),
  ...(/Strict-Transport-Security/.test(edgeOf("the defaults")) ? ["the demo's plain http with it"] : []),
]);

// The connections as the parts' own settings name them: Caddy's routes, and every address in their environment.
function namedIn({ items, parts }) {
  const found = [];
  const caddy = items.find(({ kind, metadata }) => kind === "ConfigMap" && metadata.name === `${RELEASE}-edge`).data.Caddyfile;
  for (const [, host, port] of caddy.matchAll(/reverse_proxy ([\w.-]+):(\d+)/g)) found.push({ from: "edge", setting: "Caddyfile", host, port: Number(port) });
  // Where people open things, not where this part goes.
  const shown = { APP_URL: true, PREVIEW_ORIGIN: true };
  for (const { name, env, spec } of Object.values(parts)) {
    const usual = { postgres: 5432, redis: 6379, rediss: 6379, http: 80, https: 443, ws: 80, wss: 443 };
    for (const [setting, value] of Object.entries(env)) {
      if (shown[setting] || (name === "web" && setting === "LIVEKIT_URL") || (name === "seed" && !/DATABASE|VALKEY/.test(setting))) continue;
      const url = /^([a-z]+):\/\/(?:[^/?#]*@)?([^/?#]+)/.exec(value ?? "");
      if (url && !setting.startsWith("BACKUP_S3_URL")) for (const each of url[2].split(",")) found.push({ from: name, setting, host: each.replace(/:\d+$/, ""), port: Number(/:(\d+)$/.exec(each)?.[1] ?? usual[url[1]]) });
      const pair = { SMTP_HOST: "SMTP_PORT", PGHOST: "PGPORT" }[setting];
      if (pair) found.push({ from: name, setting, host: value, port: Number(env[pair]) });
    }
    for (const container of spec.initContainers ?? []) for (const [, host, port] of (container.command ?? []).join(" ").matchAll(/http:\/\/([\w.-]+):(\d+)/g)) found.push({ from: name, setting: container.name, host, port: Number(port) });
  }
  return found;
}
for (const name of ["the defaults", "a production of its own", "backups to a bucket"]) {
  const each = rendered[name];
  const named = namedIn(each);
  const part = (host) => each.parts[host.startsWith(`${RELEASE}-`) ? host.slice(RELEASE.length + 1) : ""];
  check(`each address in the parts' settings is one they may reach (${named.length}): ${name}`, named.flatMap(({ from, setting, host, port }) => {
    // Something outside the chart may be on the internet, on a private network or in another namespace.
    const ends = part(host) ? [part(host)] : [PLACES.internet, PLACES.private, PLACES.otherApp];
    return ends.filter((end) => says(each, each.parts[from], end, port, "TCP") !== true).map((end) => `${from}'s ${setting}: ${host}:${port}${end.ip ? ` at ${end.ip}` : ""}`);
  }));
  const spare = wants(each.parts).filter(([from, to, port]) => !named.some((one) => one.from === from && one.port === port && part(one.host)?.name === to)).map(([from, to]) => `${from} to ${to}`);
  // Its setting is the site's address, which leads there.
  check(`and no part may reach another it has no setting for: ${name}`, spare.filter((pair) => pair !== "api to edge"));
}

// ---------------------------------------------------------------------------------------------------------------------
// In from outside, and out.

function outside(name, lines) {
  const each = rendered[name];
  const wrong = [];
  for (const [want, from, to, ports, protocol = "TCP"] of lines) for (const a of [from].flat()) for (const b of [to].flat()) for (const port of [ports].flat()) {
    const [x, y] = [each.parts[a] ?? PLACES[a], each.parts[b] ?? PLACES[b]];
    if (!x || !y) { if (!PARTS.includes(a) && !PARTS.includes(b)) throw new Error(`${a} or ${b}?`); continue; }
    const got = says(each, x, y, port, protocol);
    if (got !== want) wrong.push(`${a} to ${b} on ${protocol} ${port}: ${got === true ? "allowed" : got === false ? "refused" : got}, and it should be ${want ? "allowed" : "refused"}`);
  }
  check(`from outside and to outside: ${name}`, wrong);
}
const YES = true, NO = false;
const EVERY_PORT = [80, 443, 1025, 3000, 4000, 4100, 4200, 5432, 6379, 7880, 8025, 8080];
const FAR = ["internet", "internet6", "metadata", "private", "node", "room", "otherApp"];
const BUT_API = ["edge", "web", "collab", "livekit", "postgres", "valkey", "mailpit", "seed", "backup"];
const CALLS = [
  // Calls' media, to and from any browser.
  [YES, ["internet", "internet6", "private"], "livekit", 7881],
  [YES, ["internet", "internet6", "private"], "livekit", [7882, 3478], "UDP"],
  [YES, "livekit", ["internet", "internet6", "private"], [3478, 19302, 50000], "UDP"],
];
const COMMON = [
  ...CALLS,
  // Nobody comes in but to the site and to calls' media: not from another app, a room, the app's own namespace or the internet.
  [NO, ["internet", "internet6", "otherApp", "room", "stranger", "private", "node"], PARTS.filter((part) => part !== "edge"), EVERY_PORT],
  [NO, ["internet", "otherApp", "room", "stranger"], "runner", [4200, 10250]],
  // The API alone goes out to the internet, and never to a cloud's metadata, the nodes or a private network's machines.
  [YES, "api", ["internet", "internet6"], [80, 443, 465, 587, 8443, 25565]],
  [NO, "api", ["metadata", "private", "node", "room", "otherApp"], [22, 80, 2375, 2379, 3306, 6443, 10250]],
  [NO, "api", ["internet", "metadata", "private", "node", "otherApp"], [443, 5000, 50000], "UDP"],
  // The databases reach nobody at all, by any road.
  [NO, ["postgres", "valkey", "mailpit"], [...FAR, "dns", "ingress", "prometheus", "stranger"], [53, 80, 443, 6443, 8443]],
  [NO, ["postgres", "valkey", "mailpit"], [...FAR, "dns"], [53, 443], "UDP"],
  [NO, ["edge", "web", "livekit", "seed"], FAR, [22, 80, 443, 5432, 6379, 6443, 8443]],
  // The Kubernetes API is the runner's, on its own ports. Rooms' pods it reaches through that, never straight.
  [YES, "runner", ["node"], [6443]],
  [NO, "runner", ["room", "internet", "metadata", "private", "node"], [22, 80, 3000, 5432, 10250]],
  // Names: from whoever needs them, from the cluster's own DNS or a node's cache, and never a server on the internet.
  [YES, PARTS.filter((part) => !NAMES_NOBODY.includes(part)), "dns", 53, "UDP"],
  [YES, PARTS.filter((part) => !NAMES_NOBODY.includes(part)), "dns", 53],
  [NO, PARTS.filter((part) => part !== "livekit"), "internet", 53, "UDP"],
  [NO, BUT_API, "internet", 53],
];
outside("the defaults", [
  ...COMMON,
  [YES, ["internet", "internet6", "otherApp", "node", "ingress"], "edge", 8080],
  [NO, ["prometheus", "otherApp"], ["api", "collab", "runner"], [4000, 4100, 4200]],
  [YES, "web", "metadata", 53, "UDP"],
  [NO, ["collab", "backup"], FAR, [22, 80, 443, 5432, 6379]],
]);
outside("a production of its own", [
  ...COMMON,
  [YES, "ingress", "edge", 8080],
  [NO, ["internet", "otherApp", "stranger", "room", "prometheus"], "edge", 8080],
  [YES, "prometheus", "api", 4000], [YES, "prometheus", "collab", 4100], [YES, "prometheus", "runner", 4200],
  [NO, "prometheus", ["web", "livekit", "edge"], [3000, 7880, 8080]],
  [YES, "internet", "livekit", 5349],
  // The databases, the bucket, the mail server and the AI are wherever they are, on the ports their addresses give.
  [YES, ["api", "collab"], ["private", "otherApp"], [6432, 6433, 6379]],
  [YES, "api", ["private", "otherApp"], [9000, 587, 11434, 8000]],
  [NO, "collab", ["internet", "private", "otherApp"], [80, 443, 587, 5432, 9000, 11434]],
  // The site's address, answered by the ingress controller's own pod.
  [YES, "api", "ingress", [443, 8443]],
]);
outside("narrowed", [
  [YES, "api", "private", [6432, 6433]], [YES, "collab", "private", 6432],
  [NO, ["api", "collab"], ["node", "otherApp"], [6432, 6433]],
  [YES, "runner", "node", 6443], [NO, "runner", ["internet", "private", "otherApp", "ingress"], [443, 6443]],
  [YES, "api", "ingress", [443, 8443]], [NO, "api", ["otherApp", "private", "node"], [443, 8443, 9000, 11434]],
  [YES, "web", "dns", 53, "UDP"], [NO, "web", ["metadata", "private"], 53, "UDP"],
  [YES, "otherApp", "collab", 4100], [NO, "otherApp", "api", 4000],
  [NO, "stranger", ["dns", "internet"], [53, 443]], [NO, "otherApp", "stranger", 80],
]);
check("addresses of your own network aren't the internet, and a rule of your own counts", [
  ["34.118.224.9", 443, "narrowed", false], ["34.118.224.9", 25565, "the defaults", true], ["2600:1f00::9", 25565, "narrowed", false], ["10.9.9.9", 8443, "narrowed", true], ["10.9.9.8", 8443, "narrowed", false],
].filter(([ip, port, name, want]) => says(rendered[name], rendered[name].parts.api, { ip }, port, "TCP") !== want).map(String));
outside("calls at an address of their own", [...CALLS, [YES, ["internet", "ingress"], "livekit", 7880]]);
outside("backups to a bucket", [[YES, "backup", ["internet", "private", "otherApp"], 9000], [NO, "backup", ["internet", "private"], [80, 443]]]);
outside("backups to a bucket in your Secret", [[YES, "backup", ["internet", "private"], [443, 9000]], [NO, "backup", "internet", 443, "UDP"]]);
outside("no policies", [[YES, "stranger", "postgres", 5432], [YES, "postgres", "internet", 443]]);

const refusals = await Promise.all([
  [{ networkPolicies: { extra: { database: { ingress: [] } } } }, /isn't a part of this chart/],
  [{ networkPolicies: { extra: { api: { in: [] } } } }, /use ingress or egress/],
].map(async ([values, why]) => { const { ok, err } = await render(values); return ok || !why.test(err) ? JSON.stringify(values) : ""; }));
check("a part that isn't there, and a rule that's neither in nor out, stop the install with the reason", refusals.filter(Boolean));

// ---------------------------------------------------------------------------------------------------------------------
// What Prometheus shows.

const READS_TOKEN = ["api", "collab", "runner"];
const token = (name, part) => rendered[name].parts[part].from.METRICS_TOKEN;
check("the API, collab and the runner get METRICS_TOKEN from the chart's Secret, and nobody else does", [
  ...READS_TOKEN.filter((part) => token("the defaults", part)?.name !== `${RELEASE}-secrets` || !(demo.parts[part].env.METRICS_TOKEN?.length >= 32)),
  ...Object.keys(demo.parts).filter((part) => !READS_TOKEN.includes(part) && "METRICS_TOKEN" in demo.parts[part].env),
]);
const given = await render({ secrets: { metrics: "one-of-yours" } });
check("one given in the values is used", READS_TOKEN.every((part) => readChart(given.out).parts[part].env.METRICS_TOKEN === "one-of-yours"));
check("the web part and the API agree on where previews are", Object.values(demo.parts).filter(({ name }) => name === "web" || name === "api").every(({ env }) => env.PREVIEW_ORIGIN && env.PREVIEW_ORIGIN === demo.parts.api.env.PREVIEW_ORIGIN));
const yours = "a metrics token from a Secret of yours";
check("with a Secret of yours they read that, and the chart makes none", READS_TOKEN.every((part) => token(yours, part).name === "watching" && token(yours, part).key === "METRICS_TOKEN") && !("METRICS_TOKEN" in rendered[yours].secrets[`${RELEASE}-secrets`]));

console.log(`\nWho may connect to whom, with the defaults (everything else is refused):\n${INSIDE.map(([from, to, port, why]) => `  ${from.padEnd(7)} -> ${`${to}:${port}`.padEnd(13)} ${why}`).join("\n")}\n`);

// ---------------------------------------------------------------------------------------------------------------------
// The same on a real Kubernetes, whose network plugin enforces them.

const K3S = "rancher/k3s:v1.37.0-k3s1";
const PYTHON = "python:3.13-alpine";
// The outside world: a container on a network of its own, whose addresses policies take for the internet's (they're for documentation).
const WORLD = { name: "ccnp-outside", network: "ccnp-outside", range: "198.51.100.0/24", ip: "198.51.100.10", node: "198.51.100.2", private: "10.99.0.1", metadata: "169.254.169.254" };
const LISTEN = `
import asyncio, os, json
name = os.environ["NAME"].encode()
async def tcp(r, w):
    w.write(name); await w.drain(); w.close()
class Udp(asyncio.DatagramProtocol):
    def connection_made(self, t): self.t = t
    def datagram_received(self, data, addr): self.t.sendto(name, addr)
async def main():
    for port, protocol in json.loads(os.environ["PORTS"]):
        if protocol == "TCP": await asyncio.start_server(tcp, "0.0.0.0", port)
        # From the address it was asked at, or the one who asked doesn't take it for an answer.
        else:
            for ip in os.environ.get("ADDRESSES", "0.0.0.0").split(","): await asyncio.get_running_loop().create_datagram_endpoint(Udp, local_addr=(ip, port))
    await asyncio.Event().wait()
asyncio.run(main())`;
const TRY = `
import asyncio, sys, json, socket
async def tcp(host, port):
    r, w = await asyncio.open_connection(host, port)
    # The Kubernetes API is there, and says nothing until it's spoken to.
    try: said = await asyncio.wait_for(r.read(100), 2)
    except TimeoutError: said = b"connected"
    w.close(); return said.decode()
async def udp(host, port):
    loop = asyncio.get_running_loop()
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.setblocking(False)
    await loop.sock_connect(s, (host, port))
    for _ in range(3):
        await loop.sock_sendall(s, b"?")
        try: return (await asyncio.wait_for(loop.sock_recv(s, 100), 1)).decode()
        except TimeoutError: pass
    raise TimeoutError()
async def one(host, port, protocol):
    try: return await asyncio.wait_for((tcp if protocol == "TCP" else udp)(host, port), 4)
    except Exception as e: return None
async def main(): print(json.dumps(await asyncio.gather(*[one(*t) for t in json.load(sys.stdin)])))
asyncio.run(main())`;

async function cluster() {
  const kubectl = (args, input) => docker(["exec", "-i", "ccnp-k3s", "kubectl", ...args], input);
  const must = async (what, answer) => { const { ok, out, err } = await answer; if (!ok) throw new Error(`${what}: ${err.trim().slice(-1500)}`); return out; };
  const until = async (ask, seconds) => { for (const end = Date.now() + seconds * 1_000; ; await new Promise((done) => setTimeout(done, 1_000))) { const found = await ask(); if (found || Date.now() > end) return found; } };
  const clear = async () => { await docker(["rm", "-f", "-v", "ccnp-k3s", WORLD.name]); await docker(["network", "rm", "ccnp-cluster", WORLD.network]); };
  await clear();
  try {
    await must("network", docker(["network", "create", "ccnp-cluster"]));
    await must("network", docker(["network", "create", "--subnet", WORLD.range, WORLD.network]));
    await must("k3s", docker(["run", "-d", "--name", "ccnp-k3s", "--privileged", "--memory", "1536m", "--network", "ccnp-cluster", "--tmpfs", "/run", "--tmpfs", "/var/run", K3S, "server", "--node-name", "ccnp", "--disable", "traefik,servicelb,metrics-server,local-storage", "--disable-helm-controller"]));
    await must("network", docker(["network", "connect", "--ip", WORLD.node, WORLD.network, "ccnp-k3s"]));
    const far = [443, 8443, 80, 5432, 6432, 6379, 25565, 9000, 53].map((port) => [port, "TCP"]).concat([[443, "UDP"], [50000, "UDP"], [53, "UDP"]]);
    await must("outside", docker(["run", "-d", "--name", WORLD.name, "--cap-add", "NET_ADMIN", "--memory", "128m", "--network", WORLD.network, "--ip", WORLD.ip, "-e", "NAME=outside", "-e", `ADDRESSES=${[WORLD.ip, WORLD.private, WORLD.metadata]}`, "-e", `PORTS=${JSON.stringify(far)}`, PYTHON, "sh", "-c", `ip addr add ${WORLD.private}/32 dev lo; ip addr add ${WORLD.metadata}/32 dev lo; exec python -c "$0"`, LISTEN]));
    check("a throwaway cluster starts", Boolean(await until(async () => (await kubectl(["get", "serviceaccount", "default"])).ok, 120)));
    for (const ip of [WORLD.private, WORLD.metadata]) await must("route", docker(["exec", "ccnp-k3s", "ip", "route", "add", `${ip}/32`, "via", WORLD.ip]));

    await must("namespace", kubectl(["create", "namespace", NAMESPACE]));
    const refused = [];
    for (const [name, { text }] of Object.entries(rendered)) {
      const { ok, err } = await kubectl(["apply", "--dry-run=server", "--validate=strict", "-n", NAMESPACE, "-f", "-"], text);
      if (!ok) refused.push(`${name}: ${err}`);
    }
    check(`its API server takes all ${Object.keys(rendered).length} charts, strictly`, refused);

    const image = await docker(["save", PYTHON]);
    await must("image", docker(["exec", "-i", "ccnp-k3s", "ctr", "-n", "k8s.io", "images", "import", "-"], image.raw));
    // The chart's own pods and Services, with a small program in place of each container.
    const program = (name, ports) => [{
      name: "stand-in", image: PYTHON, imagePullPolicy: "Never", command: ["python", "-c", LISTEN], env: [{ name: "NAME", value: name }, { name: "PORTS", value: JSON.stringify(ports.map(({ port, protocol }) => [port, protocol])) }],
      ports: ports.filter(({ called }) => called).map(({ called, port, protocol }) => ({ name: called, containerPort: port, protocol })), securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
    }];
    const pod = (name, { namespace, labels, ports = [], spec }) => ({ apiVersion: "v1", kind: "Pod", metadata: { name, namespace, labels }, spec: { terminationGracePeriodSeconds: 0, enableServiceLinks: false, ...(spec && { securityContext: spec.securityContext }), containers: program(name, ports) } });
    const any = [3000, 4100, 5432, 8443].map((port) => ({ port, protocol: "TCP" }));
    const others = { room: PLACES.room, otherapp: PLACES.otherApp, stranger: PLACES.stranger, ingress: PLACES.ingress, prometheus: PLACES.prometheus };
    // As the runner makes it in every room (ROOM_POLICY, apps/runner/src/kube-sandbox.ts).
    const room = { apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", metadata: { name: "room", namespace: PLACES.room.namespace }, spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ingress: [{ from: [{ podSelector: {} }] }], egress: [{ to: [{ podSelector: {} }] }] } };
    const everything = [
      ...["ingress-nginx", "monitoring", PLACES.room.namespace].map((name) => ({ apiVersion: "v1", kind: "Namespace", metadata: { name } })), room,
      ...Object.values(demo.parts).map((part) => pod(part.name, part)), ...demo.services.map((service) => ({ ...service, metadata: { ...service.metadata, namespace: NAMESPACE } })),
      ...Object.entries(others).map(([name, place]) => pod(name, { ...place, ports: any })),
    ];
    // The namespace's own service account comes a moment after it.
    const started = await until(async () => (await kubectl(["apply", "-f", "-"], everything.map((item) => JSON.stringify(item)).join("\n---\n"))).ok, 30);
    if (!started) throw new Error((await kubectl(["apply", "-f", "-"], everything.map((item) => JSON.stringify(item)).join("\n---\n"))).err);
    const running = await until(async () => {
      const { items } = JSON.parse((await kubectl(["get", "pods", "-A", "-o", "json"])).out);
      const mine = items.filter(({ metadata }) => metadata.namespace !== "kube-system");
      const dns = items.find(({ metadata }) => metadata.labels?.["k8s-app"] === "kube-dns");
      return mine.length === PARTS.length + Object.keys(others).length && [...mine, dns].every((each) => each?.status.phase === "Running" && each.status.containerStatuses.every(({ ready }) => ready)) && { mine, dns };
    }, 180);
    if (!running) throw new Error(`the stand-ins didn't start: ${(await kubectl(["get", "pods", "-A"])).out}`);
    const node = JSON.parse((await kubectl(["get", "node", "ccnp", "-o", "json"])).out).status.addresses.find(({ type }) => type === "InternalIP").address;

    const ends = Object.fromEntries(running.mine.map(({ metadata, status }) => [metadata.name, { name: metadata.name, namespace: metadata.namespace, labels: metadata.labels, ip: status.podIP }]));
    // Everywhere each of them tries: every port of every other, then DNS, the Kubernetes API (by its Service too) and the world outside.
    const tries = [
      ...Object.entries({ ...Object.fromEntries(Object.values(demo.parts).map((part) => [part.name, part.ports])), ...Object.fromEntries(Object.keys(others).map((name) => [name, any])) }).flatMap(([name, ports]) => ports.map(({ port, protocol }) => ({ to: ends[name], host: ends[name].ip, port, protocol, label: `${name}:${port}` }))),
      { to: { ip: node }, host: node, port: 6443, protocol: "TCP", label: "the Kubernetes API, on its node" },
      ...[["the internet", WORLD.ip], ["a private address", WORLD.private], ["the metadata address", WORLD.metadata]].flatMap(([label, ip]) => far.map(([port, protocol]) => ({ to: { ip }, host: ip, port, protocol, label: `${label}, ${protocol} ${port}` }))),
    ];
    const ask = async (name, list) => {
      const { ok, out, err } = await kubectl(["exec", "-i", "-n", ends[name].namespace, name, "--", "python", "-c", TRY], JSON.stringify(list));
      if (!ok) throw new Error(`${name}: ${err}`);
      return JSON.parse(out);
    };
    const tryAll = async (policies) => {
      const wrong = [];
      let yes = 0, no = 0;
      await Promise.all(Object.keys(ends).map(async (name) => {
        const list = tries.filter(({ to }) => to !== ends[name]);
        const answers = await ask(name, list.map(({ host, port, protocol }) => [host, port, protocol]));
        list.forEach(({ to, port, protocol, label }, index) => {
          const want = allowed(policies, ends[name], to, port, protocol);
          const got = answers[index] !== null;
          if (got) yes += 1; else no += 1;
          if (got !== want) wrong.push(`${name} to ${label}: ${got ? "got through" : "refused"}, and the policies say ${want ? "allowed" : "refused"}`);
        });
      }));
      return { wrong, yes, no };
    };
    // Before any policy, so that what's refused later is refused by them.
    // Programs take a moment to listen, and the plugin a few seconds to take policies in.
    const settle = async (policies) => {
      let answer;
      await until(async () => { answer = await tryAll(policies); return !answer.wrong.length; }, 60);
      return answer;
    };
    const roomOnly = [room];
    const open = await settle(roomOnly);
    check(`before the chart's policies everything is reached, but for the room (${open.yes} got through, ${open.no} didn't)`, open.wrong);

    for (const name of ["the defaults", "a production of its own", "narrowed"]) {
      await kubectl(["delete", "networkpolicy", "--all", "-n", NAMESPACE]);
      const policies = rendered[name].policies.map((policy) => ({ ...policy, metadata: { ...policy.metadata, namespace: NAMESPACE } }));
      await must("policies", kubectl(["apply", "-f", "-"], policies.map((policy) => JSON.stringify(policy)).join("\n---\n")));
      const answer = await settle([...policies, ...roomOnly]);
      check(`each connection is allowed or refused as the policies say (${answer.yes} got through, ${answer.no} refused): ${name}`, answer.wrong);
      if (name !== "the defaults") continue;

      // By the Services' names, so DNS works too, and through what the cluster itself makes of them.
      const byName = INSIDE.map(([from, to, port]) => ({ from, to, port, host: `${RELEASE}-${to}` })).filter(({ to }) => to !== "edge");
      const lost = [];
      for (const { from, to, host, port } of byName) if ((await ask(from, [[host, port, "TCP"]]))[0] !== to) lost.push(`${from} to ${host}:${port}`);
      check("every part finds the ones it uses by name", lost);
      check("the runner reaches the Kubernetes API by its Service, and the web app doesn't", (await ask("runner", [["kubernetes.default.svc", 443, "TCP"]]))[0] !== null && (await ask("web", [["kubernetes.default.svc", 443, "TCP"]]))[0] === null);

      // From outside the cluster, as a browser comes: through a port on the node.
      const services = JSON.parse((await kubectl(["get", "services", "-n", NAMESPACE, "-o", "json"])).out).items;
      const outsideIn = services.filter(({ spec }) => spec.type === "LoadBalancer").flatMap(({ metadata, spec }) => spec.ports.map(({ nodePort, protocol, name: called }) => ({ part: metadata.labels["app.kubernetes.io/component"], called, nodePort, protocol })));
      const came = JSON.parse(await must("from outside", docker(["exec", "-i", WORLD.name, "python", "-c", TRY], JSON.stringify(outsideIn.map(({ nodePort, protocol }) => [WORLD.node, nodePort, protocol])))));
      check(`a browser outside reaches the site and calls' media (${outsideIn.map(({ called }) => called).join(", ")})`, outsideIn.filter(({ part }, index) => came[index] !== part).map(({ part, called }) => `${part} ${called}`));
    }
  } catch (error) {
    check("the rest", [error.message]);
  } finally {
    await clear();
  }
}
if (process.argv.includes("--cluster")) await cluster();
await end();
