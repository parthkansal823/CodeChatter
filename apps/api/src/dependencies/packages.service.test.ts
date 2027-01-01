/** Looking a package up, with the registries stood in for: what's asked, what's kept, what each one's answer becomes, and answers that can't be used. */
import { BadGatewayException, NotFoundException } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DependenciesService } from "./dependencies.service.js";
import { PackagesService } from "./packages.service.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asked: string[] = [];
let answers: Record<string, () => Response | Promise<Response>> = {};
beforeEach(() => {
  asked.length = 0;
  answers = { "https://api.osv.dev/v1/querybatch": () => json({ results: [{}] }) };
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
    asked.push(String(url));
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return (answers[String(url)] ?? (() => json("Not Found", 404)))();
  }));
});
afterEach(() => void vi.unstubAllGlobals());
const service = () => new PackagesService(new DependenciesService());

const NPM = "https://registry.npmjs.org";
const npmFound = (name: string, version: string, weekly: number, date = "2024-05-01T00:00:00.000Z") => ({ downloads: { weekly }, package: { name, version, description: "Dates,\n in one\u202e line", date, license: "MIT" } });

describe("npm", () => {
  it("is searched once for everyone who asks the same", async () => {
    answers[`${NPM}/-/v1/search?text=date%20format&size=12`] = () => json({ objects: [npmFound("dayjs", "1.11.13", 20_000_000), { ...npmFound("x", "1.0.0", 1), package: { ...npmFound("x", "1.0.0", 1).package, name: "x; id" } }] });
    const packages = service();
    const [one, two] = await Promise.all([packages.search("npm", "date format"), packages.search("npm", "Date format")]);
    // A name that isn't one would end up in a command.
    expect(one).toEqual({ packages: [{ name: "dayjs", version: "1.11.13", description: "Dates, in one line", downloads: { count: 20_000_000, per: "week" } }] });
    expect(two).toEqual(one);
    expect(asked).toHaveLength(1);
  });

  it("puts the one with exactly that name first, also one its search leaves out", async () => {
    const wide = (q: string, ...names: string[]) => (answers[`${NPM}/-/v1/search?text=${q}&size=12`] = () => json({ objects: names.map((name) => npmFound(name, "1.0.0", 50_000)) }));
    wide("left-pad", "pad-left", "lpad");
    answers[`${NPM}/left-pad/latest`] = () => json({ name: "left-pad", version: "1.3.0", deprecated: "use String.prototype.padStart()" });
    answers["https://api.npmjs.org/downloads/point/last-week/left-pad"] = () => json({ downloads: 1_600_000 });
    const packages = service();
    const { packages: found } = await packages.search("npm", "left-pad");
    expect(found.map((one) => one.name)).toEqual(["left-pad", "pad-left", "lpad"]);
    expect(found[0]?.downloads).toEqual({ count: 1_600_000, per: "week" });
    wide("lpad", "pad-left", "lpad");
    expect((await packages.search("npm", "lpad")).packages.map((one) => one.name)).toEqual(["lpad", "pad-left"]);
    // None has that name, or npm doesn't answer about it: what was found is still shown.
    wide("padder", "lpad");
    answers[`${NPM}/padder/latest`] = () => json({}, 500);
    expect((await packages.search("npm", "padder")).packages.map((one) => one.name)).toEqual(["lpad"]);
  });

  it("gives the newest version's facts, without the whole history of a well-used package", async () => {
    answers[`${NPM}/@types%2fnode/latest`] = () => json({ name: "@types/node", version: "24.1.0", description: "Types", license: { type: "MIT" }, scripts: { test: "x" } });
    answers[`${NPM}/-/v1/search?text=%40types%2Fnode&size=20`] = () => json({ objects: [npmFound("other", "1.0.0", 5), npmFound("@types/node", "24.1.0", 9_000_000)] });
    const found = await service().details("npm", "@types/node");
    expect(found).toMatchObject({ source: "npm", name: "@types/node", version: "24.1.0", license: "MIT", downloads: { count: 9_000_000, per: "week" }, published: "2024-05-01T00:00:00.000Z", firstPublished: null, installScript: false, checked: true, notes: [] });
    expect(asked).not.toContain(`${NPM}/@types%2fnode`);
  });

  it("reads the history of one few people use, or whose newest version the search doesn't know yet", async () => {
    answers[`${NPM}/lodahs/latest`] = () => json({ name: "lodahs", version: "1.0.1", deprecated: "no longer\nkept", scripts: { postinstall: "node x.js" } });
    answers[`${NPM}/-/v1/search?text=lodahs&size=20`] = () => json({ objects: [npmFound("lodahs", "1.0.0", 7)] });
    const now = Date.now();
    answers[`${NPM}/lodahs`] = () => json({ time: { created: new Date(now - 5 * 86_400_000).toISOString(), "1.0.1": new Date(now - 3_600_000).toISOString() } });
    const found = await service().details("npm", "lodahs");
    expect(found).toMatchObject({ lookalike: "lodash", installScript: true, deprecated: "no longer kept", published: new Date(now - 3_600_000).toISOString() });
    expect(found.notes.map((note) => note.level)).toEqual(["stop", "look", "look", "look", "info"]);
  });

  it("is refused when it's reported as malicious", async () => {
    answers[`${NPM}/evil/latest`] = () => json({ name: "evil", version: "1.0.0" });
    answers["https://api.osv.dev/v1/querybatch"] = () => json({ results: [{ vulns: [{ id: "MAL-2026-7" }] }] });
    answers["https://api.osv.dev/v1/vulns/MAL-2026-7"] = () => json({ id: "MAL-2026-7", summary: "Malicious code in evil", affected: [{ package: { ecosystem: "npm", name: "evil" } }] });
    const found = await service().details("npm", "evil");
    expect(found.vulns).toMatchObject([{ id: "MAL-2026-7", severity: "critical" }]);
    expect(found.notes[0]?.level).toBe("refuse");
  });
});

