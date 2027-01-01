/**
 * The public package registries: looking for a package, and what each says about one. Only names that a package can have get here (contracts/packages.ts),
 * the addresses are fixed, redirects aren't followed, and an answer has a largest size and a longest wait.
 */
import type { FoundPackage, PackageDownloads, PackageFacts, PackageSource } from "@codechatter/contracts";
import { z } from "zod";

/** What a registry says of one package, before its known problems are looked up. */
export type RegistryFacts = Omit<PackageFacts, "source" | "vulns" | "checked">;
export class NoSuchPackage extends Error {}

const WAIT_MS = 12_000;
const LARGEST = 12 * 1024 * 1024;

/** crates.io asks for no more than one request a second from anyone, and every room shares ours. */
const CRATES_GAP_MS = 1000;
let cratesNext = 0;
async function cratesTurn(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, cratesNext);
  if (at - now > 8 * CRATES_GAP_MS) throw new Error("crates.io has enough waiting.");
  cratesNext = at + CRATES_GAP_MS;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

async function ask<T>(url: string, shape: z.ZodType<T>, largest = LARGEST): Promise<T> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(WAIT_MS), headers: { accept: "application/json", "user-agent": "package-lookup" } });
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    throw new NoSuchPackage();
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`The registry answered ${response.status}.`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > largest) throw new Error("The registry's answer is too long.");
    chunks.push(chunk);
  }
  return shape.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

/** One line of somebody else's text, of a length that fits. */
const line = (text: unknown, most = 300): string => {
  const plain = typeof text === "string" ? text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim() : "";
  return plain.length > most ? `${plain.slice(0, most - 1).trimEnd()}…` : plain;
};
const Text = z.string().nullish();
const Count = z.number().nonnegative().nullish();
const per = (count: number | null | undefined, each: NonNullable<PackageDownloads>["per"]): PackageDownloads => (typeof count === "number" ? { count, per: each } : null);
/** Dates that can't be read are as good as none. */
const date = (value: string | null | undefined): string | null => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
const earliest = (dates: Array<string | null | undefined>): string | null => dates.map(date).filter((one): one is string => one !== null).sort()[0] ?? null;

const NpmSearch = z.object({
  objects: z.array(z.object({
    downloads: z.object({ weekly: Count }).partial().nullish(),
    package: z.object({ name: z.string(), version: z.string(), description: Text, date: Text, license: z.unknown().optional() }),
  })),
});
const npmSearch = (text: string, size: number) => ask(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=${size}`, NpmSearch);

const npm = {
  search: async (q: string): Promise<FoundPackage[]> =>
    (await npmSearch(q, 12)).objects.map(({ package: found, downloads }) => ({
      name: found.name, version: found.version, description: line(found.description), downloads: per(downloads?.weekly, "week"),
    })),
  facts: async (name: string): Promise<RegistryFacts> => {
    const at = `https://registry.npmjs.org/${name.replace("/", "%2f")}`;
    const [latest, found] = await Promise.all([
      ask(`${at}/latest`, z.object({ name: z.string(), version: z.string(), description: Text, license: z.unknown().optional(), deprecated: z.unknown().optional(), scripts: z.record(z.string(), z.unknown()).nullish() })),
      npmSearch(name, 20).then(({ objects }) => objects.find((one) => one.package.name === name) ?? null, () => null),
    ]);
    // Its search doesn't know every package: those their makers gave up, for one.
    const weekly = found?.downloads?.weekly ?? (await ask(`https://api.npmjs.org/downloads/point/last-week/${name}`, z.object({ downloads: Count })).then((answer) => answer.downloads, () => null));
    const downloads = per(weekly, "week");
    // The whole history has both dates, and is tens of megabytes for a well-used package. Those are old, so only their newest version's date matters.
    const fresh = found?.package.version !== latest.version;
    const history = fresh || !downloads || downloads.count < 5_000
      ? await ask(at, z.object({ time: z.record(z.string(), z.string()).nullish() }), 5 * 1024 * 1024).then(({ time }) => time ?? {}, () => ({}) as Record<string, string>)
      : {};
    return {
      name: latest.name, version: latest.version, description: line(latest.description),
      license: line(typeof latest.license === "string" ? latest.license : (latest.license as { type?: unknown } | null)?.type, 80) || null,
      downloads,
      published: date(history[latest.version]) ?? (fresh ? null : date(found?.package.date)),
      firstPublished: date(history.created),
      deprecated: latest.deprecated ? line(latest.deprecated) : null,
      installScript: ["preinstall", "install", "postinstall"].some((script) => Boolean(latest.scripts?.[script])),
    };
  },
};

const pypi = {
  facts: async (name: string): Promise<RegistryFacts> => {
    const File = z.object({ upload_time_iso_8601: Text });
    const { info, releases } = await ask(`https://pypi.org/pypi/${name.toLowerCase().replace(/[-_.]+/g, "-")}/json`, z.object({
      info: z.object({ name: z.string(), version: z.string(), summary: Text, license: Text, license_expression: Text, yanked: z.boolean().nullish(), yanked_reason: Text }),
      releases: z.record(z.string(), z.array(File)).nullish(),
    }));
    const times = (version: string) => (releases?.[version] ?? []).map((file) => file.upload_time_iso_8601);
    return {
      name: info.name, version: info.version, description: line(info.summary),
      // An old package's licence can be its whole text.
      license: line(info.license_expression, 80) || (info.license && info.license.length <= 80 ? line(info.license, 80) : "") || null,
      downloads: null,
      published: earliest(times(info.version)),
      firstPublished: earliest(Object.keys(releases ?? {}).flatMap(times)),
      deprecated: info.yanked ? line(info.yanked_reason) : null,
      installScript: false,
    };
  },
};

