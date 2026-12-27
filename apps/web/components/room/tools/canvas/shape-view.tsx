"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { expandInstances } from "@codechatter/workspace-model/canvas/components";
import { fontOf, linearPaths, rotationTransform, STICKY_TEXT, textFrame } from "@codechatter/workspace-model/canvas/draw";
import type { Shape } from "@codechatter/workspace-model/canvas/shape";
import { alignX, layoutText, lineHeight } from "@codechatter/workspace-model/canvas/text-layout";
import { childrenIndex } from "@codechatter/workspace-model/canvas/tree";

import type { Editor } from "./editor";
import { freehandPath } from "./freehand";
import { useAllShapes, useAtom, useAtomSelector, useChildIds, useEditor, useShape } from "./hooks";
import { measureAtom } from "./measure";

const paint = (color: string) => (color === "none" || !color ? "none" : color);

/**
 * The shapes of one parent (null: the canvas), in stacking order. Each child
 * subscribes to its own shape, so a change to one shape re-renders one
 * component, and panning doesn't re-render shapes at all.
 */
export function ShapeLayer({ parentId, locked = false }: { parentId: string | null; locked?: boolean }) {
  const editor = useEditor();
  const ids = useChildIds(editor, parentId);
  return (
    <>
      {ids.map((id) => (
        <ShapeNode key={id} id={id} parentLocked={locked} />
      ))}
    </>
  );
}

function useIsEditing(editor: Editor, id: string) {
  const get = () => editor.editingId.get() === id;
  return useSyncExternalStore(editor.editingId.subscribe, get, get);
}

function ShapeNode({ id, parentLocked }: { id: string; parentLocked: boolean }) {
  const editor = useEditor();
  const shape = useShape(editor, id);
  // The eraser has touched it: faint until the pointer lifts and it goes.
  const erasing = useAtomSelector(editor.erasing, (doomed) => doomed.has(id));
  if (!shape || shape.hidden) return null;
  const locked = parentLocked || shape.locked;
  return (
    <g
      data-shape-id={shape.id}
      opacity={erasing ? 0.2 : shape.opacity < 1 ? shape.opacity : undefined}
      transform={rotationTransform(shape)}
    >
      <ShapeBody shape={shape} locked={locked} />
    </g>
  );
}

type ExpandedContent = { shapes: ReadonlyMap<string, Shape>; index: Map<string | null, Shape[]> };

function ShapeBody({ shape, locked, expanded }: { shape: Shape; locked: boolean; expanded?: ExpandedContent }) {
  const { x, y, w, h } = shape;
  // Locked shapes let clicks through to whatever is under them.
  const pe = locked ? "none" : "all";
  const radius = Math.min(shape.radius, w / 2, h / 2);
  const stroke = shape.stroke !== "none" && shape.strokeWidth > 0 ? { stroke: shape.stroke, strokeWidth: shape.strokeWidth } : {};
  switch (shape.type) {
    case "frame":
      return <FrameBody shape={shape} locked={locked}>{expanded ? <ExpandedLayer parentId={shape.id} locked={locked} content={expanded} /> : undefined}</FrameBody>;
    case "group":
      return expanded ? <ExpandedLayer parentId={shape.id} locked={locked} content={expanded} /> : <ShapeLayer parentId={shape.id} locked={locked} />;
    case "instance":
      return expanded ? null : <InstanceBody shape={shape} locked={locked} />;
    case "rect":
      return <rect x={x} y={y} width={w} height={h} rx={radius || undefined} pointerEvents={pe} style={{ fill: paint(shape.fill), ...stroke }} />;
    case "ellipse":
      return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} pointerEvents={pe} style={{ fill: paint(shape.fill), ...stroke }} />;
    case "sticky":
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx={radius || 2} pointerEvents={pe} style={{ fill: paint(shape.fill), ...stroke }} />
          <ShapeText shape={shape} />
        </>
      );
    case "text":
      return (
        <>
          <rect x={x} y={y} width={Math.max(w, 4)} height={Math.max(h, 4)} fill="none" pointerEvents={pe} />
          <ShapeText shape={shape} />
        </>
      );
    case "line":
    case "arrow":
      return <LinearBody shape={shape} locked={locked} shapes={expanded?.shapes} />;
    case "path":
      return (
        <path
          transform={`translate(${x} ${y})`}
          d={freehandPath(shape.points, shape.strokeWidth)}
          pointerEvents={pe}
          style={{ fill: paint(shape.stroke), stroke: "transparent", strokeWidth: 6 }}
        />
      );
    case "image":
      return shape.src ? (
        <image href={shape.src} x={x} y={y} width={w} height={h} preserveAspectRatio="none" pointerEvents={pe} />
      ) : (
        <rect x={x} y={y} width={w} height={h} pointerEvents={pe} style={{ fill: "var(--muted)" }} />
      );
  }
}

