import { fontOf, linearPaths, rotationTransform, shapeBounds, STICKY_TEXT, textFrame, type Lookup } from "./draw.js";
import { round, unionRects, type Rect } from "./geometry.js";
import { normalizeGroups } from "./groups.js";
import { TYPE_LABEL, type Shape } from "./shape.js";
import type { SharedStyle } from "./styles.js";
import { alignX, layoutText, lineHeight, type Measure } from "./text-layout.js";
import { childrenIndex, descendantsOf, effectiveHidden, topLevelIds } from "./tree.js";

/**
 * Export and handoff: SVG, CSS and HTML as strings. Pure, so it runs in unit
 * tests and on a server (still.ts); the browser side (export-actions.ts) supplies colour
 * resolution (tokens → "#rrggbb" in the current theme), text measuring and the pen.
 */
export type ExportContext = {
  shapes: ReadonlyMap<string, Shape>;
  /** Active shared styles; optional for older callers and plain clipboard exports. */
  styles?: ReadonlyMap<string, SharedStyle>;
  /** A stored colour (token or custom) → a concrete CSS colour. */
  resolve: (color: string) => string;
  measure: Measure;
  /** A pen's stroke as an outline to fill. Without it, strokes are lines of one width. */
  pen?: (points: number[], strokeWidth: number) => string;
  fonts: { sans: string; note: string };
};

// Control characters, such as a terminal's colours pasted into a note, aren't allowed in XML: with one, the whole file wouldn't open.
const esc = (s: string) => s.replace(/[^\P{Cc}\t\n\r]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number) => String(round(v));
const paint = (ctx: ExportContext, color: string) => (!color || color === "none" ? "none" : esc(ctx.resolve(color)));

function lookupIn(ctx: ExportContext): Lookup {
  return (id) => ctx.shapes.get(id);
}

function textSvg(shape: Shape, ctx: ExportContext): string {
  if (!shape.text) return "";
  const font = fontOf(shape);
  const frame = textFrame(shape);
  const layout = layoutText(shape.text, frame.width, font, ctx.measure);
  const boxWidth = frame.width ?? layout.width;
  const { x, anchor } = alignX(shape.textAlign, frame.x, boxWidth);
  const lh = lineHeight(font.size, font.lineHeight);
  const family = font.family === "note" ? ctx.fonts.note : ctx.fonts.sans;
  const color = shape.type === "sticky" ? STICKY_TEXT : shape.fill;
  const spans = layout.lines
    .map((line, i) => `<tspan x="${n(x)}" y="${n(frame.y + i * lh + lh / 2)}">${esc(line) || " "}</tspan>`)
    .join("");
  return `<text font-family="${esc(family)}" font-size="${n(font.size)}" font-weight="${font.weight}" fill="${paint(ctx, color)}" text-anchor="${anchor}" dominant-baseline="central" xml:space="preserve">${spans}</text>`;
}

/** Through a pen's points, which are x, y and pressure. A dot is a line to where it started. */
function penLine(points: number[]): string {
  const at: string[] = [];
  for (let i = 0; i + 2 < points.length; i += 3) at.push(`${n(points[i]!)} ${n(points[i + 1]!)}`);
  return at.length ? `M ${at.join(" L ")}${at.length === 1 ? ` L ${at[0]}` : ""}` : "";
}

function strokeAttrs(shape: Shape, ctx: ExportContext): string {
  if (shape.stroke === "none" || shape.strokeWidth <= 0) return "";
  return ` stroke="${paint(ctx, shape.stroke)}" stroke-width="${n(shape.strokeWidth)}"`;
}

