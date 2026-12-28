/** The Android SDK in a room: its licence, read and accepted by the room's owner, what builds have downloaded since, and the apps they made (sandbox/image/android.py). */
import type { AndroidLicence, AndroidStatus } from "@codechatter/contracts";

import type { Download } from "./databases.js";
import type { RoomSandbox } from "./sandbox.js";
import { lastLine, runScript } from "./sandbox-script.js";
import { openScript } from "./sqlite.js";

const SCRIPT = "/usr/local/lib/codechatter/android.py";

export class AndroidError extends Error {}

async function ask<T>(sandbox: RoomSandbox, request: { op: "status" | "licence" } | { op: "accept"; hash: string }): Promise<T> {
  const done = await runScript(sandbox, SCRIPT, request, { seconds: 45, maxOutput: 1024 * 1024 });
  if (done.missing) throw new AndroidError("This room's sandbox is from before Android projects. Restarting the sandbox brings it up to date.");
  if (done.code === 124) throw new AndroidError("Google took too long to answer. Try again.");
  if (done.code !== 0 || done.cut) throw new AndroidError(`The Android SDK couldn't be looked at: ${lastLine(done.stderr) || `exit code ${done.code}`}`);
  const parsed = JSON.parse(done.stdout) as T & { error?: unknown };
  if (typeof parsed.error === "string") throw new AndroidError(parsed.error);
  return parsed;
}

/** A sandbox from before it listed apps says nothing of them. */
const withApps = (status: Omit<AndroidStatus, "apps"> & Partial<AndroidStatus>): AndroidStatus => ({ ...status, apps: status.apps ?? [] });

export const androidStatus = async (sandbox: RoomSandbox) => withApps(await ask(sandbox, { op: "status" }));
export const androidLicence = (sandbox: RoomSandbox) => ask<AndroidLicence>(sandbox, { op: "licence" });
export const acceptAndroid = async (sandbox: RoomSandbox, hash: string) => withApps(await ask(sandbox, { op: "accept", hash }));

/** Sends an app from the list. One that has become a link since is refused. */
const SEND = `
import json, os, shutil, sys
asked = json.loads(sys.stdin.readline())
with open(os.open(os.path.join("/workspace", asked["path"]), os.O_RDONLY | os.O_NOFOLLOW), "rb") as file:
    shutil.copyfileobj(file, sys.stdout.buffer, 1024 * 1024)
`;

/** One of the apps builds have made, streamed as it's read. Nothing else in the room can be asked for this way. */
export async function openApp(sandbox: RoomSandbox, path: string): Promise<Download> {
  const { apps } = await androidStatus(sandbox);
  if (!apps.some((app) => app.path === path)) throw new AndroidError("That app isn't there any more. It may have been built again or deleted.");
  const name = path.split("/").at(-1)!.replace(/\.apk$/, "").slice(0, 80);
  return openScript(sandbox, SEND, { op: "app", path }, { name, extension: "apk", contentType: "application/vnd.android.package-archive" });
}
