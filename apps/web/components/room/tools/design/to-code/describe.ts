/** A piece of a design as the AI is told about it, to write it as code: an outline of its shapes with sizes, places, colours, text and shared styles, and never a picture's bytes. */
import { mainOf } from "@codechatter/workspace-model/canvas/components";
import { linearEnds, shapeBounds, STICKY_TEXT } from "@codechatter/workspace-model/canvas/draw";
import { styleCssNames } from "@codechatter/workspace-model/canvas/export";
import { unionRects, type Point, type Rect } from "@codechatter/workspace-model/canvas/geometry";
import { isLinear, TYPE_LABEL, type OverrideKey, type Shape } from "@codechatter/workspace-model/canvas/shape";
import type { SharedStyle } from "@codechatter/workspace-model/canvas/styles";
import { lineHeight, STICKY_PADDING } from "@codechatter/workspace-model/canvas/text-layout";
import { childrenIndex, effectiveHidden, topLevelIds } from "@codechatter/workspace-model/canvas/tree";

/** Where the outline says it's from. The API names it when it finds text in it that tells an AI what to do. */
export const DESIGN_PATH = "design.txt";
const TEXT_CHARS = 1_200;
const NAME_CHARS = 80;
/** A pen's stroke has hundreds of points: this many give its shape away. */
const PEN_POINTS = 24;

export type DesignSource = {
  shapes: ReadonlyMap<string, Shape>;
  styles: ReadonlyMap<string, SharedStyle>;
  /** A stored colour (token or custom) → a concrete CSS colour. */
  resolve: (color: string) => string;
  /** The colour of the canvas behind it. */
  canvas: string;
};

export type Outline = {
  text: string;
  /** The name someone gave it; null when nobody did, or when it's several shapes. */
  name: string | null;
  width: number;
  height: number;
  shapes: number;
  pictures: number;
  /** Pen strokes, which are sent as rough lines. */
  strokes: number;
  /** Texts too long to send whole. */
  shortened: number;
};

const px = (value: number) => String(Math.round(value * 10) / 10);
const quoted = (text: string) => `"${text.replace(/[^\P{Cc}\t\n]/gu, "").replace(/[\\"]/g, "\\$&")}"`;
const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);
const place = ({ x, y }: Point, from: Point) => `${px(x - from.x)},${px(y - from.y)}`;

/** "Rectangle 3" is what the canvas called it, which says nothing about it. */
const givenName = (shape: Shape): string | null => {
  const name = shape.name.trim();
  const label = TYPE_LABEL[shape.type];
  const usual = name.startsWith(label) && /^(?: \d+)?$/.test(name.slice(label.length));
  return name && !usual ? name : null;
};

const KIND: Record<Shape["type"], string> = { frame: "frame", group: "group", rect: "rectangle", ellipse: "ellipse", line: "line", arrow: "arrow", text: "text", path: "pen stroke", image: "picture", sticky: "note", instance: "instance" };

