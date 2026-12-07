import { count } from './profiler.ts';
import { shapeOf, bounds, edgesOf } from './shape.ts';
import type { Edge } from './shape.ts';
import type { Box, CollisionMap, Gate, GateId, Obstacle, PlayableArea, Vec2, World } from './types.ts';
import { hypot } from './math.ts';
import { BUCKET, bucketBox, cellsAlong, flatGrid } from './buckets.ts';
import { gateIndex, gateShape } from './gate-index.ts';
import { PREPARATION_CHUNK } from './obstacle-cache.ts';
import { voidEdges } from './playable-area.ts';

// Sight casting (#1184): rays against the map's edges, for lines of sight, reach and visibility polygons.
// It owns its own index of what blocks sight, built from the obstacle list; collision (`movement.ts`) keeps
// its colliders separately, and both read where the gates are from `gate-index.ts`.

/**
 * Whether sight and shots pass an obstacle of this kind while bodies and hands do not (29): a
 * window, a low pipe run or a hedge, which the game, being 2D, treats the same way (17.2.8 M34).
 */
export const seeThrough = (kind: string | undefined): boolean => kind === 'window' || kind === 'pipe' || kind === 'hedge';
/** How far an eye sees, in world units. */
export const VISION = 620;
/** A visibility polygon vertex, which keeps the ray angle that produced it. */
export interface VisibilityPoint extends Vec2 {
  angle: number;
  length: World;
}
/**
 * What casts visibility polygons for a game: the Rust core (`sight-core.ts`, `rust/core/src/sight.rs`),
 * which `createGame` attaches to every stepping game. The TypeScript cast retired in #1175; this module
 * keeps the index the core is uploaded from and the line and reach checks.
 */
export interface SightCaster {
  visibilityPolygon(map: CollisionMap, origin: Vec2, radius?: World): VisibilityPoint[];
}

/** The map fields sight indexing reads: obstacles, plus the playable area's void walls when present. */
export type SightMap = Pick<CollisionMap, 'obstacles'> & Partial<Pick<CollisionMap, 'width' | 'height' | 'playableArea'>>;

interface SightIndex {
  count: number;
  width: World | undefined;
  height: World | undefined;
  area: PlayableArea | undefined;
  /** Every edge of every obstacle and void perimeter that blocks sight, obstacles first. */
  segments: Edge[];
  /** Indices into `segments`, bucketed by `BUCKET`-sized cell, each under every cell its bounds touch. */
  sight: Map<string, number[]>;
  /** The edges of each see-through obstacle, in obstacle order: hands stop at them. */
  windows: Edge[][];
  /** Indices into `windows`, bucketed under every cell the obstacle's bounds touch. */
  through: Map<string, number[]>;
}
const edgeBox = (edge: Edge): Box => {
  const x = Math.min(edge.a.x, edge.b.x), y = Math.min(edge.a.y, edge.b.y);
  return { x, y, w: Math.max(edge.a.x, edge.b.x) - x, h: Math.max(edge.a.y, edge.b.y) - y };
};
function* buildSightIndex(map: SightMap): Generator<void, SightIndex> {
  const obstacles = map.obstacles;
  const segments: Edge[] = [], sight = new Map<string, number[]>(), windows: Edge[][] = [], through = new Map<string, number[]>();
  let work = 0;
  for (const o of obstacles) {
    const shape = shapeOf(o);
    if (seeThrough(o.kind)) { bucketBox(through, bounds(shape), windows.length); windows.push(edgesOf(shape)); }
    else for (const edge of edgesOf(shape)) {
      const i = segments.length;
      segments.push(edge);
      bucketBox(sight, edgeBox(edge), i);
    }
    if (++work % PREPARATION_CHUNK === 0) yield;
  }
  // Everything off the playable area (the outer arena edge and interior holes) is a tall structure
  // whose perimeter blocks sight like a wall (#1606).
  if (map.playableArea && Number.isFinite(map.width) && Number.isFinite(map.height) && map.width! > 0 && map.height! > 0) {
    for (const e of voidEdges({ width: map.width!, height: map.height!, playableArea: map.playableArea })) {
      const edge: Edge = { a: { x: e.x1, y: e.y1 }, b: { x: e.x2, y: e.y2 } };
      const i = segments.length;
      segments.push(edge);
      bucketBox(sight, edgeBox(edge), i);
      if (++work % PREPARATION_CHUNK === 0) yield;
    }
  }
  if (work % PREPARATION_CHUNK !== 0) yield;
  return { count: obstacles.length, width: map.width, height: map.height, area: map.playableArea, segments, sight, windows, through };
}
const sightCache = new WeakMap<readonly Obstacle[], SightIndex>();
const sameSightSource = (cached: SightIndex | undefined, map: SightMap): cached is SightIndex =>
  !!cached && cached.count === map.obstacles.length && cached.width === map.width
  && cached.height === map.height && cached.area === map.playableArea;
