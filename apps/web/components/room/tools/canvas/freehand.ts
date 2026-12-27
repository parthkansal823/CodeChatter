/** How a pen's stroke looks, on the canvas and in what's exported from it. */
import { getStroke } from "perfect-freehand";

const r2 = (n: number) => Math.round(n * 100) / 100;

const outlines = new WeakMap<number[], Map<number, string>>();

/**
 * A pen stroke's outline as SVG path data (relative to the shape's origin).
 * Pressure from a mouse is a flat 0.5, so it's simulated from speed instead.
 */
export function freehandPath(points: number[], strokeWidth: number): string {
  let bySize = outlines.get(points);
  const cached = bySize?.get(strokeWidth);
  if (cached !== undefined) return cached;
  const input: number[][] = [];
  let realPressure = false;
  for (let i = 0; i + 2 < points.length; i += 3) {
    input.push([points[i]!, points[i + 1]!, points[i + 2]!]);
    if (points[i + 2] !== 0.5) realPressure = true;
  }
  const stroke = getStroke(input, {
    size: Math.max(1, strokeWidth * 2),
    thinning: 0.5,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !realPressure,
    last: true,
  });
  let d = "";
  if (stroke.length > 0) {
    const parts: Array<string | number> = ["M", r2(stroke[0]![0]), r2(stroke[0]![1]), "Q"];
    stroke.forEach(([x0, y0], i) => {
      const [x1, y1] = stroke[(i + 1) % stroke.length]!;
      parts.push(r2(x0), r2(y0), r2((x0 + x1) / 2), r2((y0 + y1) / 2));
    });
    parts.push("Z");
    d = parts.join(" ");
  }
  if (!bySize) {
    bySize = new Map();
    outlines.set(points, bySize);
  }
  bySize.set(strokeWidth, d);
  return d;
}
