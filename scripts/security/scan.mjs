// The security checks that need no running app: `pnpm security`, or some of them: `pnpm security secrets packages`.
//   secrets    Gitleaks: keys and passwords in every commit, old ones too
//   packages   OSV-Scanner: known problems in the lockfile's packages and the sandbox image's
//   python     pip-audit: the same for the sandbox image's Python packages
//   code       Semgrep: injection, unsafe patterns, keys in the code as it is on disk
// Each runs in its own container, so nothing has to be installed but Docker. What's known and fine is in accepted.mjs, with why; anything else fails.
// The app while it runs is checked by running-app.mjs, and the images by Trivy (docs/ci.md).
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CODE, CODE_RULES_OFF, PACKAGES } from "./accepted.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// By digest, so what ran yesterday runs today: the version is for people.
const IMAGE = {
  gitleaks: "zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f", // 8.30.1
  osv: "ghcr.io/google/osv-scanner@sha256:d643fe87a1690564aad3675d994a2b602b03ac8284f54ee832b2222d0c0c2612", // 2.8.1
  semgrep: "semgrep/semgrep@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40", // 1.189.0
  python: "python@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f", // 3.13-slim
};
const PIP_AUDIT = "2.10.1";
const RULES = ["p/default", "p/typescript", "p/react", "p/nodejs", "p/python", "p/dockerfile", "p/github-actions", "p/secrets"];
/** Made by a tool, or a list of data: there's no code of ours in them. */
const NOT_CODE = /^(?:spikes\/|docs\/code-map\/|apps\/web\/public\/schemas\/)|(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|public-suffix-list\.ts|file-icons\.generated\.ts)$|\.(?:png|jpe?g|svg|woff2?|ico|gif|pdf)$/;
/** CVSS: from here on a package's problem has to be fixed or explained. Below it, it's only listed. */
const HIGH = 7;

function run(command, args, { input, ok = [0], quiet = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const out = [];
    let errors = "";
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-4000)));
    child.on("error", fail);
    child.on("close", (code) => {
      if (ok.includes(code)) return done(Buffer.concat(out));
      fail(new Error(`${command} ${args.slice(0, 3).join(" ")} … ended with ${code}${quiet ? "" : `\n${errors.trim()}`}`));
    });
    if (input) {
      input.on("error", fail);
      // A scanner that ends early says why itself.
      child.stdin.on("error", () => {});
      input.pipe(child.stdin);
    }
  });
}
const docker = (args, options) => run("docker", ["run", "--rm", ...args], options);

