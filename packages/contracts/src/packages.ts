/**
 * Adding a package to a room's project: where packages can be looked up, which of the room's folders can have one added, what someone should know about
 * a package first (a name that's nearly a well-known one, published today, known problems), and the command that adds it.
 */
import { z } from "zod";

import type { DependencyVulnerability } from "./dependencies.js";

/** `search`: it can look for words. The others only know a package by its exact name. */
export const PACKAGE_SOURCES = {
  npm: { label: "npm", search: true, page: (name: string) => `https://www.npmjs.com/package/${name}` },
  PyPI: { label: "PyPI", search: false, page: (name: string) => `https://pypi.org/project/${name}/` },
  "crates.io": { label: "crates.io", search: true, page: (name: string) => `https://crates.io/crates/${name}` },
  RubyGems: { label: "RubyGems", search: true, page: (name: string) => `https://rubygems.org/gems/${name}` },
  Packagist: { label: "Packagist", search: true, page: (name: string) => `https://packagist.org/packages/${name}` },
  Go: { label: "Go modules", search: false, page: (name: string) => `https://pkg.go.dev/${name}` },
} as const;
export type PackageSource = keyof typeof PACKAGE_SOURCES;
const SOURCES = Object.keys(PACKAGE_SOURCES) as [PackageSource, ...PackageSource[]];

/** What a name can be. It ends up in an address and in a command, so nothing else gets that far. */
const NAMES: Record<PackageSource, RegExp> = {
  npm: /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-zA-Z0-9~-][a-zA-Z0-9._~-]*$/,
  PyPI: /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?$/,
  "crates.io": /^[a-zA-Z][a-zA-Z0-9_-]*$/,
  RubyGems: /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/,
  Packagist: /^[a-z0-9]+(?:[_.-][a-z0-9]+)*\/[a-z0-9]+(?:(?:[_.]|-{1,2})[a-z0-9]+)*$/,
  Go: /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+(?:\/[a-zA-Z0-9_~-][a-zA-Z0-9._~-]*)*$/,
};
export const isPackageName = (source: PackageSource, name: string): boolean => name.length <= 214 && !name.includes("..") && !name.startsWith("-") && NAMES[source].test(name);
export const isPackageVersion = (version: string): boolean => /^[a-zA-Z0-9][a-zA-Z0-9.+!~_-]{0,99}$/.test(version);

export const PackageSearchInput = z.strictObject({ source: z.enum(SOURCES), q: z.string().trim().min(1).max(100) });
export type PackageSearchInput = z.infer<typeof PackageSearchInput>;
export const PackageLookupInput = z
  .strictObject({ source: z.enum(SOURCES), name: z.string().trim().min(1).max(214) })
  .refine(({ source, name }) => isPackageName(source, name), { message: "That isn't a name a package can have.", path: ["name"] });
export type PackageLookupInput = z.infer<typeof PackageLookupInput>;

/** How often it's fetched. Each registry counts in its own way, and two of them don't say. */
export type PackageDownloads = { count: number; per: "week" | "month" | "90 days" | "ever" } | null;
export type FoundPackage = { name: string; version: string | null; description: string; downloads: PackageDownloads };
export type PackageSearchResponse = { packages: FoundPackage[] };

export type PackageFacts = {
  source: PackageSource;
  name: string;
  version: string;
  description: string;
  license: string | null;
  downloads: PackageDownloads;
  /** When this version came out, and the package's first one: null when the registry didn't say. */
  published: string | null;
  firstPublished: string | null;
  /** Its maker says not to use it any more, in their own words or none. */
  deprecated: string | null;
  /** npm runs a script of the package's own when it's installed. */
  installScript: boolean;
  vulns: DependencyVulnerability[];
  /** Whether its known problems could be looked up. */
  checked: boolean;
};

/** "refuse": it can't be added from here. "stop": only after saying so again. "look" and "info" are to read. */
export type PackageNote = { level: "refuse" | "stop" | "look" | "info"; text: string };
export type PackageDetails = PackageFacts & { notes: PackageNote[]; lookalike: string | null };

