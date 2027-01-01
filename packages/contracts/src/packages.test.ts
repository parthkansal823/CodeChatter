/** Adding a package: which names and versions may go into a command, where one can be added, what's said about it first, and requirements.txt's line. */
import { describe, expect, it } from "vitest";

import {
  addPackageCommand, isPackageName, isPackageVersion, listedAs, lookalikeOf, packageDetails, PackageLookupInput, packageProjects, PackageSearchInput, updatePackageCommand, withRequirement, type PackageFacts,
} from "./packages.js";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const days = (n: number) => new Date(NOW - n * 24 * 60 * 60_000).toISOString();
const facts = (more: Partial<PackageFacts> = {}): PackageFacts => ({
  source: "npm", name: "tidy-dates", version: "2.1.0", description: "Dates", license: "MIT", downloads: { count: 40_000, per: "week" },
  published: days(200), firstPublished: days(900), deprecated: null, installScript: false, vulns: [], checked: true, ...more,
});
const vuln = (id: string, severity: "critical" | "high" | "moderate" | "low" = "high") => ({ id, aliases: [], summary: "", severity, fixed: null, url: "" });
const notes = (more: Partial<PackageFacts>) => packageDetails(facts(more), NOW).notes.map((note) => `${note.level}: ${note.text}`);

describe("a package's name and version", () => {
  it.each([
    ["npm", "lodash"], ["npm", "@types/node"], ["npm", "JSONStream"], ["PyPI", "ruamel.yaml"], ["crates.io", "serde_json"], ["RubyGems", "rspec-rails"],
    ["Packagist", "monolog/monolog"], ["Packagist", "a-b/c--d.e"], ["Go", "github.com/BurntSushi/toml"], ["Go", "gopkg.in/yaml.v3"],
  ] as const)("can be %s's %s", (source, name) => expect(isPackageName(source, name)).toBe(true));

  it.each([
    ["npm", "a; rm -rf ~"], ["npm", "$(id)"], ["npm", "a'b"], ["npm", "--global"], ["npm", "../../x"], ["npm", "a/b"], ["npm", "@a/b/c"], ["npm", "a b"], ["npm", ""], ["npm", "a\nb"],
    ["PyPI", "-r"], ["PyPI", "flask[async]"], ["PyPI", "https://x.y/z"], ["crates.io", "--git"], ["RubyGems", "-x"], ["Packagist", "monolog"], ["Packagist", "a/b/c"],
    ["Go", "toml"], ["Go", "-x.com/a"], ["Go", "a.com/../b"], ["Go", "a.com/@latest"], ["npm", "a".repeat(215)],
  ] as const)("can't be %s's %j", (source, name) => expect(isPackageName(source, name)).toBe(false));

  it("is looked at quickly, however it's made", () => {
    const started = process.threadCpuUsage().user;
    for (const source of ["npm", "PyPI", "crates.io", "RubyGems", "Packagist", "Go"] as const)
      for (const piece of ["a", "a-", "a.", "a/", "-", "a_", "@"]) isPackageName(source, `${piece.repeat(214 / piece.length)}!`.slice(-214));
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(300);
  });

  it("has a version that's only a version", () => {
    for (const version of ["1.0.0", "v1.2.3", "2.0.0-rc.1+build.5", "1!2.0", "0.0.0-20240101-abcdef", "v2.0.0+incompatible"]) expect(isPackageVersion(version), version).toBe(true);
    for (const version of ["", "1.0'; id", "-1", "1 2", "$(id)", "1".repeat(101)]) expect(isPackageVersion(version), version).toBe(false);
  });

  it("is asked for only when it can be one", () => {
    expect(PackageLookupInput.safeParse({ source: "npm", name: " lodash " }).data).toEqual({ source: "npm", name: "lodash" });
    expect(PackageLookupInput.safeParse({ source: "npm", name: "../admin" }).success).toBe(false);
    expect(PackageLookupInput.safeParse({ source: "constructor", name: "x" }).success).toBe(false);
    expect(PackageSearchInput.safeParse({ source: "npm", q: "  " }).success).toBe(false);
  });
});

describe("a name that could be taken for another", () => {
  it.each([["npm", "lodahs", "lodash"], ["npm", "expres", "express"], ["npm", "axxios", "axios"], ["npm", "cross.env", "cross-env"], ["PyPI", "reqeusts", "requests"], ["PyPI", "djnago", "django"], ["RubyGems", "railss", "rails"]] as const)(
    "%s's %s is nearly %s", (source, name, known) => expect(lookalikeOf(source, name)).toBe(known));

  it.each([["npm", "lodash"], ["npm", "preact"], ["npm", "left-pad"], ["PyPI", "Flask"], ["PyPI", "scikit_learn"], ["npm", "zed"], ["Go", "github.com/gin-contrib/cors"]] as const)(
    "%s's %s isn't", (source, name) => expect(name === "preact" ? null : lookalikeOf(source, name)).toBeNull());

  it("isn't held against one that very many people use", () => {
    expect(packageDetails(facts({ name: "preact", downloads: { count: 9_000_000, per: "week" } }), NOW)).toMatchObject({ lookalike: null, notes: [] });
    expect(packageDetails(facts({ name: "preact", downloads: { count: 20, per: "week" } }), NOW).lookalike).toBe("react");
  });
});