async function secrets() {
  const out = mkdtempSync(join(tmpdir(), "cc-gitleaks-"));
  try {
    await docker(["--network", "none", "-v", `${root}:/repo:ro`, "-v", `${out}:/out`, IMAGE.gitleaks, "git", "/repo", "--config", "/repo/.gitleaks.toml", "--gitleaks-ignore-path", "/repo/.gitleaksignore", "--redact=100", "--no-banner", "--exit-code", "0", "--report-format", "json", "--report-path", "/out/found.json"]);
    const found = JSON.parse(readFileSync(join(out, "found.json"), "utf8"));
    return {
      found: found.map((each) => `${each.RuleID} in ${each.File}:${each.StartLine}, commit ${each.Commit.slice(0, 7)}\n    ${each.Fingerprint}`),
      advice: "A real key: change it where it was made, since pushed commits stay readable. One made up for a test: end its line with gitleaks:allow, or if it's committed already, add its last line above to .gitleaksignore.",
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** What's found about packages, by who accepted it and how bad it is. */
function judge(problems) {
  const used = new Set();
  const [found, listed] = [[], []];
  for (const { where, name, version, ids, severity, fixed } of problems) {
    const accepted = PACKAGES.find((each) => ids.includes(each.id) && each.where.includes(where));
    if (accepted) used.add(accepted);
    const line = `${name} ${version} (${where}): ${ids[0]}, ${severity ? `CVSS ${severity}` : "not rated"}${fixed ? `, fixed in ${fixed}` : ", no fix yet"}`;
    if (accepted) listed.push(`${line}\n    fine: ${accepted.why}`);
    else (severity === null || severity >= HIGH ? found : listed).push(line);
  }
  return { found, listed, used };
}

async function packages() {
  const image = readdirSync(join(root, "sandbox/image"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `sandbox/image/${entry.name}/package-lock.json`);
  const locks = ["pnpm-lock.yaml", ...image].filter((path) => {
    try {
      return readFileSync(join(root, path)).length > 0;
    } catch {
      return false;
    }
  });
  const raw = await docker(["-v", `${root}:/repo:ro`, IMAGE.osv, "scan", "source", "--format", "json", ...locks.flatMap((path) => ["-L", `/repo/${path}`])], { ok: [0, 1] });
  const problems = JSON.parse(raw.toString("utf8")).results.flatMap(({ source, packages: all }) =>
    all.flatMap(({ package: { name, version }, groups, vulnerabilities }) =>
      groups.map(({ ids, aliases = [], max_severity }) => {
        const fixes = vulnerabilities.filter(({ id }) => ids.includes(id)).flatMap(({ affected = [] }) => affected.filter((each) => each.package?.name === name).flatMap(({ ranges = [] }) => ranges.flatMap(({ events = [] }) => events.map(({ fixed }) => fixed)))).filter(Boolean);
        return { where: source.path.replace(/^\/repo\//, ""), name, version, ids: [...ids, ...aliases], severity: max_severity ? Number(max_severity) : null, fixed: fixes.at(-1) };
      }),
    ),
  );
  return { ...judge(problems), advice: "Update it (an override in pnpm-workspace.yaml for one that comes in through another), or say in scripts/security/accepted.mjs why it can't hurt here." };
}

async function python() {
  const lists = readdirSync(join(root, "sandbox/image")).filter((name) => name.endsWith("requirements.txt"));
  const script = `pip install -q --disable-pip-version-check --root-user-action=ignore pip-audit==${PIP_AUDIT} && for list in ${lists.join(" ")}; do echo "== $list"; pip-audit -r "/in/$list" --no-deps --disable-pip --progress-spinner off -f json 2>/dev/null || true; echo; done`;
  const raw = (await docker(["-v", `${join(root, "sandbox/image")}:/in:ro`, IMAGE.python, "sh", "-c", script])).toString("utf8");
  const parts = raw.split(/^== /m).slice(1);
  if (parts.length !== lists.length) throw new Error(`pip-audit answered for ${parts.length} of ${lists.length} lists`);
  const problems = parts.flatMap((part) => {
    const [name, ...rest] = part.split("\n");
    return JSON.parse(rest.join("\n")).dependencies.flatMap((each) =>
      (each.vulns ?? []).map(({ id, aliases = [], fix_versions = [] }) => ({ where: `sandbox/image/${name.trim()}`, name: each.name, version: each.version, ids: [id, ...aliases], severity: null, fixed: fix_versions.at(-1) })),
    );
  });
  return { ...judge(problems), advice: "Update it in its requirements file and rebuild the images (pnpm sandbox:build:full), or say in scripts/security/accepted.mjs why it can't hurt here." };
}

async function code() {
  const git = (...args) => run("git", ["-c", "safe.directory=*", ...args]).then((out) => out.toString("utf8").split("\0").filter(Boolean));
  const [tracked, gone] = [await git("ls-files", "-z", "-co", "--exclude-standard"), new Set(await git("ls-files", "-z", "-d"))];
  const files = [...new Set(tracked)].filter((path) => !gone.has(path) && !NOT_CODE.test(path));
  const { Readable, PassThrough } = await import("node:stream");
  // The files go in through a pipe: a folder shared from Windows is many times slower to read, and this way Semgrep sees nothing but them.
  const tar = spawn("tar", ["--null", "-T", "-", "-cf", "-"], { cwd: root, stdio: ["pipe", "pipe", "inherit"] });
  Readable.from([files.join("\0") + "\0"]).pipe(tar.stdin);
  // Executable, all of them: Semgrep knows a script without an extension by its first line, and reads that only when the file may be run (on Linux, in CI, they weren't).
  const scan = `mkdir /code && cd /code && tar xf - && chmod -R a+x . && semgrep scan --metrics=off --quiet --no-git-ignore ${RULES.map((each) => `--config ${each}`).join(" ")} ${CODE_RULES_OFF.map(({ rule }) => `--exclude-rule '${rule}'`).join(" ")} --severity ERROR --severity WARNING --json --timeout 90 --timeout-threshold 0 .`;
  const raw = await docker(["-i", IMAGE.semgrep, "sh", "-c", scan], { input: tar.stdout.pipe(new PassThrough()) });
  const { results, errors = [] } = JSON.parse(raw.toString("utf8"));
  // On a busy computer a rule can run out of time on a long file. What it didn't read isn't fine.
  const late = [...new Set(errors.filter(({ type }) => /timeout/i.test(JSON.stringify(type))).map(({ path }) => path))];
  if (late.length) throw new Error(`Semgrep ran out of time on ${late.join(", ")}. Run it again with less going on.`);
  const used = new Set();
  const found = [];
  let fine = 0;
  for (const { check_id, path, start, extra } of results) {
    const rule = check_id.split(".").at(-1);
    const line = (readFileSync(join(root, path), "utf8").split(/\r?\n/)[start.line - 1] ?? "").trim();
    const accepted = CODE.find((each) => each.rule === rule && (each.path instanceof RegExp ? each.path.test(path) : each.path === path) && (!each.line || line.includes(each.line)));
    if (accepted) {
      used.add(accepted);
      fine += 1;
    } else found.push(`${rule} in ${path}:${start.line}\n    ${line.slice(0, 160)}\n    ${extra.message.split("\n")[0].slice(0, 240)}`);
  }
  // `sometimes`: following data through a very long function, Semgrep gives up after a moment without saying so, and then doesn't find it.
  const stale = CODE.filter((each) => !used.has(each) && !each.sometimes).map((each) => `scripts/security/accepted.mjs accepts ${each.rule} in ${each.path}, which isn't there any more: take it out`);
  return { found: [...found, ...stale], listed: [`${files.length} files read; ${fine} findings are known and fine`], advice: "Fix it, or say in scripts/security/accepted.mjs why it's fine here." };
}

const CHECKS = { secrets, packages, python, code };
const chosen = process.argv.slice(2);
const unknown = chosen.filter((name) => !(name in CHECKS));
if (unknown.length) {
  console.error(`There's no check called ${unknown.join(", ")}. There are: ${Object.keys(CHECKS).join(", ")}.`);
  process.exit(2);
}
let failed = 0;
const names = chosen.length ? chosen : Object.keys(CHECKS);
// Side by side: they wait on the network more than on this machine.
const answers = await Promise.all(names.map((name) => CHECKS[name]().catch((error) => ({ error }))));
names.forEach((name, index) => {
  const { found = [], listed = [], advice, error } = answers[index];
  const bad = Boolean(error) || found.length > 0;
  if (bad) failed += 1;
  console.log(`${bad ? "FAIL" : "PASS"}  ${name}${error ? `: ${error.message}` : found.length ? `: ${found.length} to look at` : ""}`);
  for (const line of found) console.log(`  - ${line}`);
  if (found.length) console.log(`  ${advice}`);
  if (listed.length) console.log(listed.map((line) => `  · ${line}`).join("\n"));
  if (bad && process.env.GITHUB_ACTIONS) console.log(`::error title=Security ${name}::${(error?.message ?? found.join(" | ")).replace(/\s+/g, " ").slice(0, 900)}`);
});
process.exit(failed ? 1 : 0);