/** The packages whose names are borrowed most, by what they're mistaken for. */
const WELL_KNOWN: Record<PackageSource, readonly string[]> = {
  npm: "react react-dom next vue angular svelte express fastify koa lodash underscore axios node-fetch request chalk commander yargs debug moment dayjs date-fns uuid typescript webpack vite rollup esbuild babel eslint prettier jest mocha vitest playwright puppeteer electron mongoose mongodb mysql mysql2 redis ioredis sequelize prisma knex zod dotenv cross-env nodemon ts-node socket.io graphql jquery bootstrap tailwindcss postcss sass bcrypt jsonwebtoken passport cors body-parser multer sharp three d3 discord.js ethers web3 openai langchain colors rxjs redux zustand immer".split(" "),
  PyPI: "requests numpy pandas scipy matplotlib flask django fastapi uvicorn pydantic sqlalchemy pytest boto3 botocore urllib3 setuptools beautifulsoup4 selenium scikit-learn tensorflow torch keras transformers openai langchain pillow opencv-python cryptography pyyaml jinja2 click colorama rich tqdm psycopg2 pymongo redis celery aiohttp httpx lxml python-dateutil pytz discord.py web3 paramiko gunicorn black ruff mypy streamlit gradio".split(" "),
  "crates.io": "serde serde_json tokio rand clap reqwest hyper axum actix-web anyhow thiserror tracing log env_logger regex chrono uuid futures async-trait itertools rayon syn quote proc-macro2 libc bytes diesel sqlx rocket warp tonic once_cell lazy_static".split(" "),
  RubyGems: "rails rack rake bundler rspec nokogiri puma sidekiq devise sinatra activesupport activerecord actionpack json pg mysql2 sqlite3 redis faraday httparty rubocop capybara factory_bot minitest thor bcrypt jwt pry".split(" "),
  Packagist: "laravel/framework symfony/symfony symfony/console guzzlehttp/guzzle monolog/monolog phpunit/phpunit doctrine/orm twig/twig league/flysystem ramsey/uuid nesbot/carbon predis/predis vlucas/phpdotenv slim/slim composer/composer fakerphp/faker".split(" "),
  Go: "github.com/gin-gonic/gin github.com/labstack/echo github.com/gorilla/mux github.com/gofiber/fiber github.com/stretchr/testify github.com/sirupsen/logrus github.com/spf13/cobra github.com/spf13/viper go.uber.org/zap gorm.io/gorm github.com/google/uuid github.com/redis/go-redis github.com/lib/pq github.com/jackc/pgx".split(" "),
};

/** One letter put in, left out or changed, or two that swapped places. */
function oneSlipApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return (x.length <= 1 && y.length <= 1) || (x.length === 2 && y.length === 2 && x[0] === y[1] && x[1] === y[0]);
}

/** The well-known package this one's name could be taken for, if any: `lodahs`, `reqeusts`, `python_dateutil2` written as another's. */
export function lookalikeOf(source: PackageSource, name: string): string | null {
  const plain = (text: string) => text.toLowerCase().replace(/[-_.]/g, "");
  // PyPI takes these as the same name, and npm's makers pick names that only differ in them.
  const same = (known: string) => (source === "PyPI" ? known === name.toLowerCase().replace(/[-_.]+/g, "-") : known === name);
  const known = WELL_KNOWN[source];
  if (known.some(same)) return null;
  // A short name is one letter away from many others.
  return known.find((one) => plain(one) === plain(name) || (one.length > 4 && oneSlipApart(one, name.toLowerCase()))) ?? null;
}

const DAY = 24 * 60 * 60_000;
const FEW: Record<NonNullable<PackageDownloads>["per"], number> = { week: 100, month: 400, "90 days": 1_000, ever: 1_000 };
/** Used so much that its name can't be a trap, whatever it looks like. */
const MANY: Record<NonNullable<PackageDownloads>["per"], number> = { week: 100_000, month: 400_000, "90 days": 1_000_000, ever: 5_000_000 };

const ago = (ms: number) => (ms < 60 * 60_000 ? "less than an hour ago" : ms < 2 * DAY ? `${Math.round(ms / (60 * 60_000))} hours ago` : `${Math.floor(ms / DAY)} days ago`);