function shapeSvg(shape: Shape, ctx: ExportContext, index: Map<string | null, Shape[]>, defs: string[]): string {
  if (shape.hidden) return "";
  const { x, y, w, h } = shape;
  const radius = shape.radius ? ` rx="${n(Math.min(shape.radius, w / 2, h / 2))}"` : "";
  let body: string;
  switch (shape.type) {
    case "group":
      body = (index.get(shape.id) ?? []).map((child) => shapeSvg(child, ctx, index, defs)).join("");
      break;
    case "frame": {
      const clipId = `clip-${defs.length}`;
      defs.push(`<clipPath id="${clipId}"><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${radius}/></clipPath>`);
      const children = (index.get(shape.id) ?? []).map((child) => shapeSvg(child, ctx, index, defs)).join("");
      body =
        `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${radius} fill="${paint(ctx, shape.fill)}"${strokeAttrs(shape, ctx)}/>` +
        (children ? `<g clip-path="url(#${clipId})">${children}</g>` : "");
      break;
    }
    case "rect":
    case "sticky":
      body = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${radius} fill="${paint(ctx, shape.fill)}"${strokeAttrs(shape, ctx)}/>` + textSvg(shape, ctx);
      break;
    case "ellipse":
      body = `<ellipse cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${paint(ctx, shape.fill)}"${strokeAttrs(shape, ctx)}/>`;
      break;
    case "line":
    case "arrow": {
      const { line, head } = linearPaths(shape, lookupIn(ctx));
      const color = paint(ctx, shape.stroke);
      body =
        `<path d="${line}" fill="none" stroke="${color}" stroke-width="${n(shape.strokeWidth)}" stroke-linecap="round"/>` +
        (head ? `<path d="${head}" fill="${color}" stroke="${color}" stroke-width="${n(shape.strokeWidth)}" stroke-linejoin="round"/>` : "");
      break;
    }
    case "path":
      body = ctx.pen
        ? `<path transform="translate(${n(x)} ${n(y)})" d="${ctx.pen(shape.points, shape.strokeWidth)}" fill="${paint(ctx, shape.stroke)}"/>`
        : `<path transform="translate(${n(x)} ${n(y)})" d="${penLine(shape.points)}" fill="none" stroke="${paint(ctx, shape.stroke)}" stroke-width="${n(Math.max(1, shape.strokeWidth * 2))}" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    case "text":
      body = textSvg(shape, ctx);
      break;
    case "image":
      body = shape.src
        ? `<image href="${esc(shape.src)}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none"/>`
        : "";
      break;
    case "instance":
      // The export context holds expanded shapes (expandInstances), so instances arrive as frames.
      body = "";
      break;
  }
  const attrs = [
    shape.opacity < 1 ? ` opacity="${n(shape.opacity)}"` : "",
    rotationTransform(shape) ? ` transform="${rotationTransform(shape)}"` : "",
  ].join("");
  return attrs ? `<g${attrs}>${body}</g>` : body;
}

/**
 * An SVG document of the given shapes (and everything inside frames among
 * them), cropped to their bounds plus padding.
 */
export function exportSvg(ids: string[], ctx: ExportContext, padding = 0): { svg: string; width: number; height: number } | null {
  ctx = { ...ctx, shapes: normalizeGroups(ctx.shapes) };
  const index = childrenIndex(ctx.shapes);
  const lookup = lookupIn(ctx);
  const roots = topLevelIds(ctx.shapes, ids).map((id) => ctx.shapes.get(id)).filter((s): s is Shape => Boolean(s) && !effectiveHidden(ctx.shapes, s!.id));
  const bounds = unionRects(roots.map((s) => shapeBounds(s, lookup)));
  if (!bounds) return null;
  // Pen strokes and thick lines reach past their points; leave room for them.
  const bleed = Math.max(0, ...roots.flatMap((s) => [s, ...descendantsOf(index, s.id)]).filter((s) => !effectiveHidden(ctx.shapes, s.id)).map((s) => (s.type === "frame" || s.type === "group" ? 0 : s.strokeWidth * 2)));
  const pad = padding + (roots.every((s) => s.type === "frame") ? 0 : bleed);
  const view: Rect = { x: bounds.x - pad, y: bounds.y - pad, w: Math.max(1, bounds.w + pad * 2), h: Math.max(1, bounds.h + pad * 2) };
  // Keep the canvas's stacking order, not the order things were selected in.
  const order = new Map<string, number>();
  let i = 0;
  const walk = (parent: string | null) => {
    for (const child of index.get(parent) ?? []) {
      order.set(child.id, i++);
      walk(child.id);
    }
  };
  walk(null);
  roots.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const defs: string[] = [];
  const body = roots.map((shape) => shapeSvg(shape, ctx, index, defs)).join("");
  const width = Math.ceil(view.w);
  const height = Math.ceil(view.h);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(view.x)} ${n(view.y)} ${n(view.w)} ${n(view.h)}">` +
    (defs.length ? `<defs>${defs.join("")}</defs>` : "") +
    body +
    `</svg>`;
  return { svg, width, height };
}

/** ASCII names, stable id order and numeric suffixes keep all generated variables unique. */
export function styleCssNames(styles: ReadonlyMap<string, SharedStyle> = new Map()): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const [id, style] of [...styles].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let base = style.name.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "style";
    if (!/^[a-z]/.test(base)) base = `style-${base}`;
    let candidate = `--${base}`;
    let index = 1;
    const keys = (name: string) => style.kind === "text" ? [name, `${name}-size`, `${name}-weight`, `${name}-line-height`] : [name];
    while (keys(candidate).some((key) => used.has(key))) candidate = `--${base}-${++index}`;
    keys(candidate).forEach((key) => used.add(key));
    names.set(id, candidate);
  }
  return names;
}

