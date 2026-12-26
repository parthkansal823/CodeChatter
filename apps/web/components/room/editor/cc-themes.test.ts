/** The editor's own themes: the same colours as the app's tokens, and code that can be read. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CC_THEMES, DARK, DARK_TONES, LIGHT, LIGHT_TONES } from "./cc-themes";

const css = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8");

/** A token's colour as red, green and blue from 0 to 1, before gamma. */
function token(selector: ":root" | ".dark", name: string): number[] {
  const block = css.replaceAll("\r\n", "\n").split(`\n${selector} {`)[1]!.split("\n}")[0]!;
  const found = new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(block);
  assert.ok(found, `${name} is an oklch() colour in ${selector}`);
  const [L, C, h] = found.slice(1).map(Number) as [number, number, number];
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.min(1, Math.max(0, v)));
}

const hex = (rgb: number[]) =>
  `#${rgb.map((v) => Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, "0")).join("")}`;

const luminance = (colour: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const v = parseInt(colour.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: string, two: string) => {
  const [high, low] = [luminance(one), luminance(two)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

test("the editor's colours are the app's tokens", () => {
  for (const [selector, ink, tones] of [[":root", LIGHT, LIGHT_TONES], [".dark", DARK, DARK_TONES]] as const) {
    assert.equal(ink.background, hex(token(selector, "background")), `${selector} background`);
    assert.equal(ink.foreground, hex(token(selector, "foreground")), `${selector} foreground`);
    assert.equal(ink.popover, hex(token(selector, "popover")), `${selector} popover`);
    assert.equal(ink.mutedForeground, hex(token(selector, "muted-foreground")), `${selector} muted-foreground`);
    assert.equal(ink.brand, hex(token(selector, "brand")), `${selector} brand`);
    for (const [name, colour] of Object.entries(tones)) assert.equal(colour, hex(token(selector, `tone-${name}`)), `${selector} tone-${name}`);
  }
  assert.equal(LIGHT.brandText, hex(token(":root", "brand-text")));
});

test("every kind of code reads at 4.5:1, on the row you're on too", () => {
  for (const [id, theme] of Object.entries(CC_THEMES)) {
    for (const under of ["editor.background", "editor.lineHighlightBackground"]) {
      for (const rule of theme.rules) {
        const ratio = contrast(`#${rule.foreground}`, theme.colors[under]!);
        assert.ok(ratio >= 4.5, `${id}: "${rule.token}" is ${ratio.toFixed(2)}:1 on ${under}`);
      }
    }
    const numbers = contrast(theme.colors["editorLineNumber.foreground"]!, theme.colors["editor.background"]!);
    assert.ok(numbers >= 3, `${id}: line numbers are ${numbers.toFixed(2)}:1`);
  }
});

test("what's written in lists and suggestions reads on the row it's on", () => {
  for (const [id, theme] of Object.entries(CC_THEMES)) {
    for (const [text, under] of [
      ["editorSuggestWidget.foreground", "editorSuggestWidget.background"],
      ["editorSuggestWidget.highlightForeground", "editorSuggestWidget.background"],
      ["editorSuggestWidget.focusHighlightForeground", "editorSuggestWidget.selectedBackground"],
      ["editorHoverWidget.foreground", "editorHoverWidget.background"],
      ["list.hoverForeground", "list.hoverBackground"],
      ["quickInputList.focusForeground", "quickInputList.focusBackground"],
    ] as const) {
      const ratio = contrast(theme.colors[text]!, theme.colors[under]!);
      assert.ok(ratio >= 4.5, `${id}: ${text} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("no kind of token keeps the blue or red Visual Studio gives it", () => {
  // The kinds Monaco's own light and dark themes colour (standalone/common/themes.js).
  const theirs = `annotation attribute.name attribute.value attribute.value.hex.css attribute.value.html attribute.value.number
    attribute.value.number.css attribute.value.unit attribute.value.unit.css attribute.value.xml comment constant delimiter delimiter.html
    delimiter.xml invalid key keyword keyword.flow keyword.flow.scss keyword.json meta meta.scss meta.tag metatag metatag.content.html
    metatag.html metatag.xml number number.hex operator.scss operator.sql operator.swift predefined.sql regexp string string.html
    string.key string.key.json string.sql string.value string.value.json string.yaml tag tag.class.pug tag.id.pug type variable
    variable.parameter variable.predefined`.split(/\s+/);
  for (const [id, theme] of Object.entries(CC_THEMES)) {
    const ours = new Set(theme.rules.map((rule) => rule.token));
    assert.deepEqual(theirs.filter((kind) => !ours.has(kind)), [], id);
  }
});
