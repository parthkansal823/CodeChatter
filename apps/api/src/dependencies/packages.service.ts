/** Finding a package to add, and what to know about it first: the registry's answer, and its known problems from OSV. Kept a few minutes, as rooms ask for the same ones. */
import { isPackageName, isPackageVersion, PACKAGE_SOURCES, packageDetails, type FoundPackage, type PackageDetails, type PackageFacts, type PackageSearchResponse, type PackageSource } from "@codechatter/contracts";
import { BadGatewayException, HttpException, Injectable, NotFoundException } from "@nestjs/common";

import { DependenciesService } from "./dependencies.service.js";
import { NoSuchPackage, REGISTRIES } from "./registries.js";

const KEPT_MS = 10 * 60_000;
const MOST = 2_000;

@Injectable()
export class PackagesService {
  private readonly kept = new Map<string, { until: number; answer: Promise<unknown> }>();

  constructor(private readonly dependencies: DependenciesService) {}

  async search(source: PackageSource, q: string): Promise<PackageSearchResponse> {
    const { search } = REGISTRIES[source];
    // The registries with no search know a package by its name alone.
    if (!search) return { packages: await this.named(source, q) };
    const [found, named] = await Promise.all([
      this.once(source, `search ${source} ${q.toLowerCase()}`, () => search(q)),
      // npm leaves out those their makers gave up, and those it took down: somebody who types such a name is told about it.
      source === "npm" && q.length > 2 ? this.named(source, q).catch(() => []) : [],
    ]);
    // What a registry calls a name still has to be one: it goes into a command.
    const usable = found.filter((one) => isPackageName(source, one.name));
    // The one with exactly that name comes first, however few use it.
    const exact = usable.find((one) => one.name.toLowerCase() === q.toLowerCase()) ?? named[0];
    return { packages: exact ? [exact, ...usable.filter((one) => one.name !== exact.name)] : usable };
  }

  /** The package with exactly this name, if there is one. */
  private async named(source: PackageSource, name: string): Promise<FoundPackage[]> {
    if (!isPackageName(source, name)) return [];
    const found = await this.details(source, name).catch((error: unknown) => {
      if (error instanceof NotFoundException) return null;
      throw error;
    });
    return found ? [{ name: found.name, version: found.version, description: found.description, downloads: found.downloads }] : [];
  }

  async details(source: PackageSource, name: string): Promise<PackageDetails> {
    const key = `facts ${source} ${name}`;
    const facts = await this.once(source, key, () => this.facts(source, name));
    // Without its known problems it's half an answer: the next one to ask has them looked up again.
    if (!facts.checked) this.kept.delete(key);
    // The notes say how long ago, so they're made afresh.
    return packageDetails(facts);
  }

  private async facts(source: PackageSource, name: string): Promise<PackageFacts> {
    const found = await REGISTRIES[source].facts(name);
    if (!isPackageName(source, found.name) || !isPackageVersion(found.version)) throw new NoSuchPackage();
    // OSV writes Go's versions without the v.
    const version = source === "Go" ? found.version.replace(/^v/, "") : found.version;
    const known = await this.dependencies.check([{ ecosystem: source, name: found.name, version }]).then(({ results }) => results[0]?.vulns ?? [], () => null);
    return { ...found, source, vulns: known ?? [], checked: known !== null };
  }

  /** One request for everyone who asks the same at the same time, and for the next few minutes. */
  private async once<T>(source: PackageSource, key: string, ask: () => Promise<T>): Promise<T> {
    const kept = this.kept.get(key);
    if (kept && kept.until > Date.now()) return kept.answer as Promise<T>;
    const answer = ask().catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      if (error instanceof NoSuchPackage) throw new NotFoundException(`${PACKAGE_SOURCES[source].label} has no package with that name.`);
      throw new BadGatewayException(`Couldn't ask ${PACKAGE_SOURCES[source].label}. Try again in a minute.`);
    });
    this.kept.delete(key);
    if (this.kept.size >= MOST) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(key, { until: Date.now() + KEPT_MS, answer });
    // A failure isn't kept: the next one to ask tries again.
    answer.catch(() => { if (this.kept.get(key)?.answer === answer) this.kept.delete(key); });
    return answer;
  }
}
