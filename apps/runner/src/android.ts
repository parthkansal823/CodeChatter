/** The Android SDK in a room: its licence, read and accepted by the room's owner, and what builds have downloaded since (sandbox/image/android.py). */
import type { AndroidLicence, AndroidStatus } from "@codechatter/contracts";

import type { RoomSandbox } from "./sandbox.js";
import { lastLine, runScript } from "./sandbox-script.js";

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

export const androidStatus = (sandbox: RoomSandbox) => ask<AndroidStatus>(sandbox, { op: "status" });
export const androidLicence = (sandbox: RoomSandbox) => ask<AndroidLicence>(sandbox, { op: "licence" });
export const acceptAndroid = (sandbox: RoomSandbox, hash: string) => ask<AndroidStatus>(sandbox, { op: "accept", hash });