/** What to know about a package before adding it, worst first. */
export function packageDetails(facts: PackageFacts, now = Date.now()): PackageDetails {
  const notes: PackageNote[] = [];
  const since = (date: string | null) => (date && !Number.isNaN(Date.parse(date)) ? now - Date.parse(date) : null);
  const used = facts.downloads;
  const wellUsed = used !== null && used.count >= MANY[used.per];
  const malicious = facts.vulns.filter((vuln) => vuln.id.startsWith("MAL-"));
  if (malicious.length) notes.push({ level: "refuse", text: "Reported as malicious: installing it runs somebody's harmful code." });
  // npm keeps the name of a package it took down, with nothing in it.
  else if (facts.source === "npm" && /-security(?:\.\d+)?$/.test(facts.version)) notes.push({ level: "refuse", text: "npm took this package down for being harmful, and only holds its name." });
  const lookalike = wellUsed ? null : lookalikeOf(facts.source, facts.name);
  if (lookalike) notes.push({ level: "stop", text: `Its name is nearly ${lookalike}, which far more people use. Check it's the one you mean.` });
  const known = facts.vulns.filter((vuln) => !vuln.id.startsWith("MAL-"));
  if (known.length) {
    const serious = known.some((vuln) => vuln.severity === "critical" || vuln.severity === "high");
    notes.push({ level: serious ? "stop" : "look", text: `${known.length === 1 ? "A known problem" : `${known.length} known problems`} in this version${serious ? ", serious" : ""}.` });
  }
  if (facts.deprecated !== null) notes.push({ level: "look", text: `Its maker says not to use it any more${facts.deprecated ? `: ${facts.deprecated}` : "."}` });
  const first = since(facts.firstPublished);
  const latest = since(facts.published);
  if (first !== null && first < 30 * DAY) notes.push({ level: "look", text: `A new package: first published ${ago(Math.max(first, 0))}.` });
  else if (latest !== null && latest < 3 * DAY) notes.push({ level: "look", text: `This version came out ${ago(Math.max(latest, 0))}. When somebody's account is taken over, it's usually noticed within days.` });
  if (used && used.count < FEW[used.per]) notes.push({ level: "look", text: "Hardly anyone uses it." });
  if (facts.installScript) notes.push({ level: "info", text: "Runs a script of its own when it's installed, here in the room's sandbox." });
  if (latest !== null && latest > 3 * 365 * DAY) notes.push({ level: "info", text: `No new version since ${new Date(facts.published!).getUTCFullYear()}.` });
  if (!facts.checked) notes.push({ level: "info", text: "Its known problems couldn't be looked up just now." });
  const order = ["refuse", "stop", "look", "info"];
  return { ...facts, lookalike, notes: notes.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level)) };
}

/** A folder of the room that a package can be added to. */
export type PackageProject = {
  source: PackageSource;
  /** "" for the room's top folder. */
  folder: string;
  /** The file that lists what it uses. It isn't there yet when `made` is false. */
  file: string;
  made: boolean;
  tool: "npm" | "pnpm" | "yarn" | "bun" | "pip" | "cargo" | "bundler" | "composer" | "go";
};

const LOCKS = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"], ["package-lock.json", "npm"]] as const;
const SKIPPED = new Set(["node_modules", "vendor", ".venv", "venv", "target", ".git", "dist", "build"]);

/** Where a package can be added, from the room's file names: the nearest to the top first. */
export function packageProjects(paths: readonly string[]): PackageProject[] {
  const all = new Set(paths.filter((path) => !path.split("/").slice(0, -1).some((part) => SKIPPED.has(part))));
  const projects: PackageProject[] = [];
  const add = (folder: string, file: string, source: PackageSource, tool: PackageProject["tool"], made = true) => projects.push({ source, folder, file, made, tool });
  for (const path of all) {
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, Math.max(slash, 0));
    const name = path.slice(slash + 1);
    if (name === "package.json") {
      // A workspace has one lock file at its top, for every package in it.
      let tool: PackageProject["tool"] = "npm";
      for (let at: string | null = folder; at !== null; at = at ? at.slice(0, Math.max(at.lastIndexOf("/"), 0)) : null) {
        const lock = LOCKS.find(([file]) => all.has(at ? `${at}/${file}` : file));
        if (lock) { tool = lock[1]; break; }
      }
      add(folder, path, "npm", tool);
    } else if (name === "requirements.txt") add(folder, path, "PyPI", "pip");
    else if (name === "Cargo.toml") add(folder, path, "crates.io", "cargo");
    else if (name === "Gemfile") add(folder, path, "RubyGems", "bundler");
    else if (name === "composer.json") add(folder, path, "Packagist", "composer");
    else if (name === "go.mod") add(folder, path, "Go", "go");
  }
  // A room of plain scripts has no such file yet. Adding its first package makes one.
  const has = (ending: RegExp) => [...all].some((path) => ending.test(path));
  if (!projects.some((one) => one.source === "PyPI") && has(/\.(?:py|ipynb)$/) && !has(/(?:^|\/)(?:pyproject\.toml|Pipfile)$/)) add("", "requirements.txt", "PyPI", "pip", false);
  if (!projects.some((one) => one.source === "npm") && has(/\.(?:[cm]?js|ts|jsx|tsx)$/)) add("", "package.json", "npm", "npm", false);
  const depth = (one: PackageProject) => (one.folder ? one.folder.split("/").length : 0);
  return projects.sort((a, b) => Number(b.made) - Number(a.made) || depth(a) - depth(b) || a.file.localeCompare(b.file));
}

