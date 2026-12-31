/** Android and Flutter projects in a room: how they're told apart, the SDK's licence, which a person accepts before Google's SDK is downloaded, and the apps builds have made (sandbox/image/android.py). */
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

/** Whether a pubspec.yaml is a Flutter project's, from the package it asks the SDK for. */
export const isFlutterPubspec = (text: string): boolean => /^\s+sdk:\s*["']?flutter\b/m.test(text);

/** Whether some of the files are a Flutter project's, wherever it is in the room. */
export function hasFlutter(files: Files): boolean {
  return files.paths.some((path) => /(?:^|\/)pubspec\.yaml$/.test(path) && isFlutterPubspec(files.read(path)));
}

/** The least memory a room needs to build an Android app, in MB, a little under 1.5 GB (the room's gradle says the same: sandbox/image/gradle). A Flutter project takes that to run at all (sandbox/image/flutter). */
export const ANDROID_MEMORY_MB = 1400;
/** And for a React Native or a Flutter one, a little under 2 GB: their own compilers run beside Gradle. */
export const LARGER_APP_MEMORY_MB = 1900;

/** What building the room's phone app takes, in MB, or running it for a Flutter one that has no Android side yet; 0 when there's none. */
export function phoneAppMemory(files: Files): number {
  if (!hasAndroid(files)) return hasFlutter(files) ? ANDROID_MEMORY_MB : 0;
  const reactNative = files.paths.some((path) => /(?:^|\/)package\.json$/.test(path) && /"react-native"\s*:/.test(files.read(path)));
  return reactNative || hasFlutter(files) ? LARGER_APP_MEMORY_MB : ANDROID_MEMORY_MB;
}

/** An app that a build made. `path` is from the top of the project; its id and version are what the build says, when it says so. */
export type AndroidApp = { path: string; bytes: number; builtAt: string; id: string | null; version: string | null };
/** The licence in one room: null while its sandbox isn't running, which is where it's kept. `parts` is what builds have downloaded since, `apps` what they made, the newest first. */
export type AndroidStatus = { accepted: boolean | null; parts: string[]; apps: AndroidApp[] };
/** The licence as Google words it today, and its hash: what's accepted is the text that was shown, and no other. */
export type AndroidLicence = { text: string; hash: string };
export const AndroidAccept = z.object({ hash: z.string().regex(/^[0-9a-f]{40}$/) });
export type AndroidAccept = z.infer<typeof AndroidAccept>;

/** Which app: only ever one of the room's list, so its shape hardly matters. */
export const AndroidAppFile = z.object({ path: z.string().min(1).max(1000).endsWith(".apk") });
export type AndroidAppFile = z.infer<typeof AndroidAppFile>;
/** Gradle names an app so when nobody has said what to sign it with. Phones refuse it. */
export const isUnsigned = (path: string): boolean => path.endsWith("-unsigned.apk");

/** How long a link to an app works for: enough to get it onto a phone. */
export const APP_LINK_MINUTES = 15;
/** The link, from the top of the site. Whoever has it can download the app, signed in or not. */
export type AndroidAppLink = { path: string; expiresAt: string };