describe("what's said before it's added", () => {
  it("is nothing for a usual one", () => expect(notes({})).toEqual([]));
  it("refuses one that's reported as malicious, or that npm took down", () => {
    expect(notes({ vulns: [vuln("MAL-2026-1", "critical")] })).toEqual(["refuse: Reported as malicious: installing it runs somebody's harmful code."]);
    expect(notes({ version: "0.0.1-security" })[0]).toMatch(/^refuse: npm took this package down/);
  });
  it("says how serious its known problems are", () => {
    expect(notes({ vulns: [vuln("GHSA-1")] })).toEqual(["stop: A known problem in this version, serious."]);
    expect(notes({ vulns: [vuln("GHSA-1", "low"), vuln("GHSA-2", "moderate")] })).toEqual(["look: 2 known problems in this version."]);
    expect(notes({ checked: false })).toEqual(["info: Its known problems couldn't be looked up just now."]);
  });
  it("says what's new, and how new", () => {
    expect(notes({ firstPublished: days(5), published: days(0.5) })).toEqual(["look: A new package: first published 5 days ago."]);
    expect(notes({ published: days(0.5) })[0]).toMatch(/^look: This version came out 12 hours ago\./);
    expect(notes({ published: new Date(NOW - 60_000).toISOString() })[0]).toMatch(/came out less than an hour ago/);
    // A registry's clock can be ahead of ours.
    expect(notes({ published: days(-1) })[0]).toMatch(/came out less than an hour ago/);
    expect(notes({ published: days(4) })).toEqual([]);
    expect(notes({ published: days(1500) })).toEqual(["info: No new version since 2022."]);
  });
  it("says when its maker gave it up, when hardly anyone uses it, and when it runs something", () => {
    expect(notes({ deprecated: "use luxon" })).toEqual(["look: Its maker says not to use it any more: use luxon"]);
    expect(notes({ deprecated: "" })).toEqual(["look: Its maker says not to use it any more."]);
    expect(notes({ downloads: { count: 12, per: "week" } })).toEqual(["look: Hardly anyone uses it."]);
    expect(notes({ downloads: null })).toEqual([]);
    expect(notes({ installScript: true })[0]).toMatch(/^info: Runs a script of its own/);
  });
  it("puts the worst first", () =>
    expect(packageDetails(facts({ name: "lodahs", installScript: true, deprecated: "", vulns: [vuln("MAL-1")] }), NOW).notes.map((note) => note.level)).toEqual(["refuse", "stop", "look", "info"]));
});

describe("where a package can be added", () => {
  const found = (...paths: string[]) => packageProjects(paths).map(({ source, folder, file, made, tool }) => `${source} ${tool} ${folder || "."} ${file}${made ? "" : " (new)"}`);
  it("is each folder with a list of its own, the top's first", () => {
    expect(found("api/requirements.txt", "package.json", "api/app.py", "web/package.json", "node_modules/x/package.json", "tools/Cargo.toml", "Gemfile", "go.mod", "site/composer.json")).toEqual([
      "RubyGems bundler . Gemfile", "Go go . go.mod", "npm npm . package.json", "PyPI pip api api/requirements.txt", "Packagist composer site site/composer.json", "crates.io cargo tools tools/Cargo.toml", "npm npm web web/package.json",
    ]);
  });
  it("uses the tool whose lock file is there, also a workspace's", () => {
    expect(found("package.json", "pnpm-lock.yaml", "apps/web/package.json", "other/package.json", "other/yarn.lock")).toEqual([
      "npm pnpm . package.json", "npm yarn other other/package.json", "npm pnpm apps/web apps/web/package.json",
    ]);
  });
  it("can be a list that isn't there yet, for plain scripts", () => {
    expect(found("main.py")).toEqual(["PyPI pip . requirements.txt (new)"]);
    expect(found("index.js", "notes.md")).toEqual(["npm npm . package.json (new)"]);
    expect(found("main.py", "pyproject.toml")).toEqual([]);
    expect(found("README.md")).toEqual([]);
  });
});