describe("the other registries", () => {
  it("PyPI: a name alone, its first and newest files, and a licence that isn't a whole text", async () => {
    answers["https://pypi.org/pypi/ruamel-yaml/json"] = () => json({
      info: { name: "ruamel.yaml", version: "0.18.0", summary: "YAML", license: "MIT License\n".repeat(50), license_expression: null, yanked: false },
      releases: { "0.1": [{ upload_time_iso_8601: "2014-11-01T00:00:00Z" }], "0.18.0": [{ upload_time_iso_8601: "2024-02-02T00:00:00Z" }, { upload_time_iso_8601: "2024-02-01T00:00:00Z" }], "0.2": [] },
    });
    const packages = service();
    expect(await packages.details("PyPI", "Ruamel.YAML")).toMatchObject({ name: "ruamel.yaml", version: "0.18.0", license: null, downloads: null, published: "2024-02-01T00:00:00.000Z", firstPublished: "2014-11-01T00:00:00.000Z" });
    expect(await packages.search("PyPI", "Ruamel.YAML")).toEqual({ packages: [{ name: "ruamel.yaml", version: "0.18.0", description: "YAML", downloads: null }] });
    expect(await packages.search("PyPI", "no-such-package")).toEqual({ packages: [] });
    // Words aren't a name, and nobody is asked.
    const before = asked.length;
    expect(await packages.search("PyPI", "read yaml files")).toEqual({ packages: [] });
    expect(asked).toHaveLength(before);
  });

  it("crates.io: the newest finished version, one request a second", async () => {
    const crate = { id: "serde", description: "Serialising", max_stable_version: "1.0.228", max_version: "2.0.0-rc1", recent_downloads: 90_000_000, created_at: "2014-12-05T20:20:39Z" };
    answers["https://crates.io/api/v1/crates?per_page=12&q=serde"] = () => json({ crates: [crate] });
    answers["https://crates.io/api/v1/crates/serde"] = () => json({ crate, versions: [{ num: "2.0.0-rc1" }, { num: "1.0.228", created_at: "2025-09-27T00:00:00Z", license: "MIT OR Apache-2.0", yanked: false }] });
    const packages = service();
    const started = Date.now();
    await packages.search("crates.io", "serde");
    expect(await packages.details("crates.io", "serde")).toMatchObject({ version: "1.0.228", license: "MIT OR Apache-2.0", published: "2025-09-27T00:00:00.000Z", downloads: { count: 90_000_000, per: "90 days" } });
    expect(Date.now() - started).toBeGreaterThan(900);
  });

  it("RubyGems and Packagist", async () => {
    answers["https://rubygems.org/api/v1/gems/csv.json"] = () => json({ name: "csv", version: "3.4.0", info: "CSV", downloads: 249_000_000, licenses: ["Ruby", "BSD-2-Clause"], version_created_at: "2025-12-24T12:19:53Z" });
    answers["https://rubygems.org/api/v1/versions/csv.json"] = () => json([{ created_at: "2025-12-24T12:19:53Z" }, { created_at: "2017-05-11T01:24:31Z" }]);
    expect(await service().details("RubyGems", "csv")).toMatchObject({ license: "Ruby, BSD-2-Clause", downloads: { per: "ever" }, firstPublished: "2017-05-11T01:24:31.000Z" });
    answers["https://packagist.org/packages/old/mail.json"] = () => json({ package: { name: "old/mail", description: "Mail", time: "2012-01-01T00:00:00+00:00", downloads: { monthly: 9_000 }, abandoned: "symfony/mailer" } });
    answers["https://repo.packagist.org/p2/old/mail.json"] = () => json({ packages: { "old/mail": [{ version: "v6.3.0", time: "2021-10-18T15:26:12+00:00", license: ["MIT"] }, { version: "v6.2.0" }] } });
    expect(await service().details("Packagist", "old/mail")).toMatchObject({ version: "v6.3.0", deprecated: "Use symfony/mailer instead.", downloads: { count: 9_000, per: "month" } });
  });

  it("Go: a capital in a name, and OSV asked without the v", async () => {
    answers["https://proxy.golang.org/github.com/!burnt!sushi/toml/@latest"] = () => json({ Version: "v1.6.0", Time: "2025-12-18T12:15:22Z" });
    expect(await service().details("Go", "github.com/BurntSushi/toml")).toMatchObject({ name: "github.com/BurntSushi/toml", version: "v1.6.0", checked: true });
    const query = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/querybatch"))![1]!.body as string;
    expect(JSON.parse(query).queries).toEqual([{ package: { ecosystem: "Go", name: "github.com/BurntSushi/toml" }, version: "1.6.0" }]);
  });
});

