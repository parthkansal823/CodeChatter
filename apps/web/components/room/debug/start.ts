"use client";

import { createFileAtPath, findByPath, textOf } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { isDebuggable, startDebugging, useDebug } from "./debug-store";
import { LAUNCH_PATH, readLaunch, STARTER_LAUNCH, type LaunchConfig, type SkippedConfig } from "./launch";
import { addConfiguration, scriptAsJson, scriptConfigs } from "./npm-scripts";

/** Your edits so far, so the sandbox waits for them before debugging (as Run does). */
function stateVectorOf(doc: Y.Doc): string {
  let binary = "";
  for (const byte of Y.encodeStateVector(doc)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The room's launch.json configurations for the open file; null when the room has no launch.json. */
export function launchConfigs(
  doc: Y.Doc,
  activePath: string | null,
): { configs: LaunchConfig[]; skipped: SkippedConfig[] } | null {
  const node = findByPath(doc, LAUNCH_PATH);
  if (node?.kind !== "file") return null;
  return readLaunch(textOf(doc, node.id)?.toString() ?? "", { activePath });
}

/** The room's npm scripts (its top package.json's), as configurations; ones launch.json names itself are left to it. */
export function npmScripts(doc: Y.Doc, configs: readonly LaunchConfig[] = []): LaunchConfig[] {
  const node = findByPath(doc, "package.json");
  if (node?.kind !== "file") return [];
  return scriptConfigs(textOf(doc, node.id)?.toString() ?? "").filter(
    (script) => !configs.some((config) => config.name === script.name),
  );
}

export function debugFile(doc: Y.Doc, path: string): void {
  startDebugging({ path }, stateVectorOf(doc));
}

export function debugConfig(doc: Y.Doc, config: LaunchConfig): void {
  startDebugging(
    {
      ...(config.module && { module: config.module }),
      ...(config.program && { path: config.program }),
      ...(config.runtimeExecutable && { runtimeExecutable: config.runtimeExecutable }),
      ...(config.runtimeArgs && { runtimeArgs: config.runtimeArgs }),
      name: config.name,
      args: config.args,
      ...(config.cwd && { cwd: config.cwd }),
      env: config.env,
      stopOnEntry: config.stopOnEntry,
      justMyCode: config.justMyCode,
    },
    stateVectorOf(doc),
  );
}

/** F5 and Run and debug's button: the picked configuration or npm script, else the open file; false when there's nothing to start. */
export function startPicked(doc: Y.Doc, activePath: string | null): boolean {
  const name = useDebug.getState().configName;
  const configs = name ? (launchConfigs(doc, activePath)?.configs ?? []) : [];
  const config = name ? [...configs, ...npmScripts(doc, configs)].find((c) => c.name === name) : undefined;
  if (config) {
    debugConfig(doc, config);
    return true;
  }
  if (activePath && isDebuggable(activePath)) {
    debugFile(doc, activePath);
    return true;
  }
  return false;
}

/** Make .vscode/launch.json with a configuration for Python, C and C++, Node, Java and Go, unless it's there. */
export function addLaunchFile(doc: Y.Doc, userId: string): void {
  if (!findByPath(doc, LAUNCH_PATH)) createFileAtPath(doc, LAUNCH_PATH, STARTER_LAUNCH, userId);
}

/** Put an npm script in .vscode/launch.json, to give it settings; false when that file has no list to add it to. */
export function addScriptToLaunch(doc: Y.Doc, script: LaunchConfig, userId: string): boolean {
  const json = scriptAsJson(script);
  const node = findByPath(doc, LAUNCH_PATH);
  if (node?.kind !== "file") {
    const empty = '{\n  "version": "0.2.0",\n  "configurations": []\n}\n';
    const { index, insert } = addConfiguration(empty, json)!;
    createFileAtPath(doc, LAUNCH_PATH, empty.slice(0, index) + insert + empty.slice(index), userId);
    return true;
  }
  const text = textOf(doc, node.id);
  const place = text && addConfiguration(text.toString(), json);
  if (!place) return false;
  text.insert(place.index, place.insert);
  return true;
}
