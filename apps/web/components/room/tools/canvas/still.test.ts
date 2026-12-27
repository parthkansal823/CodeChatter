/** A canvas drawn without a browser uses the light theme's colours, kept as hex: this says which to change with globals.css. */
import { LIGHT } from "@codechatter/workspace-model/canvas/still";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DESIGN_SWATCHES, INK_SWATCHES, NOTE_SWATCHES } from "./palette";

const root = readFileSync(new URL("../../../../app/globals.css", import.meta.url), "utf8").replaceAll("\r\n", "\n").split("\n:root {")[1]!.split("\n}")[0]!;

/** A token of :root as "#rrggbb". */
function token(name: string): string {
  const found = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(root);
  assert.ok(found, `--${name} is an oklch() colour`);
  const [L, C, h] = found.slice(1).map(Number) as [number, number, number];
  const [a, b] = [C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
  const [l, m, s] = [(L + 0.3963377774 * a + 0.2158037573 * b) ** 3, (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, (L - 0.0894841775 * a - 1.291485548 * b) ** 3];
  const channels = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${channels.map((linear) => Math.round(255 * Math.min(1, Math.max(0, linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join("")}`;
}

test("every colour is what globals.css has", () => {
  for (const [name, hex] of Object.entries(LIGHT)) assert.equal(hex, token(name), `--${name} is ${token(name)} now`);
});

test("every colour people can pick is there", () => {
  for (const { value, label } of [...DESIGN_SWATCHES, ...NOTE_SWATCHES, ...INK_SWATCHES]) assert.ok(LIGHT[/--([\w-]+)/.exec(value)![1]!], `${label} (${value})`);
});