/** Virtual descendants keep the instance's hit target while sharing the live shape painters. */
function ExpandedLayer({ parentId, locked, content }: { parentId: string; locked: boolean; content: ExpandedContent }) {
  return (content.index.get(parentId) ?? []).map((shape) => shape.hidden ? null : (
    <g key={shape.id} data-instance-shape-id={shape.id} opacity={shape.opacity < 1 ? shape.opacity : undefined} transform={rotationTransform(shape)}>
      <ShapeBody shape={shape} locked={locked || shape.locked} expanded={content} />
    </g>
  ));
}

/** Components stay live: edits to any main descendant refresh its instances, including nested groups. */
function InstanceBody({ shape, locked }: { shape: Shape; locked: boolean }) {
  const editor = useEditor();
  const shapes = useAllShapes(editor);
  const expanded = expandInstances(shapes);
  const root = expanded.get(shape.id);
  if (!root || root.type !== "frame") return null;
  return <ShapeBody shape={root} locked={locked} expanded={{ shapes: expanded, index: childrenIndex(expanded) }} />;
}

function FrameBody({ shape, locked, children }: { shape: Shape; locked: boolean; children?: ReactNode }) {
  const editor = useEditor();
  const zoom = useSyncExternalStore(editor.camera.subscribe, () => editor.camera.get().zoom, () => 1);
  const { id, x, y, w, h } = shape;
  const radius = Math.min(shape.radius, w / 2, h / 2) || undefined;
  const clipId = `cc-clip-${id}`;
  const stroke = shape.stroke !== "none" && shape.strokeWidth > 0 ? { stroke: shape.stroke, strokeWidth: shape.strokeWidth } : {};
  return (
    <>
      {!shape.parentId && (
        <text
          x={x}
          y={y - 6 / zoom}
          fontSize={11 / zoom}
          className="fill-muted-foreground font-sans select-none"
          pointerEvents={locked ? "none" : "all"}
          style={{ cursor: "default" }}
        >
          {shape.name}
        </text>
      )}
      <rect data-frame-body="" x={x} y={y} width={w} height={h} rx={radius} pointerEvents={locked ? "none" : "all"} style={{ fill: paint(shape.fill), ...stroke }} />
      <defs>
        <clipPath id={clipId}>
          <rect x={x} y={y} width={w} height={h} rx={radius} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {children ?? <ShapeLayer parentId={id} locked={locked} />}
      </g>
    </>
  );
}

function LinearBody({ shape, locked, shapes }: { shape: Shape; locked: boolean; shapes?: ReadonlyMap<string, Shape> }) {
  const editor = useEditor();
  const start = useShape(editor, shape.startId);
  const end = useShape(editor, shape.endId);
  const lookup = (id: string) => shapes?.get(id) ?? (id === start?.id ? start : id === end?.id ? end : undefined);
  const { line, head } = linearPaths(shape, lookup);
  const width = shape.strokeWidth;
  return (
    <>
      <path d={line} fill="none" stroke="transparent" strokeWidth={Math.max(12, width + 8)} pointerEvents={locked ? "none" : "stroke"} />
      <path d={line} fill="none" strokeLinecap="round" pointerEvents="none" style={{ stroke: paint(shape.stroke), strokeWidth: width }} />
      {head && (
        <path d={head} strokeLinejoin="round" pointerEvents="none" style={{ fill: paint(shape.stroke), stroke: paint(shape.stroke), strokeWidth: width }} />
      )}
    </>
  );
}

function ShapeText({ shape }: { shape: Shape }) {
  const editor = useEditor();
  const measure = useAtom(measureAtom);
  const editing = useIsEditing(editor, shape.id);
  if (editing || !shape.text) return null;
  const font = fontOf(shape);
  const frame = textFrame(shape);
  const layout = layoutText(shape.text, frame.width, font, measure);
  const { x, anchor } = alignX(shape.textAlign, frame.x, frame.width ?? layout.width);
  const lh = lineHeight(font.size, font.lineHeight);
  return (
    <text
      fontSize={font.size}
      fontWeight={font.weight}
      textAnchor={anchor}
      dominantBaseline="central"
      pointerEvents="none"
      className={font.family === "note" ? "font-note" : "font-sans"}
      style={{ fill: paint(shape.type === "sticky" ? STICKY_TEXT : shape.fill), whiteSpace: "pre" }}
    >
      {layout.lines.map((line, i) => (
        <tspan key={i} x={x} y={frame.y + i * lh + lh / 2}>
          {line || " "}
        </tspan>
      ))}
    </text>
  );
}