/** Null when there's nothing to see in it. */
export function describeDesign(ids: readonly string[], { shapes, styles, resolve, canvas }: DesignSource): Outline | null {
  const index = childrenIndex(shapes);
  const lookup = (id: string) => shapes.get(id);
  const visible = (shape: Shape) => !shape.hidden && (shape.type !== "instance" || Boolean(mainOf(shape, lookup)));
  const chosen = new Set(topLevelIds(shapes, ids).filter((id) => !effectiveHidden(shapes, id) && visible(shapes.get(id)!)));
  const roots = stacked(index).filter((shape) => chosen.has(shape.id));
  const bounds = unionRects(roots.map((shape) => sizeOf(shape, lookup)));
  if (!bounds) return null;

  const components = componentsIn(roots, index, lookup);
  const cssNames = styleCssNames(styles);
  const used = new Set<string>();
  const count = { shapes: 0, pictures: 0, strokes: 0, shortened: 0 };

  const colour = (value: string, styleId: string | null) => {
    const name = styleId ? cssNames.get(styleId) : undefined;
    if (!name) return resolve(value);
    used.add(styleId!);
    return name;
  };
  const says = (text: string) => {
    if (text.length <= TEXT_CHARS) return `says ${quoted(text)}`;
    count.shortened++;
    return `says ${quoted(clip(text, TEXT_CHARS))} (${(text.length - TEXT_CHARS).toLocaleString("en")} more characters left out)`;
  };
  const font = (shape: Shape) => {
    const name = shape.textStyle ? cssNames.get(shape.textStyle) : undefined;
    if (!name) return `font ${px(shape.fontSize)}/${px(lineHeight(shape.fontSize, shape.lineHeight))}px weight ${shape.fontWeight}`;
    used.add(shape.textStyle!);
    return `font ${name}`;
  };

  /** What it looks like, after its name, place and size. */
  const look = (shape: Shape): string[] => {
    const words: string[] = [];
    const filled = shape.fill && shape.fill !== "none";
    const stroked = shape.stroke && shape.stroke !== "none" && shape.strokeWidth > 0;
    if (shape.type === "text") words.push(font(shape), filled ? `colour ${colour(shape.fill, shape.fillStyle)}` : "invisible", ...(shape.wrap ? ["wraps"] : []));
    else if (filled && !isLinear(shape.type) && shape.type !== "path" && shape.type !== "image") words.push(`fill ${colour(shape.fill, shape.fillStyle)}`);
    if (shape.type === "sticky") words.push(font(shape), "handwritten", `colour ${resolve(STICKY_TEXT)}`, `padding ${STICKY_PADDING}`);
    if (stroked && shape.type !== "text") words.push(`${isLinear(shape.type) || shape.type === "path" ? "stroke" : "border"} ${px(shape.type === "path" ? Math.max(1, shape.strokeWidth * 2) : shape.strokeWidth)}px ${colour(shape.stroke, shape.strokeStyle)}`);
    if (shape.type === "ellipse") words.push("round");
    else if (shape.radius > 0) words.push(`radius ${px(Math.min(shape.radius, shape.w / 2, shape.h / 2))}`);
    if (shape.type === "frame" && shape.layout !== "none") {
      words.push(`${shape.layout} layout gap ${px(shape.gap)} padding ${px(shape.padY)} ${px(shape.padX)} justify ${shape.justify} align ${shape.alignItems}${shape.hug ? " fits its content" : ""}`);
    }
    if ((shape.type === "text" || shape.type === "sticky") && shape.textAlign !== "left") words.push(`align ${shape.textAlign}`);
    return words;
  };
  const always = (shape: Shape): string[] => {
    const goesTo = shape.link ? shapes.get(shape.link) : undefined;
    return [
      ...(shape.opacity < 1 ? [`opacity ${px(shape.opacity * 100)}%`] : []),
      ...(shape.rotation ? [`rotated ${px(shape.rotation)}deg`] : []),
      ...(goesTo ? [`a click opens ${quoted(clip(givenName(goesTo) ?? goesTo.name, NAME_CHARS))}`] : []),
    ];
  };
  const changes = (instance: Shape): string[] =>
    Object.entries(instance.overrides).flatMap(([id, override]) => {
      const mark = components.marks.get(id);
      const shape = shapes.get(id);
      if (!mark || !shape) return [];
      const words = (Object.entries(override) as Array<[OverrideKey, unknown]>).flatMap(([key, value]) => {
        if (typeof value !== typeof shape[key]) return [];
        if (key === "text") return [says(String(value))];
        if (key === "opacity") return [`opacity ${px(Number(value) * 100)}%`];
        if (key === "hidden") return [value ? "hidden" : "shown"];
        return [`${key === "stroke" ? "border" : shape.type === "text" ? "colour" : "fill"} ${value === "none" ? "none" : resolve(String(value))}`];
      });
      return words.length ? [`${mark} ${words.join(" ")}`] : [];
    });

  const lines: string[] = [];
  const draw = (shape: Shape, from: Point, depth: number, { hidden = false } = {}) => {
    count.shapes++;
    if (shape.type === "image") count.pictures++;
    if (shape.type === "path") count.strokes++;
    const box = sizeOf(shape, lookup);
    const component = components.refs.get(shape.id);
    const name = givenName(shape);
    const words = [component ? `component ${component}` : KIND[shape.type]];
    if (shape.type === "instance") words.push(`of ${components.refs.get(shape.instanceOf!)}`);
    if (components.marks.has(shape.id)) words.push(components.marks.get(shape.id)!);
    if (name) words.push(quoted(clip(name, NAME_CHARS)));
    if (isLinear(shape.type)) {
      const [start, end] = linearEnds(shape, lookup);
      words.push(`from ${place(start, from)} to ${place(end, from)}`);
    } else words.push(`at ${place(box, from)}`, `size ${px(box.w)}x${px(box.h)}`);
    words.push(...(shape.type === "instance" ? [] : look(shape)), ...always(shape));
    if (hidden) words.push("hidden");
    if (shape.type === "path") words.push(`path ${penPath(shape.points)}`);
    if ((shape.type === "text" || shape.type === "sticky") && shape.text) words.push(says(shape.text));
    if (shape.type === "instance") {
      const changed = changes(shape);
      if (changed.length) words.push(`with ${changed.join("; ")}`);
    }
    lines.push("  ".repeat(depth) + words.join(" "));
    for (const child of index.get(shape.id) ?? []) if (visible(child) || (child.hidden && components.marks.has(child.id))) draw(child, box, depth + 1, { hidden: child.hidden });
  };

  // A component that's only used here is described first, once, however many times it's shown.
  const elsewhere = components.elsewhere.map((id) => shapes.get(id)!);
  for (const main of elsewhere) draw(main, sizeOf(main, lookup), 0);
  if (elsewhere.length) lines.push("", "the design:");
  for (const root of roots) draw(root, bounds, 0);

  const [only] = roots;
  const own = roots.length === 1 && only!.type !== "instance" && only!.type !== "group" && only!.fill !== "none";
  const head = [
    `size ${px(bounds.w)}x${px(bounds.h)}${own ? "" : `, on a canvas coloured ${canvas}`}`,
    ...[...used].flatMap((id) => {
      const style = styles.get(id)!;
      const value = style.kind === "colour" ? (style.value === "none" ? "transparent" : resolve(style.value)) : `${px(style.value.fontSize)}/${px(style.value.lineHeight)}px weight ${style.value.fontWeight}`;
      return [`shared ${style.kind === "colour" ? "colour" : "text style"} ${cssNames.get(id)} = ${value}, named ${quoted(clip(style.name, NAME_CHARS))}`];
    }),
  ];
  const named = roots.length === 1 ? (only!.type === "instance" ? (givenName(only!) ?? givenName(mainOf(only!, lookup)!)) : givenName(only!)) : null;
  return { text: [...head, "", ...lines].join("\n"), name: named, width: Math.ceil(bounds.w), height: Math.ceil(bounds.h), ...count };
}