describe("an answer that can't be used", () => {
  it("says which registry, and isn't kept", async () => {
    const packages = service();
    await expect(packages.details("npm", "nothing-here")).rejects.toThrow(NotFoundException);
    answers["https://rubygems.org/api/v1/search.json?query=x"] = () => json({}, 500);
    await expect(packages.search("RubyGems", "x")).rejects.toThrow(new BadGatewayException("Couldn't ask RubyGems. Try again in a minute."));
    answers["https://rubygems.org/api/v1/search.json?query=x"] = () => json([]);
    expect(await packages.search("RubyGems", "x")).toEqual({ packages: [] });
  });

  it("is given up when it never ends", async () => {
    let sent = 0;
    answers["https://pypi.org/pypi/huge/json"] = () => new Response(new ReadableStream({ pull: (out) => { sent += 1; out.enqueue(new Uint8Array(1024 * 1024)); } }));
    await expect(service().details("PyPI", "huge")).rejects.toThrow(BadGatewayException);
    expect(sent).toBeLessThan(20);
  });

  it("is refused when its version isn't one", async () => {
    answers["https://proxy.golang.org/example.com/x/@latest"] = () => json({ Version: "v1'; id; '" });
    await expect(service().details("Go", "example.com/x")).rejects.toThrow(NotFoundException);
  });

  it("without the vulnerability database, still says what the registry knows", async () => {
    answers[`${NPM}/quiet/latest`] = () => json({ name: "quiet", version: "1.0.0" });
    answers["https://api.osv.dev/v1/querybatch"] = () => json({}, 503);
    const packages = service();
    const found = await packages.details("npm", "quiet");
    expect(found).toMatchObject({ checked: false, vulns: [] });
    expect(found.notes.at(-1)?.text).toMatch(/couldn't be looked up/);
    // And that isn't kept: it's asked again once it's back.
    answers["https://api.osv.dev/v1/querybatch"] = () => json({ results: [{}] });
    expect(await packages.details("npm", "quiet")).toMatchObject({ checked: true });
  });
});