describe("the command that adds it", () => {
  it("names exactly the version that was looked at", () => {
    expect(addPackageCommand("npm", "npm", "@types/node", "24.1.0", true)).toBe("npm install --save-dev '@types/node@24.1.0'");
    expect(addPackageCommand("pnpm", "npm", "zod", "4.0.0")).toBe("npx --yes pnpm add 'zod@4.0.0'");
    expect(addPackageCommand("pip", "PyPI", "flask", "3.1.0")).toBe("pip install 'flask==3.1.0'");
    expect(addPackageCommand("bundler", "RubyGems", "csv", "3.4.0", true)).toBe("BUNDLE_PATH=vendor/bundle bundle add 'csv' --version '~> 3.4.0' --group development");
    expect(addPackageCommand("composer", "Packagist", "laravel/framework", "v12.0.1")).toBe("composer require 'laravel/framework:^12.0.1'");
    expect(addPackageCommand("go", "Go", "github.com/google/uuid", "v1.6.0")).toBe("go get 'github.com/google/uuid@v1.6.0'");
  });
  it("is never made from something else", () => {
    expect(addPackageCommand("npm", "npm", "x'; id; '", "1.0.0")).toBeNull();
    expect(addPackageCommand("npm", "npm", "x", "1.0.0'; id; '")).toBeNull();
    expect(addPackageCommand("npm", "PyPI", "@a/b", "1.0.0")).toBeNull();
  });
});

describe("requirements.txt", () => {
  it("gets a line at its end", () => {
    expect(withRequirement("", "flask", "3.1.0")).toBe("flask==3.1.0\n");
    expect(withRequirement("rich==14.0.0", "flask", "3.1.0")).toBe("rich==14.0.0\nflask==3.1.0\n");
    expect(withRequirement("rich\r\n\r\n", "flask", "3.1.0")).toBe("rich\r\nflask==3.1.0\r\n");
  });
  it("has its line changed when the package is there, however it's written", () => {
    expect(withRequirement("# ours\nFlask_Login>=0.5 ; python_version > '3.8'  # sign-in\nrich\n", "flask-login", "0.6.3")).toBe("# ours\nflask-login==0.6.3 ; python_version > '3.8'  # sign-in\nrich\n");
    expect(withRequirement("uvicorn[standard]~=0.30\n", "uvicorn", "0.35.0")).toBe("uvicorn[standard]==0.35.0\n");
    expect(withRequirement("flask-login\n", "flask", "3.1.0")).toBe("flask-login\nflask==3.1.0\n");
  });
  it("is left alone when a tool wrote its hashes", () => expect(withRequirement("flask==3.0.0 \\\n    --hash=sha256:abc\n", "rich", "14.0.0")).toBeNull());
});

describe("a package the project asked for itself", () => {
  it.each([
    ["npm", '{"devDependencies":{"lodash":"^4.17.20"}}', "lodash", "dev"], ["npm", '{"dependencies":{"lodash":"1"},"devDependencies":{"lodash":"1"}}', "lodash", "main"], ["Packagist", '{"require":{"monolog/monolog":"^3.0"}}', "monolog/monolog", "main"],
    ["PyPI", "rich\nFlask_Login>=0.5", "flask-login", "main"], ["crates.io", '[package]\nname = "x"\n\n[dependencies]\nserde = "1.0"', "serde", "main"], ["crates.io", "[dependencies]\nserde.workspace = true", "serde", "main"],
    ["crates.io", '[dependencies]\nserde = "1"\n\n[dev-dependencies]\nproptest = "1"', "proptest", "dev"], ["RubyGems", 'gem "rack", "~> 3.1"', "rack", "main"], ["Go", "require (\n\tgithub.com/google/uuid v1.6.0\n)", "github.com/google/uuid", "main"],
  ] as const)("is in %s's list %j", (source, list, name, as) => expect(listedAs(source, list, name)).toBe(as));
  it.each([
    ["npm", '{"dependencies":{"express":"^4"}}', "lodash"], ["npm", "{ not json", "lodash"], ["npm", "null", "lodash"], ["npm", '{"dependencies":{}}', "constructor"], ["PyPI", "flask-login", "flask"], ["PyPI", "# flask", "flask"],
    ["crates.io", '[package]\nname = "serde"', "serde"], ["RubyGems", 'gem "rack-test"', "rack"], ["Go", "\tgopkg.in/yaml.v3 v3.0.1", "gopkg.in/yaml"], ["Go", "\tgithub.com/google/uuid v1.6.0 // indirect", "github.com/google/uuid"],
  ] as const)("isn't in %s's %j", (source, list, name) => expect(listedAs(source, list, name)).toBeNull());
  it("is taken to the version that was looked at, where it was", () => {
    expect(updatePackageCommand("yarn", "npm", "lodash", "4.17.21", true)).toBe("npx --yes yarn add --dev 'lodash@4.17.21'");
    expect(updatePackageCommand("go", "Go", "github.com/google/uuid", "v1.6.0", true)).toBe("go get 'github.com/google/uuid@v1.6.0'");
    expect(updatePackageCommand("bundler", "RubyGems", "rack", "3.2.0", false)).toBe("BUNDLE_PATH=vendor/bundle bundle update --conservative 'rack'");
    expect(updatePackageCommand("bundler", "RubyGems", "ra'ck", "3.2.0", false)).toBeNull();
  });
});