const sightIndex = {
  get(map: SightMap): SightIndex {
    const cached = sightCache.get(map.obstacles);
    if (sameSightSource(cached, map)) return cached;
    const run = buildSightIndex(map);
    let next = run.next();
    while (!next.done) next = run.next();
    sightCache.set(map.obstacles, next.value);
    return next.value;
  },
  async prepare(map: SightMap, yieldControl: () => Promise<void>): Promise<void> {
    for (;;) {
      const obstacles = map.obstacles, width = map.width, height = map.height, area = map.playableArea;
      if (sameSightSource(sightCache.get(obstacles), map)) return;
      const run = buildSightIndex(map), count = obstacles.length;
      let next = run.next();
      while (!next.done) {
        await yieldControl();
        if (map.obstacles !== obstacles || obstacles.length !== count
          || map.width !== width || map.height !== height || map.playableArea !== area) break;
        next = run.next();
      }
      if (!next.done) continue;
      sightCache.set(obstacles, next.value);
      return;
    }
  },
};
/** Prepare the sight index ahead of the first query, yielding between bounded batches (see `ObstacleCache`). */
export const prepareSightIndex = (map: SightMap, yieldControl: () => Promise<void>): Promise<void> => sightIndex.prepare(map, yieldControl);

// Each gate's sight edges, built on first use, since a map copy that differs only in its gates (such as a
// contestant's remembered doors) copies the gate list. Indexed like `map.gates`, and rebuilt when the list grows.
const gateEdgeCache = new WeakMap<Gate[], { count: number; edges: (Edge[] | undefined)[] }>();
function gateEdgeList(map: Pick<CollisionMap, 'gates'>): (Edge[] | undefined)[] {
  let cached = gateEdgeCache.get(map.gates);
  if (cached?.count !== map.gates.length) gateEdgeCache.set(map.gates, cached = { count: map.gates.length, edges: [] });
  return cached.edges;
}
const gateEdges = (map: Pick<CollisionMap, 'gates'>, edges: (Edge[] | undefined)[], i: number): Edge[] => edges[i] ??= edgesOf(shapeOf(gateShape(map.gates[i])));

const flatEdges = (edges: Edge[]): Float64Array => Float64Array.from(edges.flatMap(e => [e.a.x, e.a.y, e.b.x, e.b.y]));
/** Lists of edges as one flat edge array and `lists.length + 1` offsets, list `i` from `offsets[i]` to `offsets[i + 1]`. */
function flatLists(lists: Edge[][]): { edges: Float64Array; offsets: Uint32Array } {
  const offsets = new Uint32Array(lists.length + 1);
  lists.forEach((list, i) => { offsets[i + 1] = offsets[i] + list.length; });
  return { edges: flatEdges(lists.flat()), offsets };
}
/**
 * The sight index as flat arrays for the Rust core (#1175): `[ax, ay, bx, by]` per edge, and its cells; and
 * the see-through obstacles' edges, with offsets per obstacle, and their cells (#1233, `reachClear`).
 */