/** The command that adds exactly the version that was looked at, or null for a name or a version no package can have. */
export function addPackageCommand(tool: PackageProject["tool"], source: PackageSource, name: string, version: string, dev = false): string | null {
  if (!isPackageName(source, name) || !isPackageVersion(version)) return null;
  const at = `'${name}@${version}'`;
  switch (tool) {
    case "npm": return `npm install ${dev ? "--save-dev " : ""}${at}`;
    case "pnpm": return `npx --yes pnpm add ${dev ? "--save-dev " : ""}${at}`;
    case "yarn": return `npx --yes yarn add ${dev ? "--dev " : ""}${at}`;
    case "bun": return `npx --yes bun add ${dev ? "--dev " : ""}${at}`;
    case "pip": return `pip install '${name}==${version}'`;
    case "cargo": return `cargo add ${dev ? "--dev " : ""}${at} && cargo fetch`;
    // In the project's own folder, as its install command does (detect-app.ts): the server's gems can't be written to.
    case "bundler": return `BUNDLE_PATH=vendor/bundle bundle add '${name}' --version '~> ${version}'${dev ? " --group development" : ""}`;
    case "composer": return `composer require ${dev ? "--dev " : ""}'${name}:^${version.replace(/^v/, "")}'`;
    case "go": return `go get ${at}`;
  }
}
/** pip and go have one list for everything. */
export const hasDevPackages = (tool: PackageProject["tool"]): boolean => tool !== "pip" && tool !== "go";

/**
 * requirements.txt with this package at this version: pip doesn't write the file itself. Its line is changed when it's there already. Null for a file
 * that names each package's hash: a tool made it, and pip would refuse a line without one.
 */
export function withRequirement(text: string, name: string, version: string): string | null {
  if (/--hash[= ]/.test(text)) return null;
  const same = (one: string) => one.toLowerCase().replace(/[-_.]+/g, "-");
  const end = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => {
    const found = line.length < 500 ? /^\s*([a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?)\s*(\[[^\]]*\])?\s*(?:[=<>!~;#]|$)/.exec(line) : null;
    return found !== null && same(found[1]!) === same(name);
  });
  if (at >= 0) {
    // What it asks for besides the version stays: its extras, when it applies, and a note.
    const extras = /^\s*[^\s[=<>!~;#]+\s*(\[[^\]]*\])/.exec(lines[at]!)?.[1] ?? "";
    const rest = /\s*(?:;|\s#).*$/.exec(lines[at]!)?.[0] ?? "";
    lines[at] = `${name}${extras}==${version}${rest}`;
    return lines.join(end);
  }
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return [...lines, `${name}==${version}`, ""].join(end);
}

/**
 * How the project's own list asks for a package: for the program itself, or only for developing it. Null when it doesn't: those in a lock file alone
 * came with another package, and go up with that.
 */
export function listedAs(source: PackageSource, list: string, name: string): "main" | "dev" | null {
  if (source === "npm" || source === "Packagist") {
    try {
      const all = JSON.parse(list) as Record<string, object | null | undefined> | null;
      const within = (part: string) => Object.hasOwn(all?.[part] ?? {}, name);
      return ["dependencies", "optionalDependencies", "require"].some(within) ? "main" : ["devDependencies", "require-dev"].some(within) ? "dev" : null;
    } catch {
      return null;
    }
  }
  // The name as a word of its own in a line: flask isn't in flask-login. Cargo writes serde.workspace too.
  const plain = (text: string) => (source === "PyPI" ? text.toLowerCase().replace(/[-_.]+/g, "-") : text);
  const wanted = plain(name);
  const after = ` \t"'=<>~!;,[${source === "crates.io" ? "." : ""}`;
  const asks = (text: string) => {
    const line = plain(text);
    for (let at = line.indexOf(wanted); at >= 0; at = line.indexOf(wanted, at + 1)) {
      if ((at === 0 || ` \t"'`.includes(line[at - 1]!)) && (at + wanted.length === line.length || after.includes(line[at + wanted.length]!))) return true;
    }
    return false;
  };
  let section = "";
  for (const line of list.split(/\r?\n/)) {
    if (line.length >= 500 || /^\s*#/.test(line) || (source === "Go" && /\/\/ indirect/.test(line))) continue;
    // Cargo.toml's parts. Only those that list packages count: [package] has a name of its own.
    if (source === "crates.io" && /^\s*\[/.test(line)) section = line.replace(/[\s[\]]/g, "");
    else if (asks(line) && (source !== "crates.io" || /dependencies$/.test(section))) return /dev-dependencies$/.test(section) ? "dev" : "main";
  }
  return null;
}

/** The command that takes one the project already asks for to this version. */
export function updatePackageCommand(tool: PackageProject["tool"], source: PackageSource, name: string, version: string, dev: boolean): string | null {
  const add = addPackageCommand(tool, source, name, version, dev && hasDevPackages(tool));
  // Bundler refuses to add a gem twice. Its own update keeps to what the Gemfile allows.
  return add && tool === "bundler" ? `BUNDLE_PATH=vendor/bundle bundle update --conservative '${name}'` : add;
}