const Crate = z.object({ id: z.string(), description: Text, max_stable_version: Text, max_version: Text, recent_downloads: Count, created_at: Text });
const crateVersion = (crate: z.infer<typeof Crate>) => crate.max_stable_version ?? crate.max_version ?? null;
const crates = {
  search: async (q: string): Promise<FoundPackage[]> => {
    await cratesTurn();
    const found = await ask(`https://crates.io/api/v1/crates?per_page=12&q=${encodeURIComponent(q)}`, z.object({ crates: z.array(Crate) }));
    return found.crates.map((crate) => ({ name: crate.id, version: crateVersion(crate), description: line(crate.description), downloads: per(crate.recent_downloads, "90 days") }));
  },
  facts: async (name: string): Promise<RegistryFacts> => {
    await cratesTurn();
    const { crate, versions } = await ask(`https://crates.io/api/v1/crates/${name}`, z.object({
      crate: Crate, versions: z.array(z.object({ num: z.string(), created_at: Text, license: Text, yanked: z.boolean().nullish(), yank_message: Text })),
    }));
    const version = crateVersion(crate);
    const latest = versions.find((one) => one.num === version);
    if (!version || !latest) throw new NoSuchPackage();
    return {
      name: crate.id, version, description: line(crate.description), license: line(latest.license, 80) || null, downloads: per(crate.recent_downloads, "90 days"),
      published: date(latest.created_at), firstPublished: date(crate.created_at), deprecated: latest.yanked ? line(latest.yank_message) : null, installScript: false,
    };
  },
};

const Gem = z.object({ name: z.string(), version: z.string(), info: Text, downloads: Count, licenses: z.array(z.string()).nullish(), version_created_at: Text });
const rubygems = {
  search: async (q: string): Promise<FoundPackage[]> =>
    (await ask(`https://rubygems.org/api/v1/search.json?query=${encodeURIComponent(q)}`, z.array(Gem)))
      .slice(0, 12).map((gem) => ({ name: gem.name, version: gem.version, description: line(gem.info), downloads: per(gem.downloads, "ever") })),
  facts: async (name: string): Promise<RegistryFacts> => {
    const [gem, versions] = await Promise.all([
      ask(`https://rubygems.org/api/v1/gems/${name}.json`, Gem),
      ask(`https://rubygems.org/api/v1/versions/${name}.json`, z.array(z.object({ created_at: Text }))).catch(() => []),
    ]);
    return {
      name: gem.name, version: gem.version, description: line(gem.info), license: line(gem.licenses?.join(", "), 80) || null, downloads: per(gem.downloads, "ever"),
      published: date(gem.version_created_at), firstPublished: earliest(versions.map((one) => one.created_at)), deprecated: null, installScript: false,
    };
  },
};

const packagist = {
  search: async (q: string): Promise<FoundPackage[]> =>
    (await ask(`https://packagist.org/search.json?per_page=12&q=${encodeURIComponent(q)}`, z.object({ results: z.array(z.object({ name: z.string(), description: Text, downloads: Count })) })))
      .results.map((found) => ({ name: found.name, version: null, description: line(found.description), downloads: per(found.downloads, "ever") })),
  facts: async (name: string): Promise<RegistryFacts> => {
    const [{ package: found }, { packages }] = await Promise.all([
      ask(`https://packagist.org/packages/${name}.json`, z.object({
        package: z.object({ name: z.string(), description: Text, time: Text, downloads: z.object({ monthly: Count }).nullish(), abandoned: z.union([z.boolean(), z.string()]).nullish() }),
      })),
      // The finished versions, newest first.
      ask(`https://repo.packagist.org/p2/${name}.json`, z.object({ packages: z.record(z.string(), z.array(z.object({ version: z.string(), time: Text, license: z.array(z.string()).nullish() }))) })),
    ]);
    const latest = packages[name]?.[0];
    if (!latest) throw new NoSuchPackage();
    return {
      name: found.name, version: latest.version, description: line(found.description), license: line(latest.license?.join(", "), 80) || null,
      downloads: per(found.downloads?.monthly, "month"), published: date(latest.time), firstPublished: date(found.time),
      deprecated: found.abandoned ? (typeof found.abandoned === "string" ? line(`Use ${found.abandoned} instead.`) : "") : null, installScript: false,
    };
  },
};

const go = {
  facts: async (name: string): Promise<RegistryFacts> => {
    // Go's proxy writes a capital as ! and the small letter.
    const { Version, Time } = await ask(`https://proxy.golang.org/${name.replace(/[A-Z]/g, (letter) => `!${letter.toLowerCase()}`)}/@latest`, z.object({ Version: z.string(), Time: Text }));
    return { name, version: Version, description: "", license: null, downloads: null, published: date(Time), firstPublished: null, deprecated: null, installScript: false };
  },
};

export const REGISTRIES: Record<PackageSource, { search?: (q: string) => Promise<FoundPackage[]>; facts: (name: string) => Promise<RegistryFacts> }> = {
  npm, PyPI: pypi, "crates.io": crates, RubyGems: rubygems, Packagist: packagist, Go: go,
};