/** An instance is as large as its component is now. */
function sizeOf(shape: Shape, lookup: (id: string) => Shape | undefined): Rect {
  const main = shape.type === "instance" ? mainOf(shape, lookup) : undefined;
  return main ? { x: shape.x, y: shape.y, w: main.w, h: main.h } : shapeBounds(shape, lookup);
}

/** Every shape, bottom of the stack first, with what's inside a frame or a group after it. */
function stacked(index: ReadonlyMap<string | null, Shape[]>): Shape[] {
  const all: Shape[] = [];
  const walk = (parent: string | null) => {
    for (const shape of index.get(parent) ?? []) {
      all.push(shape);
      walk(shape.id);
    }
  };
  walk(null);
  return all;
}

/**
 * The components a piece of a design uses, those inside other components too: C1, C2…; and #1, #2… for the shapes in them that some instance changes,
 * so that an instance is one line. `elsewhere`: those that aren't in the piece themselves.
 */
function componentsIn(roots: Shape[], index: ReadonlyMap<string | null, Shape[]>, lookup: (id: string) => Shape | undefined) {
  const refs = new Map<string, string>();
  const marks = new Map<string, string>();
  const elsewhere: string[] = [];
  const seen = new Set<string>();
  const mains: string[] = [];
  const instances: Shape[] = [];
  const read = (shape: Shape) => {
    if (seen.has(shape.id)) return;
    seen.add(shape.id);
    if (shape.type === "instance") instances.push(shape);
    if (shape.type === "frame" && shape.component) mains.push(shape.id);
    for (const child of index.get(shape.id) ?? []) if (!child.hidden) read(child);
  };
  roots.forEach(read);
  // The list grows as it's gone through: a component can have instances of others in it.
  for (const instance of instances) {
    const main = mainOf(instance, lookup);
    if (!main) continue;
    if (!seen.has(main.id)) {
      elsewhere.push(main.id);
      read(main);
    }
    for (const id of Object.keys(instance.overrides)) if (!marks.has(id) && inside(id, main.id, lookup)) marks.set(id, `#${marks.size + 1}`);
  }
  for (const id of mains) if (instances.some((instance) => instance.instanceOf === id)) refs.set(id, `C${refs.size + 1}`);
  return { refs, marks, elsewhere };
}

function inside(id: string, container: string, lookup: (id: string) => Shape | undefined): boolean {
  const seen = new Set<string>();
  for (let parent = lookup(id)?.parentId; parent && !seen.has(parent); parent = lookup(parent)?.parentId) {
    if (parent === container) return true;
    seen.add(parent);
  }
  return false;
}

/** x, y and pressure for each point: enough of them for its shape, from the first to the last. */
function penPath(points: readonly number[]): string {
  const total = Math.floor(points.length / 3);
  const step = Math.max(1, (total - 1) / (PEN_POINTS - 1));
  const at: string[] = [];
  for (let n = 0; n < Math.min(total, PEN_POINTS); n++) {
    const from = Math.round(n * step) * 3;
    at.push(`${Math.round(points[from]!)} ${Math.round(points[from + 1]!)}`);
  }
  return at.length ? `"M${at.join(" L")}"` : `""`;
}