export function sightTables(map: SightMap): {
  segments: Float64Array; grid: Int32Array; through: { edges: Float64Array; offsets: Uint32Array; grid: Int32Array };
} {
  const { segments, sight, windows, through } = sightIndex.get(map);
  return { segments: flatEdges(segments), grid: flatGrid(sight), through: { ...flatLists(windows), grid: flatGrid(through) } };
}
/**
 * The gates as flat arrays for the Rust core: every gate's edges, open or not, with offsets per gate; their
 * boxes (`gateShape`, `x, y, w, h`), which collision tests; and their cells.
 */
export function gateTables(map: Pick<CollisionMap, 'gates'>): { edges: Float64Array; offsets: Uint32Array; boxes: Float64Array; grid: Int32Array } {
  const cached = gateEdgeList(map);
  const boxes = Float64Array.from(map.gates.flatMap(g => { const box = gateShape(g); return [box.x, box.y, box.w, box.h]; }));
  return { ...flatLists(map.gates.map((_, i) => gateEdges(map, cached, i))), boxes, grid: flatGrid(gateIndex(map).buckets) };
}

/**
 * Visit, until `visit` returns true, what the buckets hold in every cell within SIGHT_PAD of segment `ab`.
 * A segment meets an edge at a point inside both, so the edge is listed in a visited cell; the pad covers
 * rounding at cell borders. An entry listed in several cells may be visited more than once.
 */
const SIGHT_PAD = 1;
function someAlong<T>(buckets: Map<string, T[]>, a: Vec2, b: Vec2, visit: (entry: T) => boolean): boolean {
  let found = false;
  cellsAlong(a, b, SIGHT_PAD, BUCKET, (col, row) => {
    if (found) return;
    for (const entry of buckets.get(`${col},${row}`) ?? []) if (visit(entry)) { found = true; return; }
  });
  return found;
}

function hitRay(origin: Vec2, dx: number, dy: number, edge: Edge): number {
  const sx = edge.b.x - edge.a.x, sy = edge.b.y - edge.a.y;
  const cross = dx * sy - dy * sx;
  if (Math.abs(cross) < 1e-9) return Infinity;
  const ax = edge.a.x - origin.x, ay = edge.a.y - origin.y;
  const t = (ax * sy - ay * sx) / cross, u = (ax * dy - ay * dx) / cross;
  return t >= 0 && u >= 0 && u <= 1 ? t : Infinity;
}
export function lineClear(map: CollisionMap, a: Vec2, b: Vec2, ignoreGateId: GateId | null = null): boolean {
  count('calls.lineClear');
  const length = hypot(b.x - a.x, b.y - a.y);
  if (length < 0.01) return true;
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
  let tests = 0;
  const blocks = (edge: Edge) => (tests++, Math.max(edge.a.x, edge.b.x) >= left && Math.min(edge.a.x, edge.b.x) <= right
    && Math.max(edge.a.y, edge.b.y) >= top && Math.min(edge.a.y, edge.b.y) <= bottom
    && hitRay(a, dx, dy, edge) < length - 0.1);
  // Only edges near the segment, found through the buckets: the answer is whether any edge blocks, so it
  // is the same as testing every obstacle edge and closed gate's edge, whatever order they are met in.
  const { segments, sight } = sightIndex.get(map), gates = gateIndex(map), edges = gateEdgeList(map);
  const blocked = someAlong(sight, a, b, i => blocks(segments[i])) || someAlong(gates.buckets, a, b, i => {
    const g = map.gates[i];
    if (g.open || g.id === ignoreGateId) return false;
    const box = gateShape(g);
    return box.x + box.w >= left && box.x <= right && box.y + box.h >= top && box.y <= bottom && gateEdges(map, edges, i).some(blocks);
  });
  count('work.rayEdgeTests', tests);
  return !blocked;
}
// Hands and dropped equipment cannot pass through a window or pipe even though sight and shots can.
export function reachClear(map: CollisionMap, a: Vec2, b: Vec2): boolean {
  if (!lineClear(map, a, b)) return false;
  const length = hypot(b.x - a.x, b.y - a.y);
  if (length < 0.01) return true;
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  const { windows, through } = sightIndex.get(map);
  return !someAlong(through, a, b, i => windows[i].some(edge => hitRay(a, dx, dy, edge) < length));
}
