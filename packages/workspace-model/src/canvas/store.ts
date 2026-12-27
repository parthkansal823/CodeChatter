import type * as Y from "yjs";
import { normalizeGroups } from "./groups.js";
import { readShape, type CanvasKind, type Shape } from "./shape.js";
import { readStyles, resolveStyle, type SharedStyle } from "./styles.js";
import type { Measure } from "./text-layout.js";
import { childrenIndex } from "./tree.js";

type Listener = () => void;
const sameIds = (a: string[] | undefined, b: string[]) => !!a && a.length === b.length && a.every((id, i) => id === b[i]);
const sameShape = (a: Shape | undefined, b: Shape) => a === b || !!a && (Object.keys(b) as Array<keyof Shape>).every((key) => a[key] === b[key] || ((key === "overrides" || key === "points") && JSON.stringify(a[key]) === JSON.stringify(b[key])));
const sameCatalog = (a: ReadonlyMap<string, SharedStyle>, b: ReadonlyMap<string, SharedStyle>) => a.size === b.size && [...a].every(([id, value]) => JSON.stringify(value) === JSON.stringify(b.get(id)));

/** Immutable raw and resolved snapshots: style edits derive appearance without rewriting a shape. */
export class ShapeStore {
  private raw = new Map<string, Shape>();
  private shapes = new Map<string, Shape>();
  private catalog: ReadonlyMap<string, SharedStyle> = new Map();
  /** Every style, deleted ones too, as of the last read. */
  private everyStyle: ReadonlyMap<string, SharedStyle> = new Map();
  /** Each raw shape's resolved one, so a change resolves (and measures text) only where it lands. Emptied when a style changes. */
  private resolvedFrom = new WeakMap<Shape, Shape>();
  private byId = new Map<string, Set<Listener>>();
  private structureListeners = new Set<Listener>();
  private anyListeners = new Set<Listener>();
  private allSnapshot: ReadonlyMap<string, Shape> | null = null;
  private childIdsCache = new Map<string | null, string[]>();
  private structureStale = true;
  private picks = new WeakMap<readonly string[], Shape[]>();
  readonly autoFrames = new Set<string>();
  lastChanged: ReadonlySet<string> = new Set();

  constructor(private readonly map: Y.Map<Y.Map<unknown>>, private readonly kind: CanvasKind, private readonly styleMap?: Y.Map<Y.Map<unknown>>, private readonly measure?: Measure) {
    map.forEach((entry, id) => this.raw.set(id, readShape(id, entry, kind)));
    this.refresh(new Set(), true, false);
    map.observeDeep(this.onChange);
    styleMap?.observeDeep(this.onStyles);
  }
  destroy() { this.map.unobserveDeep(this.onChange); this.styleMap?.unobserveDeep(this.onStyles); }
  private onStyles = () => this.refresh(new Set(), false);
  private onChange = (events: Array<Y.YEvent<Y.AbstractType<unknown>>>) => {
    const changed = new Set<string>(); let structure = false;
    for (const event of events) {
      const keys = (event as Y.YMapEvent<unknown>).keysChanged;
      if (event.target === this.map) { keys.forEach((id) => changed.add(id)); structure = true; }
      else if (typeof event.path[0] === "string") {
        changed.add(event.path[0]);
        if (keys?.has("z") || keys?.has("parentId") || keys?.has("type")) structure = true;
      }
    }
    this.refresh(changed, structure);
  };
  private refresh(rawIds: Set<string>, structure: boolean, notify = true) {
    for (const id of rawIds) {
      const entry = this.map.get(id);
      if (entry) this.raw.set(id, readShape(id, entry, this.kind)); else this.raw.delete(id);
    }
    const catalog = readStyles(this.styleMap);
    if (!sameCatalog(this.catalog, catalog)) this.catalog = catalog;
    const everyStyle = readStyles(this.styleMap, true);
    if (!sameCatalog(this.everyStyle, everyStyle)) { this.everyStyle = everyStyle; this.resolvedFrom = new WeakMap(); }
    const resolved = new Map([...this.raw].map(([id, shape]) => [id, this.resolve(shape)]));
    const derived = normalizeGroups(resolved), next = new Map<string, Shape>(), changed = new Set<string>();
    this.autoFrames.clear();
    for (const [id, shape] of derived) {
      const previous = this.shapes.get(id);
      next.set(id, sameShape(previous, shape) ? previous! : shape);
      if (next.get(id) !== previous) changed.add(id);
      if (shape.type === "frame" && shape.layout !== "none") this.autoFrames.add(id);
    }
    for (const id of this.shapes.keys()) if (!next.has(id)) changed.add(id);
    this.shapes = next; this.lastChanged = changed;
    if (changed.size) this.allSnapshot = null;
    if (structure) this.structureStale = true;
    if (!notify) return;
    for (const id of changed) this.byId.get(id)?.forEach((listener) => listener());
    if (structure) [...this.structureListeners].forEach((listener) => listener());
    [...this.anyListeners].forEach((listener) => listener());
  }
  /** Text measures differently (a web font finished loading): size styled text again. */
  remeasure = () => { this.resolvedFrom = new WeakMap(); this.refresh(new Set(), false); };
  private resolve(raw: Shape): Shape {
    let shape = this.resolvedFrom.get(raw);
    if (!shape) this.resolvedFrom.set(raw, (shape = resolveStyle(raw, this.everyStyle, this.measure)));
    return shape;
  }
  get = (id: string): Shape | undefined => this.shapes.get(id);
  has = (id: string) => this.shapes.has(id);
  get size() { return this.shapes.size; }
  styles = (): ReadonlyMap<string, SharedStyle> => this.catalog;
  all = (): ReadonlyMap<string, Shape> => { this.allSnapshot ??= new Map(this.shapes); return this.allSnapshot; };
  childIds = (parentId: string | null): string[] => {
    if (this.structureStale) {
      const index = childrenIndex(this.shapes), next = new Map<string | null, string[]>();
      for (const [parent, list] of index) {
        const ids = list.map((s) => s.id), previous = this.childIdsCache.get(parent);
        next.set(parent, sameIds(previous, ids) ? previous! : ids);
      }
      this.childIdsCache = next; this.structureStale = false;
    }
    let ids = this.childIdsCache.get(parentId);
    if (!ids) this.childIdsCache.set(parentId, (ids = []));
    return ids;
  };
  pick = (ids: readonly string[]): Shape[] => {
    const next = ids.map((id) => this.shapes.get(id)).filter((s): s is Shape => !!s), previous = this.picks.get(ids);
    if (previous && previous.length === next.length && previous.every((s, i) => s === next[i])) return previous;
    this.picks.set(ids, next); return next;
  };
  subscribeShape = (id: string, listener: Listener) => {
    let set = this.byId.get(id); if (!set) this.byId.set(id, (set = new Set())); set.add(listener);
    return () => { set.delete(listener); if (set.size === 0) this.byId.delete(id); };
  };
  subscribeStructure = (listener: Listener) => { this.structureListeners.add(listener); return () => { this.structureListeners.delete(listener); }; };
  subscribeAny = (listener: Listener) => { this.anyListeners.add(listener); return () => { this.anyListeners.delete(listener); }; };
}
