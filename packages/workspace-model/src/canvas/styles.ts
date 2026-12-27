/** Shared style validation and pure shape resolution; retained tombstones preserve the last value for late peers. */
import * as Y from "yjs";
import type { Shape, ShapePatch } from "./shape.js";
import { layoutText, lineHeight, STICKY_PADDING, type Measure } from "./text-layout.js";

export type TextStyleValue = { fontSize: number; fontWeight: number; lineHeight: number };
export type SharedStyle = { id: string; name: string; kind: "colour"; value: string; deleted?: boolean } | { id: string; name: string; kind: "text"; value: TextStyleValue; deleted?: boolean };
export type StyleSlot = "fillStyle" | "strokeStyle" | "textStyle";
export const STYLE_SLOTS: readonly StyleSlot[] = ["fillStyle", "strokeStyle", "textStyle"];

export function validStyleName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);
}
export function validStyleValue(kind: "colour" | "text", value: unknown): boolean {
  if (kind === "colour") return typeof value === "string" && value.length <= 240 && /^(?:none|[a-z]+|#[a-f\d]{3,4}|#[a-f\d]{6}|#[a-f\d]{8}|var\(--[a-z][\w-]*\)|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\([\d.e+%,/\s-]+\)|color\((?:srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz|xyz-d50|xyz-d65)\s+[\d.e+%,/\s-]+\))$/i.test(value) && !/[\u0000-\u001f\u007f]/.test(value);
  if (kind !== "text" || !value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return [[v.fontSize, 1000], [v.fontWeight, 1000], [v.lineHeight, 10000]].every(([n, max]) => typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= (max as number));
}
/**
 * Whether a style is really deleted. Redoing a creation arrives as two changes: `live` comes back
 * first, then the mark undo left is cleared. In between, everyone's editor must already treat the
 * style as there, or it would unlink the shapes the redo has just linked again.
 */
export function isDeletedStyle(entry: Y.Map<unknown>): boolean {
  return entry.get("deleted") === true && !(entry.get("hiddenByUndo") === true && entry.get("live") === true);
}
export function readStyle(id: string, entry: unknown, includeDeleted = false): SharedStyle | null {
  if (!(entry instanceof Y.Map)) return null;
  const gone = isDeletedStyle(entry);
  const name = entry.get("name"), kind = entry.get("kind"), deleted = gone || entry.get("live") === false;
  if (!validStyleName(name) || (kind !== "colour" && kind !== "text") || (deleted && !includeDeleted)) return null;
  const value = entry.get(gone ? "deletedValue" : entry.get("live") === false ? (entry.has("undoValue") ? "undoValue" : "deletedValue") : "value");
  if (!validStyleValue(kind, value)) return null;
  if (kind === "colour") return { id, name: name.trim(), kind, value: value as string, ...(deleted ? { deleted: true } : {}) };
  const text = value as TextStyleValue;
  return { id, name: name.trim(), kind, value: { fontSize: text.fontSize, fontWeight: text.fontWeight, lineHeight: text.lineHeight }, ...(deleted ? { deleted: true } : {}) };
}
export function readStyles(map?: Y.Map<Y.Map<unknown>>, includeDeleted = false): ReadonlyMap<string, SharedStyle> {
  const result = new Map<string, SharedStyle>();
  map?.forEach((entry, id) => { const style = readStyle(id, entry, includeDeleted); if (style) result.set(id, style); });
  return result;
}
/** Property values only: the command explicitly chooses whether to retain a reference. */
export function stylePatch(style: SharedStyle, slot: StyleSlot): ShapePatch | null {
  if (slot === "textStyle") return style.kind === "text" ? { ...style.value } : null;
  return style.kind === "colour" ? { [slot === "fillStyle" ? "fill" : "stroke"]: style.value } : null;
}
export function withoutStyleLinks(shape: Shape): Shape {
  return { ...shape, fillStyle: null, strokeStyle: null, textStyle: null };
}
/** Resolve before group geometry; reads never write shared shapes or styles. */
export function resolveStyle(shape: Shape, styles: ReadonlyMap<string, SharedStyle>, measure?: Measure): Shape {
  let next = shape, styledText = false;
  const set = (patch: ShapePatch) => {
    if (Object.entries(patch).some(([key, value]) => (next as unknown as Record<string, unknown>)[key] !== value)) next = { ...next, ...patch };
  };
  for (const slot of STYLE_SLOTS) {
    const id = shape[slot]; if (!id) continue;
    const style = styles.get(id), patch = style ? stylePatch(style, slot) : null;
    if (patch) { set(patch); if (slot === "textStyle") styledText = true; }
    if (!style || !patch || style.deleted) set({ [slot]: null });
  }
  if (styledText && measure && (next.type === "text" || next.type === "sticky")) {
    const width = next.type === "sticky" ? Math.max(1, next.w - STICKY_PADDING * 2) : next.wrap ? Math.max(1, next.w) : null;
    const font = { size: next.fontSize, weight: next.fontWeight, lineHeight: next.lineHeight, family: next.type === "sticky" ? "note" as const : "sans" as const };
    const layout = layoutText(next.text, width, font, measure);
    if (next.type === "sticky") set({ h: Math.max(next.h, layout.height + STICKY_PADDING * 2) });
    else set({ h: Math.max(layout.height, lineHeight(next.fontSize, next.lineHeight)), ...(next.wrap ? {} : { w: Math.max(2, layout.width + 2) }) });
  }
  return next;
}