/** Definitions travel with copied CSS, so its named values work without a separate stylesheet. */
function sharedDecls(shape: Shape, ctx: ExportContext): string[] {
  const names = styleCssNames(ctx.styles);
  const declarations: string[] = [];
  for (const id of new Set([shape.fillStyle, shape.strokeStyle, shape.textStyle])) {
    if (!id) continue;
    const style = ctx.styles?.get(id);
    const name = names.get(id);
    if (!style || !name) continue;
    if (style.kind === "colour") declarations.push(`${name}: ${style.value === "none" ? "transparent" : ctx.resolve(style.value)};`);
    else declarations.push(`${name}-size: ${n(style.value.fontSize)}px;`, `${name}-weight: ${style.value.fontWeight};`, `${name}-line-height: ${n(style.value.lineHeight)}px;`);
  }
  return declarations;
}

/** A declaration's named style, or its concrete colour and original theme-token comment. */
function colorDecl(ctx: ExportContext, prop: string, color: string, suffix = "", styleId?: string | null): string {
  const style = styleId ? ctx.styles?.get(styleId) : undefined;
  const name = style?.kind === "colour" ? styleCssNames(ctx.styles).get(style.id) : undefined;
  const token = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
  return `${prop}: ${suffix}${name ? `var(${name})` : ctx.resolve(color)};${token ? ` /* ${token} */` : ""}`;
}

function styleDecls(shape: Shape, ctx: ExportContext): string[] {
  const decls = sharedDecls(shape, ctx);
  const textStyle = shape.textStyle ? ctx.styles?.get(shape.textStyle) : undefined;
  const textName = textStyle?.kind === "text" ? styleCssNames(ctx.styles).get(textStyle.id) : undefined;
  const textValue = (part: string, fallback: string) => textName ? `var(${textName}-${part})` : fallback;
  const hasFill = shape.fill !== "none" && shape.fill !== "";
  const hasStroke = shape.stroke !== "none" && shape.strokeWidth > 0;
  switch (shape.type) {
    case "group":
      return shape.opacity < 1 ? [...decls, `opacity: ${n(shape.opacity)};`] : decls;
    case "text":
      decls.push(colorDecl(ctx, "color", hasFill ? shape.fill : "transparent", "", shape.fillStyle));
      decls.push(
        `font-family: ${ctx.fonts.sans};`,
        `font-size: ${textValue("size", `${n(shape.fontSize)}px`)};`,
        `font-weight: ${textValue("weight", String(shape.fontWeight))};`,
        `line-height: ${textValue("line-height", `${n(lineHeight(shape.fontSize, shape.lineHeight))}px`)};`,
        `text-align: ${shape.textAlign};`,
        `white-space: pre-wrap;`,
      );
      break;
    case "line":
    case "arrow": {
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = shape.points;
      decls.push(`width: ${n(Math.hypot(x2 - x1, y2 - y1))}px;`, `height: 0;`);
      if (hasStroke) decls.push(colorDecl(ctx, "border-top", shape.stroke, `${n(shape.strokeWidth)}px solid `, shape.strokeStyle));
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      if (round(angle) !== 0) decls.push(`transform: rotate(${n(angle)}deg);`, `transform-origin: 0 0;`);
      return decls;
    }
    case "sticky":
      if (hasFill) decls.push(colorDecl(ctx, "background", shape.fill, "", shape.fillStyle));
      decls.push(colorDecl(ctx, "color", STICKY_TEXT), `font-family: ${ctx.fonts.note};`, `font-size: ${textValue("size", `${n(shape.fontSize)}px`)};`, `font-weight: ${textValue("weight", String(shape.fontWeight))};`, `line-height: ${textValue("line-height", `${n(lineHeight(shape.fontSize, shape.lineHeight))}px`)};`, `padding: 16px;`, `box-sizing: border-box;`);
      break;
    default:
      if (hasFill && shape.type !== "path" && shape.type !== "image") decls.push(colorDecl(ctx, "background", shape.fill, "", shape.fillStyle));
  }
  if (hasStroke && shape.type !== "path" && shape.type !== "text") decls.push(colorDecl(ctx, "border", shape.stroke, `${n(shape.strokeWidth)}px solid `, shape.strokeStyle));
  if (shape.type === "ellipse") decls.push(`border-radius: 50%;`);
  else if (shape.radius > 0) decls.push(`border-radius: ${n(shape.radius)}px;`);
  if (shape.opacity < 1) decls.push(`opacity: ${n(shape.opacity)};`);
  if (shape.rotation) decls.push(`transform: rotate(${n(shape.rotation)}deg);`);
  return decls;
}

