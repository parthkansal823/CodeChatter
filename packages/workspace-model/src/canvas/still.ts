/** A whole canvas as one SVG, drawn without a browser: for what's taken out of a room. */
import * as Y from "yjs";

import { expandInstances } from "./components.js";
import { exportSvg } from "./export.js";
import type { CanvasKind } from "./shape.js";
import { ShapeStore } from "./store.js";
import type { Measure } from "./text-layout.js";

/** The light theme's colours. The web app's still.test.ts compares them with globals.css, and says which to change. */
export const LIGHT: Readonly<Record<string, string>> = {
  foreground: "#0a0a0a",
  "muted-foreground": "#555555",
  input: "#878787",
  muted: "#eeeeee",
  background: "#ffffff",
  brand: "#fc5d00",
  "brand-foreground": "#0a0a0a",
  "p-2": "#5862e1",
  "p-3": "#0085c0",
  "p-4": "#008a84",
  "p-5": "#669014",
  "p-6": "#ca3a80",
  "p-7": "#a341be",
  "p-8": "#af8500",
  "p-1-soft": "#ffbc9a",
  "p-2-soft": "#c1ceff",
  "p-3-soft": "#a8dcfc",
  "p-4-soft": "#aae5e0",
  "p-5-soft": "#cbeba3",
  "p-6-soft": "#ffbfd7",
  "p-7-soft": "#ebc4f7",
  "p-8-soft": "#fadb90",
  success: "#22864a",
  warning: "#d48e00",
  destructive: "#d01c29",
};

const resolve = (color: string): string => {
  const token = /^var\(--([\w-]+)\)$/.exec(color.trim())?.[1];
  return token ? (LIGHT[token] ?? LIGHT.foreground!) : color;
};

/** About how wide text is. Without the fonts it's a guess, on the wide side so that wrapped lines stay in their box. */
const measure: Measure = (text, font) => {
  if (font.family === "note") return [...text].length * font.size * 0.62;
  let ems = 0;
  for (const char of text) ems += /[ijlI.,:;'|!]/.test(char) ? 0.3 : /[mwMW@]/.test(char) ? 0.9 : /[A-Z]/.test(char) ? 0.68 : char.codePointAt(0)! > 0x2e80 ? 1 : 0.55;
  return ems * font.size;
};

/** Null for a canvas with nothing on it. */
export function stillSvg(doc: Y.Doc, kind: CanvasKind): string | null {
  const store = new ShapeStore(doc.getMap("shapes"), kind, doc.getMap("styles"), measure);
  try {
    const drawing = exportSvg(
      store.childIds(null),
      {
        shapes: expandInstances(store.all()),
        styles: store.styles(),
        resolve,
        measure,
        fonts: { sans: "'Mona Sans', ui-sans-serif, system-ui, sans-serif", note: "'Monaspace Radon', ui-monospace, monospace" },
      },
      24,
    );
    // Dark viewers would show dark lines on nothing.
    return drawing && drawing.svg.replace(/^<svg[^>]*?viewBox="([-\d.]+) ([-\d.]+) [^>]*>/, (open, x: string, y: string) => `${open}<rect x="${x}" y="${y}" width="100%" height="100%" fill="${LIGHT.background}"/>`);
  } finally {
    store.destroy();
  }
}
