/** Android projects in a room: how they're told apart, and the SDK's licence, which a person accepts before Google's SDK is downloaded (sandbox/image/android.py). */
import { z } from "zod";

/** Android's Gradle plugin, by any of its names: the ones sandbox/image/gradle looks for. */
const PLUGIN = /\bcom\.android\.(?:application|library|test|dynamic-feature|kotlin\.multiplatform\.library|tools\.build:gradle)\b/;
const BUILD_FILE = /(?:^|\/)(?:(?:settings|build)\.gradle(?:\.kts)?|gradle\/libs\.versions\.toml)$/;

type Files = { paths: readonly string[]; read: (path: string) => string };

/** Whether some of the files are an Android project's, wherever it is in the room. */
export function hasAndroid(files: Files): boolean {
  return files.paths.some((path) => BUILD_FILE.test(path) && PLUGIN.test(files.read(path)));
}

/** Whether the project at the top of these files is one: it or a folder right in it uses Android's plugin. A folder with settings of its own is another project. */
export function isAndroid(files: Files): boolean {
  const others = new Set(files.paths.flatMap((path) => /^([^/]+)\/settings\.gradle(?:\.kts)?$/.exec(path)?.[1] ?? []));
  return hasAndroid({ read: files.read, paths: files.paths.filter((path) => /^(?:gradle\/libs\.versions\.toml|[^/]+)$/.test(path) || (/^[^/]+\/[^/]+$/.test(path) && !others.has(path.split("/")[0]!))) });
}

/** The least memory a room needs to build an Android app, in MB, a little under 1.5 GB (the room's gradle says the same: sandbox/image/gradle). */
export const ANDROID_MEMORY_MB = 1400;

/** The licence in one room: null while its sandbox isn't running, which is where it's kept. `parts` is what builds have downloaded since. */
export type AndroidStatus = { accepted: boolean | null; parts: string[] };
/** The licence as Google words it today, and its hash: what's accepted is the text that was shown, and no other. */
export type AndroidLicence = { text: string; hash: string };
export const AndroidAccept = z.object({ hash: z.string().regex(/^[0-9a-f]{40}$/) });
export type AndroidAccept = z.infer<typeof AndroidAccept>;