/** "Copy CSS" for one shape: its size and look, the way design tools hand them off. */
export function shapeCss(shape: Shape, ctx: ExportContext): string {
  // Selected instances use their expanded main-frame appearance, like image exports.
  shape = ctx.shapes.get(shape.id) ?? shape;
  if (shape.type === "group") shape = normalizeGroups(ctx.shapes).get(shape.id) ?? shape;
  const size = shape.type === "line" || shape.type === "arrow" ? [] : [`width: ${n(shape.w)}px;`, `height: ${n(shape.h)}px;`];
  const label = shape.name || TYPE_LABEL[shape.type];
  return [`/* ${label.replace(/\*\//g, "")} */`, ...size, ...styleDecls(shape, ctx)].join("\n");
}

function slug(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z]/.test(s) ? s : `el-${s || "shape"}`;
}

/**
 * "Copy as HTML/CSS" for a frame: one absolutely positioned element per
 * shape inside a relatively positioned box, with a <style> block. Pen
 * strokes and lines become inline SVG; that's the honest way to hand them off.
 */
export function frameHtml(frameId: string, ctx: ExportContext): string | null {
  ctx = { ...ctx, shapes: normalizeGroups(ctx.shapes) };
  const frame = ctx.shapes.get(frameId);
  if (!frame || frame.type !== "frame" || effectiveHidden(ctx.shapes, frameId)) return null;
  const index = childrenIndex(ctx.shapes);
  const used = new Map<string, number>();
  const className = (shape: Shape) => {
    const base = slug(shape.name || TYPE_LABEL[shape.type]);
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  };
  const rules: string[] = [];
  const rule = (cls: string, decls: string[]) => rules.push(`.${cls} {\n${decls.map((d) => `  ${d}`).join("\n")}\n}`);

  const element = (shape: Shape, parent: Shape | null, depth: number): string => {
    if (shape.hidden) return "";
    const cls = className(shape);
    const indent = "  ".repeat(depth);
    const position = parent
      ? [`position: absolute;`, `left: ${n(shape.x - parent.x)}px;`, `top: ${n(shape.y - parent.y)}px;`]
      : [`position: relative;`];
    const size = [`width: ${n(shape.w)}px;`, `height: ${n(shape.h)}px;`];
    switch (shape.type) {
      case "group": {
        rule(cls, [...position, ...size, ...styleDecls(shape, ctx), `overflow: visible;`]);
        const children = (index.get(shape.id) ?? []).map((child) => element(child, shape, depth + 1)).filter(Boolean);
        return `${indent}<div class="${cls}">${children.length ? `\n${children.join("\n")}\n${indent}` : ""}</div>`;
      }
      case "frame": {
        rule(cls, [...position, ...size, ...styleDecls(shape, ctx), `overflow: hidden;`]);
        const children = (index.get(shape.id) ?? []).map((child) => element(child, shape, depth + 1)).filter(Boolean);
        return `${indent}<div class="${cls}">${children.length ? `\n${children.join("\n")}\n${indent}` : ""}</div>`;
      }
      case "text":
        rule(cls, [...position, ...(shape.wrap ? [`width: ${n(shape.w)}px;`] : [`white-space: pre;`]), `margin: 0;`, ...styleDecls(shape, ctx)]);
        return `${indent}<p class="${cls}">${esc(shape.text)}</p>`;
      case "sticky":
        rule(cls, [...position, ...size, ...styleDecls(shape, ctx), `margin: 0;`, `white-space: pre-wrap;`]);
        return `${indent}<p class="${cls}">${esc(shape.text)}</p>`;
      case "image":
        rule(cls, [...position, ...size, ...styleDecls(shape, ctx), `object-fit: fill;`]);
        return `${indent}<img class="${cls}" src="${esc(shape.src)}" alt="${esc(shape.name)}" />`;
      case "line":
      case "arrow":
      case "path": {
        const svg = exportSvg([shape.id], ctx);
        if (!svg) return "";
        const bounds = shapeBounds(shape, lookupIn(ctx));
        const bleed = (svg.width - bounds.w) / 2;
        rule(cls, [
          `position: absolute;`,
          `left: ${n(bounds.x - bleed - (parent?.x ?? 0))}px;`,
          `top: ${n(bounds.y - bleed - (parent?.y ?? 0))}px;`,
          `overflow: visible;`,
        ]);
        return `${indent}${svg.svg.replace("<svg ", `<svg class="${cls}" `)}`;
      }
      default:
        rule(cls, [...position, ...size, ...styleDecls(shape, ctx)]);
        return `${indent}<div class="${cls}"></div>`;
    }
  };

  const markup = element(frame, null, 0);
  return `<style>\n${rules.join("\n")}\n</style>\n${markup}\n`;
}
