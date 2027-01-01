import { lineClear } from './sight.ts';
import { bounds as shapeBounds, nearBounds, polygon, clipPolygonToRect } from './shape.ts';
import { contains, overlaps, prepare, type Prepared } from './shape-queries.ts';
import type { Shape } from './shape.ts';
import type { VisibilityPoint } from './sight.ts';
import { bloodLanded, bloodRemains } from './blood.ts';
import type { BloodDrop, Building, Cell, CollisionMap, Decal, GameMap, Gate, GateId, ObservedGate, PlayableArea, Player, Roof, Tick, Trap, TrapId, Vec2, ViewBounds, World } from './types.ts';
import { hypot } from './math.ts';

/** A gate as last seen, kept per client so an unobserved gate is drawn stale rather than current. */
export type RememberedGate = Gate & { lastSeenTick: Tick };
/** The map fields that say where the roofs are. */
export type RoofMap = Pick<GameMap, 'buildings'> & { roofs?: Roof[] | undefined; playableArea?: PlayableArea | undefined };
/** What the cover tables read: the roofs and buildings, and the obstacles whose trees carry crowns. */
export type CoverMap = RoofMap & { obstacles?: GameMap['obstacles'] | undefined };

// Bound camera coverage on very large displays so potential visibility stays finite.
// Physical screen pixels never grant an unbounded view of the arena.
export const MAX_VIEW_WIDTH = 2400;
export const MAX_VIEW_HEIGHT = 1600;
export const POTENTIAL_RADIUS = Math.ceil(hypot(MAX_VIEW_WIDTH, MAX_VIEW_HEIGHT) / 2) + 250;
const PLAYER_ZOOM = 1.12;
export function playerZoom(width: number, height: number): number {
  return Math.max(PLAYER_ZOOM, width / MAX_VIEW_WIDTH, height / MAX_VIEW_HEIGHT);
}

// A directed camera frames the whole arena, which is two orders of magnitude wider than a player's
// view, so an unscaled contestant covers about three pixels and the roster is impossible to read.
// Markers are enlarged by the ratio the camera is zoomed out by, which holds their apparent size
// steady instead of shrinking with the camera, and never shrinks them below life size.
export const MARKER_ZOOM = 0.8;
/** Apparent text height in screen pixels; labels are authored at LABEL_FONT_PX and scaled to it. */
export const LABEL_SCREEN_PX = 10;
export const LABEL_FONT_PX = 24;
export function markerScale(zoom: number): number {
  return Math.max(1, MARKER_ZOOM / zoom);
}
// Names stay legible at a fixed pixel height rather than riding the marker scale, which would leave
// them unreadable at whole arena zoom. Authoring above the drawn size keeps the glyphs downscaled.
export function labelScale(zoom: number, marker: number): number {
  return LABEL_SCREEN_PX / LABEL_FONT_PX / (zoom * marker);
}

// Level of detail zoom thresholds for distant / spectator views.
// Zooming out below these thresholds collapses sub-pixel geometry into fast rects and outlines.
export const LOD_LOW_ZOOM = 0.2;
export const LOD_LABEL_ZOOM = 0.35;
export const LOD_MEDIUM_ZOOM = 0.5;
export function viewBounds(eye: Vec2, width: number, height: number, zoom: number): ViewBounds {
  return { x: eye.x - width / zoom / 2, y: eye.y - height / zoom / 2, width: width / zoom, height: height / zoom };
}
function inViewport(bounds: ViewBounds, x: World, y: World, margin: World = 0): boolean {
  return x >= bounds.x - margin && x <= bounds.x + bounds.width + margin
    && y >= bounds.y - margin && y <= bounds.y + bounds.height + margin;
}
export function viewRadius(bounds: ViewBounds, eye: Vec2): World {
  return Math.max(...[bounds.x, bounds.x + bounds.width].flatMap(x =>
    [bounds.y, bounds.y + bounds.height].map(y => hypot(x - eye.x, y - eye.y)))) + 100;
}

/**
 * What a view shows of a static element whose state changes in a match (15: a door's state, whether an exit is spent):
 * the state seen now, else the state last seen (`stale`), else `unknown` (`known` false). Every such element is shown
 * through this and kept with {@link remember}; the core's bots learn them the same way (`Element`, 22.6.2).
 */
export interface Observed<S> { state: S; known: boolean; stale: boolean }
export function observed<K, S>(memory: ReadonlyMap<K, S>, key: K, seen: S | undefined, unknown: S): Observed<S> {
  if (seen !== undefined) return { state: seen, known: true, stale: false };
  const remembered = memory.get(key);
  return { state: remembered ?? unknown, known: remembered !== undefined, stale: true };
}
/** Keep what a view saw now; a stale observation leaves the memory as it was. */
export function remember<K, S>(memory: Map<K, S>, key: K, seen: Observed<S>): void {
  if (!seen.stale) memory.set(key, seen.state);
}

// Memory is presentation-only. Collision and server outcomes use the actual gates.
// Unknown gates are drawn as closed, muted and marked '?', never as secretly current.
export function previewGateViews(map: CollisionMap, eye: Vec2, outdoor: ViewBounds, indoor: ViewBounds,
  memory: ReadonlyMap<GateId, RememberedGate>, tick: Tick): [ObservedGate[], ObservedGate[]] {
  const out: ObservedGate[] = [], inside: ObservedGate[] = outdoor === indoor ? out : [];
  for (const gate of map.gates) {
    const inOutdoor = inViewport(outdoor, gate.x, gate.y);
    const inIndoor = outdoor === indoor ? inOutdoor : inViewport(indoor, gate.x, gate.y);
    const clear = (inOutdoor || inIndoor) && lineClear(map, eye, gate, gate.id);
    // An unknown door is drawn closed and carries no sighting.
    const unknown = { ...gate, open: false } as RememberedGate;
    const shown = ({ state, known, stale }: Observed<RememberedGate>): ObservedGate => ({ ...state, known, stale });
    const stale = shown(observed(memory, gate.id, undefined, unknown));
    const seen = clear ? shown(observed(memory, gate.id, { ...gate, lastSeenTick: tick }, unknown)) : stale;
    out.push(inOutdoor ? seen : stale);
    if (inside !== out) inside.push(inIndoor ? seen : stale);
  }
  return [out, inside];
}

export function rememberGates(gates: readonly ObservedGate[], memory: Map<GateId, RememberedGate>): void {
  for (const gate of gates) {
    const { known, stale, ...state } = gate;
    remember(memory, gate.id, { state: state as RememberedGate, known, stale });
  }
}

export function observeGates(map: CollisionMap, eye: Vec2, bounds: ViewBounds, memory: Map<GateId, RememberedGate>, tick: Tick): ObservedGate[] {
  const [gates] = previewGateViews(map, eye, bounds, bounds, memory, tick);
  rememberGates(gates, memory);
  return gates;
}
/**
 * Whether a fogged view shows each exit spent: what it sees while the pad is lit, else what it last saw, else open
 * (15). `memory` maps an exit's index to what was seen there and is updated in place; the lit predicate is the caller's.
 */
export function observeExits(exits: readonly Vec2[], exitSlots: readonly number[] | undefined, lit: (x: World, y: World) => boolean, memory: Map<number, boolean>): boolean[] {
  return exits.map((exit, i) => {
    const seen = observed(memory, i, lit(exit.x, exit.y) ? exitSlots?.[i] === 0 : undefined, false);
    remember(memory, i, seen);
    return seen.state;
  });
}

/** Static trunks retain the opened state seen at their rear, including outside transport reach. */
export function observeTrunks(points: readonly (Vec2 & { index: number })[], opened: readonly number[] | undefined,
  lit: (x: World, y: World) => boolean, memory: Map<number, boolean>): number[] {
  const current = new Set(opened);
  return points.filter(point => {
    const seen = observed(memory, point.index, lit(point.x, point.y) ? current.has(point.index) : undefined, false);
    remember(memory, point.index, seen);
    return seen.state;
  }).map(point => point.index);
}

/** A frozen hardware observation. Its clock and pose cannot advance from hidden live state. */
export type RememberedTrap = Trap & { remembered: true; lastSeenTick: Tick };

/** Learn only visible traps, retaining their last pose until that spot is seen empty or updated. */
export function observeTraps(traps: readonly Trap[], tick: Tick, lit: (x: World, y: World) => boolean,
  memory: Map<TrapId, RememberedTrap>, pose: (trap: Trap, tick: Tick) => Vec2 = trap => trap): (Trap | RememberedTrap)[] {
  const visible = new Set<TrapId>();
  const shown: (Trap | RememberedTrap)[] = [];
  for (const trap of traps) {
    const at = pose(trap, tick);
    const bodyExposed = !trap.web || trap.awake || hypot(trap.x - trap.homeX, trap.y - trap.homeY) > 20;
    if (!bodyExposed || !lit(at.x, at.y)) {
      // Exposed silk is independent of the mobile body and never learns that body's pose.
      const web = trap.web;
      if (web && [{ x: trap.homeX, y: trap.homeY }, web.seamA, web.seamB, web.footA, web.footB, web.trip]
        .some(point => lit(point.x, point.y))) shown.push(trap);
      continue;
    }
    visible.add(trap.id);
    const snapshot: RememberedTrap = { ...trap, remembered: true, lastSeenTick: tick };
    if (trap.web) snapshot.web = structuredClone(trap.web);
    memory.set(trap.id, snapshot);
    shown.push(trap);
  }
  for (const [id, trap] of memory) {
    if (visible.has(id)) continue;
    const at = pose(trap, trap.lastSeenTick);
    if (lit(at.x, at.y)) memory.delete(id);
    else shown.push(trap);
  }
  return shown;
}

/**
 * The blood decals a fogged view knows of at `tick` (13 F-23, 15, 17.8 LR9): each landed decal it sees lit now is
 * learned, and a learned one stays known out of sight and out of reach until it leaves at its `until` tick. Only where a
 * decal lies and its ticks are kept: its age, and so its colour, is the current tick's (17.8 "Blood colour and age").
 * `memory` maps a decal's ID to it and is updated in place; the lit predicate is the caller's. In ID order.
 */
export function observeBlood(blood: readonly BloodDrop[] | undefined, tick: Tick, lit: (x: World, y: World) => boolean,
  memory: Map<number, BloodDrop>): BloodDrop[] {
  for (const [id, drop] of memory) if (!bloodRemains(drop.until, tick) || !bloodLanded(drop, tick)) memory.delete(id);
  for (const drop of blood ?? []) if (bloodLanded(drop, tick) && !memory.has(drop.id) && lit(drop.x, drop.y)) memory.set(drop.id, drop);
  return [...memory.values()].sort((a, b) => a.id - b.id);
}
/** One viewer's computed sight: where they look from, what the camera covers, and the lit polygon. */
export interface Sight {
  eye: Vec2;
  bounds: ViewBounds;
  points: VisibilityPoint[];
}
// Entities are shown slightly beyond the camera edge so one does not pop as it enters frame.
const ENTITY_MARGIN: World = 30;

// Fog flags returned by the core for each sampled point.
export const FOG_CONCEALED = 1;
export const FOG_LIT = 2;
export type PointLit = (x: World, y: World) => boolean;

/** The world view and minimap share this viewport and fog policy (15). */
export function pointIsLit(sight: Sight | null | undefined,
  flagAt: (x: World, y: World) => number | undefined, x: World, y: World): boolean {
  return !!sight && inViewport(sight.bounds, x, y, ENTITY_MARGIN) && flagAt(x, y) === FOG_LIT;
}
/** Gladiator sensor and scan reveals are the documented exception to concealment and to cloak. */
export function revealsActor(viewer: Player | null | undefined, actor: Player): boolean {
  return viewer?.role === 'gladiator' && actor.revealed > 0;
}
export function seesActor(lit: PointLit, viewer: Player | null | undefined, actor: Player): boolean {
  if (revealsActor(viewer, actor)) return true;
  if (actor.cloak) return false;
  return lit(actor.x, actor.y);
}

interface SightRegion {
  shape: Shape;
  box: ReturnType<typeof shapeBounds>;
  target?: Prepared;
}

function clipSightRegion(sight: Sight, a: Vec2, b: Vec2): SightRegion | null {
  const { eye, bounds } = sight;
  const clipped = clipPolygonToRect([eye, a, b], {
    x: bounds.x - ENTITY_MARGIN, y: bounds.y - ENTITY_MARGIN,
    w: bounds.width + 2 * ENTITY_MARGIN, h: bounds.height + 2 * ENTITY_MARGIN,
  });
  if (clipped.length < 3) return null;
  const shape = polygon(eye.x, eye.y, clipped.map(p => ({ x: p.x - eye.x, y: p.y - eye.y })));
  return { shape, box: shapeBounds(shape) };
}

/** One frame's coverage. As for points, the anchor must be unconcealed, but a visible edge suffices. */
export function createShapeVisibility(sight: Sight | null | undefined,
  concealed: PointLit, lit: PointLit): (shape: Shape) => boolean {
  // An absent entry is untested. Null means the camera clipped away the whole triangle.
  let regions: (SightRegion | null)[] | undefined;
  return shape => {
    if (!sight || sight.points.length < 3) return false;
    const box = shapeBounds(shape), x = box.x + box.w / 2, y = box.y + box.h / 2;
    // Reject off-camera props before preparing them or touching the sight boundary.
    if (!inViewport(sight.bounds, x, y, ENTITY_MARGIN + hypot(box.w, box.h) / 2)
      || concealed(shape.x, shape.y)) return false;
    const target = prepare(shape);
    if (contains(shape, shape.x, shape.y, target) && lit(shape.x, shape.y)) return true;
    // A frame can have thousands of rays but only a few bodies with unlit centres.
    // Clipping only shrinks a fan triangle, so reject distant ones before allocating polygons.
    const { eye, points } = sight;
    regions ??= new Array(points.length);
    const extent = Math.max(box.w, box.h) / 2;
    for (let i = 0; i < points.length; i++) {
      let region = regions[i];
      if (region === undefined) {
        const a = points[i]!, b = points[(i + 1) % points.length]!;
        if (x + extent < Math.min(eye.x, a.x, b.x) || x - extent > Math.max(eye.x, a.x, b.x)
          || y + extent < Math.min(eye.y, a.y, b.y) || y - extent > Math.max(eye.y, a.y, b.y)) continue;
        region = clipSightRegion(sight, a, b);
        regions[i] = region;
      }
      if (!region || !nearBounds(region.box, x, y, extent)) continue;
      region.target ??= prepare(region.shape);
      if (overlaps(shape, region.shape, target, region.target)) return true;
    }
    return false;
  };
}
export function buildingAt(map: RoofMap, point: Vec2): Building | null {
  return map.buildings?.find(b => point.x > b.x && point.x < b.x + b.w && point.y > b.y && point.y < b.y + b.h) || null;
}

interface PhysicalBox {
  owner: Roof | Building;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface RoofIndex {
  coveredBuildingIds: Set<string>;
  bucketSize: number;
  roofCellSets: WeakMap<Roof, Set<string>>;
  obstacleBuckets: Map<string, PhysicalBox[]>;
}

// Cached per map object and never invalidated: a map is immutable after generation, and the client
// replaces the object on every change. Editing `buildings` or `roofs` in place reads a stale index.
const roofIndexCache = new WeakMap<object, RoofIndex>();
const ROOF_BUCKET = 160;

/** Add `item` to every `ROOF_BUCKET` cell the closed box from `x0`,`y0` to `x1`,`y1` touches. */
function bucketOver<T>(buckets: Map<string, T[]>, x0: number, y0: number, x1: number, y1: number, item: T): void {
  for (let bx = Math.floor(x0 / ROOF_BUCKET); bx <= Math.floor(x1 / ROOF_BUCKET); bx++) {
    for (let by = Math.floor(y0 / ROOF_BUCKET); by <= Math.floor(y1 / ROOF_BUCKET); by++) {
      const key = `${bx},${by}`;
      let list = buckets.get(key);
      if (!list) { list = []; buckets.set(key, list); }
      list.push(item);
    }
  }
}

function getRoofIndex(map: RoofMap): RoofIndex {
  let index = roofIndexCache.get(map);
  if (!index) {
    const roofs = map.roofs || [];
    const coveredBuildingIds = new Set<string>();
    for (const r of roofs) {
      if (r.buildingId) coveredBuildingIds.add(r.buildingId);
    }
    const roofCellSets = new WeakMap<Roof, Set<string>>();
    const obstacleBuckets = new Map<string, PhysicalBox[]>();

    for (const roof of roofs) {
      const set = new Set<string>();
      for (const c of roof.cells) {
        set.add(`${c.x},${c.y}`);
        const x0 = roof.origin.x + c.x * roof.cellSize;
        const y0 = roof.origin.y + c.y * roof.cellSize;
        const box: PhysicalBox = { owner: roof, x0, y0, x1: x0 + roof.cellSize, y1: y0 + roof.cellSize };
        bucketOver(obstacleBuckets, box.x0, box.y0, box.x1, box.y1, box);
      }
      roofCellSets.set(roof, set);
    }

    // A building no roof declares is its own roof.
    for (const b of map.buildings || []) {
      if (coveredBuildingIds.has(b.id)) continue;
      const box: PhysicalBox = { owner: b, x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
      bucketOver(obstacleBuckets, box.x0, box.y0, box.x1, box.y1, box);
    }

    index = { coveredBuildingIds, bucketSize: ROOF_BUCKET, roofCellSets, obstacleBuckets };
    roofIndexCache.set(map, index);
  }
  return index;
}

/** A reflection needs one continuous exterior edge. A partial or shared edge keeps
 * only the wall glass. A decal away from roofs retains its ground-plane artwork. */
export function windowSurface(map: RoofMap, d: Decal): Roof | Building | 'ground' | 'shared' {
  const horizontal = d.side === 'N' || d.side === 'S';
  const positive = d.side === 'E' || d.side === 'S';
  const edge = horizontal ? (positive ? d.y : d.y + d.h) : (positive ? d.x : d.x + d.w);
  const start = horizontal ? d.x : d.y;
  const end = start + (horizontal ? d.w : d.h);
  const { obstacleBuckets, bucketSize } = getRoofIndex(map);
  const spans: BoundaryInterval[] = [];
  let host: Roof | Building | undefined;
  for (let i = Math.floor(start / bucketSize); i <= Math.floor(end / bucketSize); i++) {
    for (let j = Math.floor((edge - ROOF_EDGE) / bucketSize); j <= Math.floor((edge + ROOF_EDGE) / bucketSize); j++) {
      const key = horizontal ? `${i},${j}` : `${j},${i}`;
      for (const box of obstacleBuckets.get(key) ?? []) {
        const lo = horizontal ? box.x0 : box.y0, hi = horizontal ? box.x1 : box.y1;
        if (hi <= start || lo >= end) continue;
        const near = horizontal ? box.y0 : box.x0, far = horizontal ? box.y1 : box.x1;
        if (Math.abs(edge - (positive ? near : far)) <= ROOF_EDGE || (near < edge - ROOF_EDGE && far > edge + ROOF_EDGE)) return 'shared';
        if (Math.abs(edge - (positive ? far : near)) >= 1) continue;
        if (host && host !== box.owner) return 'shared';
        host = box.owner;
        spans.push({ start: lo, end: hi });
      }
    }
  }
  if (!host) return 'ground';
  return computeEdge(start, end, false, spans).exposed.length ? 'shared' : host;
}

export interface BoundaryInterval {
  start: number;
  end: number;
}

export interface EdgeBorders {
  hasNeighbor: boolean;
  covered: BoundaryInterval[];
  exposed: BoundaryInterval[];
}

export interface CellBorders {
  hasW: boolean;
  hasE: boolean;
  hasN: boolean;
  hasS: boolean;
  abutsW: boolean;
  abutsE: boolean;
  abutsN: boolean;
  abutsS: boolean;
  w: EdgeBorders;
  e: EdgeBorders;
  n: EdgeBorders;
  s: EdgeBorders;
}

function computeEdge(
  start: number,
  end: number,
  hasNeighbor: boolean,
  rawCovered: BoundaryInterval[],
): EdgeBorders {
  if (hasNeighbor) {
    return {
      hasNeighbor: true,
      covered: [],
      exposed: [],
    };
  }

  const clamped: BoundaryInterval[] = [];
  for (const interval of rawCovered) {
    const s = Math.max(start, interval.start);
    const e = Math.min(end, interval.end);
    if (e > s) clamped.push({ start: s, end: e });
  }

  clamped.sort((a, b) => a.start - b.start || a.end - b.end);

  const covered: BoundaryInterval[] = [];
  for (const interval of clamped) {
    if (!covered.length) {
      covered.push({ start: interval.start, end: interval.end });
    } else {
      const prev = covered[covered.length - 1];
      if (interval.start <= prev.end) {
        prev.end = Math.max(prev.end, interval.end);
      } else {
        covered.push({ start: interval.start, end: interval.end });
      }
    }
  }

  const exposed: BoundaryInterval[] = [];
  let cursor = start;
  for (const interval of covered) {
    if (interval.start > cursor) {
      exposed.push({ start: cursor, end: interval.start });
    }
    cursor = Math.max(cursor, interval.end);
  }
  if (cursor < end) {
    exposed.push({ start: cursor, end });
  }

  return {
    hasNeighbor: false,
    covered,
    exposed,
  };
}

/**
 * Spatial borders of a declared roof's cell: whether each side touches another cell of the same roof
 * (`has*`), or physically abuts any other roof/building on the map (`abuts*`).
 * Decided solely by physical geometry, completely independent of presentation fade groups.
 * Resolves adjacency by comparing boundary intervals, partitioning each side into covered (shared)
 * and exposed intervals (`w`, `e`, `n`, `s`).
 */
export function roofCellBorders(roof: Roof, cell: Cell, map: RoofMap): CellBorders {
  const index = getRoofIndex(map);
  const cellSet = index.roofCellSets.get(roof);
  const hasW = !!cellSet?.has(`${cell.x - 1},${cell.y}`);
  const hasE = !!cellSet?.has(`${cell.x + 1},${cell.y}`);
  const hasN = !!cellSet?.has(`${cell.x},${cell.y - 1}`);
  const hasS = !!cellSet?.has(`${cell.x},${cell.y + 1}`);

  const x = roof.origin.x + cell.x * roof.cellSize;
  const y = roof.origin.y + cell.y * roof.cellSize;
  return physicalBorders(index, roof, x, y, x + roof.cellSize, y + roof.cellSize, hasW, hasE, hasN, hasS);
}

/** A plain building has one rectangular roof. Its neighbours may have any cell size or fade group. */
export function buildingRoofBorders(building: Building, map: RoofMap): CellBorders {
  return physicalBorders(getRoofIndex(map), building, building.x, building.y, building.x + building.w, building.y + building.h);
}

function physicalBorders(index: RoofIndex, roof: Roof | Building, cx0: number, cy0: number, cx1: number, cy1: number,
  hasW = false, hasE = false, hasN = false, hasS = false): CellBorders {
  const rawW: BoundaryInterval[] = [];
  const rawE: BoundaryInterval[] = [];
  const rawN: BoundaryInterval[] = [];
  const rawS: BoundaryInterval[] = [];

  if (!hasW || !hasE || !hasN || !hasS) {
    const minBx = Math.floor((cx0 - ROOF_EDGE) / index.bucketSize);
    const maxBx = Math.floor((cx1 + ROOF_EDGE) / index.bucketSize);
    const minBy = Math.floor((cy0 - ROOF_EDGE) / index.bucketSize);
    const maxBy = Math.floor((cy1 + ROOF_EDGE) / index.bucketSize);

    const visited = new Set<PhysicalBox>();
    for (let bx = minBx; bx <= maxBx; bx++) {
      for (let by = minBy; by <= maxBy; by++) {
        const list = index.obstacleBuckets.get(`${bx},${by}`);
        if (!list) continue;
        for (const b of list) {
          if (b.owner === roof || visited.has(b)) continue;
          visited.add(b);

          if (!hasW && Math.abs(b.x1 - cx0) <= ROOF_EDGE) {
            rawW.push({ start: b.y0, end: b.y1 });
          }
          if (!hasE && Math.abs(b.x0 - cx1) <= ROOF_EDGE) {
            rawE.push({ start: b.y0, end: b.y1 });
          }
          if (!hasN && Math.abs(b.y1 - cy0) <= ROOF_EDGE) {
            rawN.push({ start: b.x0, end: b.x1 });
          }
          if (!hasS && Math.abs(b.y0 - cy1) <= ROOF_EDGE) {
            rawS.push({ start: b.x0, end: b.x1 });
          }
        }
      }
    }
  }

  const w = computeEdge(cy0, cy1, hasW, rawW);
  const e = computeEdge(cy0, cy1, hasE, rawE);
  const n = computeEdge(cx0, cx1, hasN, rawN);
  const s = computeEdge(cx0, cx1, hasS, rawS);

  const abutsW = !hasW && w.covered.length > 0;
  const abutsE = !hasE && e.covered.length > 0;
  const abutsN = !hasN && n.covered.length > 0;
  const abutsS = !hasS && s.covered.length > 0;

  return {
    hasW, hasE, hasN, hasS,
    abutsW, abutsE, abutsN, abutsS,
    w, e, n, s,
  };
}

/**
 * The core's cover tables (15 "Covers", `Covers` in the core): a tree crown hides what is beneath it from
 * every reader, and a roof only from a client's view, while that client draws it closed. Roof
 * rows carry id, bounds, grid origin, cell size and the cell coordinates; buildings with no authored
 * roof carry id and bounds. Equal IDs share a row key. Only a roof also selects the indoor camera.
 * Crown rows carry a tree's centre, its crown radius and its reveal reach, as `canopyRevealed` draws it.
 */
export function coverTables(map: CoverMap): { roofs: Float64Array; buildings: Float64Array; crowns: Float64Array; members: (Roof | Building)[] } {
  const ids = new Map<string, number>(), members: (Roof | Building)[] = [];
  const key = (member: Roof | Building) => {
    const existing = ids.get(member.id);
    if (existing !== undefined) return existing;
    ids.set(member.id, members.length);
    return members.push(member) - 1;
  };
  const roofs: number[] = [], buildings: number[] = [];
  const covered = new Set<string>();
  for (const r of map.roofs || []) {
    if (r.buildingId) covered.add(r.buildingId);
    roofs.push(key(r), r.bounds.x, r.bounds.y, r.bounds.w, r.bounds.h, r.origin.x, r.origin.y, r.cellSize, r.cells.length);
    for (const c of r.cells) roofs.push(c.x, c.y);
  }
  for (const b of map.buildings || []) if (!covered.has(b.id)) buildings.push(key(b), b.x, b.y, b.w, b.h);
  const crowns: number[] = [];
  for (const o of map.obstacles || []) if (o.kind === 'tree' && o.r) {
    const { radius, reveal } = crownReach(o.r);
    crowns.push(o.x, o.y, radius, reveal);
  }
  return { roofs: Float64Array.from(roofs), buildings: Float64Array.from(buildings), crowns: Float64Array.from(crowns), members };
}

// ---------------------------------------------------------------------------
// Roof presentation. A client also hides what is under a roof it draws closed (15 "Covers"); the match does not.
// ---------------------------------------------------------------------------

/** How far apart two walls may sit and still count as one shared edge (wall thickness is thinner). */
const ROOF_EDGE = 2;
/**
 * How near a door, window or threshold cell of its group the viewer must be for a roof to reveal: a
 * body pressed to a window from outside, or standing in a doorway's threshold cell (distance 0).
 */
export const ROOF_REVEAL_RANGE = 32;
/** How long a complete fade between covered and revealed takes; a partial fade takes its share. */
export const ROOF_FADE_MS = 300;
/** Roofs extend this far past the walls they cover, except where another room of the group abuts. */
export const ROOF_OVERHANG = 6;
/** Extra camera zoom while the viewer stands inside a building. */
export const INSIDE_ZOOM = 1.15;
/** A tree canopy's visual radius as a multiple of its trunk obstacle radius. */
export const CANOPY_RADIUS_SCALE = 1.9;
/** How near a tree canopy's edge the viewer must be for the canopy to reveal. */
export const CANOPY_REVEAL_RANGE = 16;
/** A revealed crown's opacity: it thins so the viewer can see beneath it, but never disappears. */
export const CANOPY_REVEALED_ALPHA = 0.38;

type Side = 'n' | 'e' | 's' | 'w';
type RoofBox = Pick<Building, 'id' | 'x' | 'y' | 'w' | 'h'>;

/** The side of `a` that `b` abuts, if their boxes share an edge of positive length. */
function abutting(a: RoofBox, b: RoofBox): Side | null {
  const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (xOverlap > 0 && Math.abs(a.y + a.h - b.y) <= ROOF_EDGE) return 's';
  if (xOverlap > 0 && Math.abs(b.y + b.h - a.y) <= ROOF_EDGE) return 'n';
  if (yOverlap > 0 && Math.abs(a.x + a.w - b.x) <= ROOF_EDGE) return 'e';
  if (yOverlap > 0 && Math.abs(b.x + b.w - a.x) <= ROOF_EDGE) return 'w';
  return null;
}

/**
 * Buildings or roofs that read as one roof: declared roof groups when present on the map,
 * or derived from abutting boxes sharing a door as a fallback for legacy maps.
 */
export function roofGroups(map: Pick<GameMap, 'buildings' | 'gates'> & { roofs?: Roof[] }): Map<string, Array<Building | Roof>> {
  const groups = new Map<string, Array<Building | Roof>>();
  const coveredBuildingIds = map.roofs?.length ? getRoofIndex(map).coveredBuildingIds : new Set<string>();

  if (map.roofs?.length) {
    const byGroup = new Map<string, Roof[]>();
    for (const r of map.roofs) {
      const list = byGroup.get(r.groupId) ?? [];
      list.push(r);
      byGroup.set(r.groupId, list);
    }
    for (const list of byGroup.values()) {
      for (const r of list) groups.set(r.id, list);
    }
  }

  const buildings = (map.buildings || []).filter(b => !coveredBuildingIds.has(b.id));
  if (buildings.length) {
    const parent = new Map<string, string>();
    const find = (id: string): string => { const p = parent.get(id) ?? id; return p === id ? id : (parent.set(id, find(p)), parent.get(id)!); };
    for (const gate of map.gates) {
      const near = buildings.filter(b => gate.x < b.x + b.w + ROOF_EDGE && gate.x + gate.w > b.x - ROOF_EDGE
        && gate.y < b.y + b.h + ROOF_EDGE && gate.y + gate.h > b.y - ROOF_EDGE);
      for (const a of near) for (const b of near) if (a.id < b.id && abutting(a, b)) parent.set(find(b.id), find(a.id));
    }
    const members = new Map<string, Building[]>();
    for (const b of buildings) { const root = find(b.id); (members.get(root) ?? members.set(root, []).get(root)!).push(b); }
    for (const list of members.values()) {
      for (const b of list) groups.set(b.id, list);
    }
  }
  return groups;
}

/** How far each side of a building's roof overhangs: none where a room of the same group abuts it. */
export function roofOverhang(building: RoofBox, group: readonly RoofBox[]): Record<Side, number> {
  const out: Record<Side, number> = { n: ROOF_OVERHANG, e: ROOF_OVERHANG, s: ROOF_OVERHANG, w: ROOF_OVERHANG };
  for (const other of group) if (other.id !== building.id) { const side = abutting(building, other); if (side) out[side] = 0; }
  return out;
}

/** A roof is revealed for a viewer inside its group or within reach of one of its openings, else covered. */
export function roofRevealed(inside: boolean, openingDistance: number): boolean {
  return inside || openingDistance <= ROOF_REVEAL_RANGE;
}

/** A tree canopy is revealed when the viewer is under or near its crown, else covered. */
export function canopyRevealed(tree: { x: number; y: number; r?: number | undefined }, eye: Vec2): boolean {
  if (!tree.r) return false;
  return hypot(eye.x - tree.x, eye.y - tree.y) <= crownReach(tree.r).reveal;
}

/**
 * A tree's crown as every cover reader uses it: its `radius` (drawn, and concealing what lies within)
 * and its `reveal` reach from the centre, within which an eye thins the crown and sees beneath it.
 */
export function crownReach(trunkRadius: number): { radius: number; reveal: number } {
  const radius = trunkRadius * CANOPY_RADIUS_SCALE;
  return { radius, reveal: radius + CANOPY_REVEAL_RANGE };
}

/**
 * Moves roof opacity toward 0 (revealed) or 1 (covered) at a constant rate, so a full fade takes
 * `ROOF_FADE_MS` and a target flip mid-fade reverses from the current alpha for the remaining share.
 */
export function stepRoofAlpha(alpha: number, revealed: boolean, dtMs: number): number {
  const step = Math.max(0, dtMs) / ROOF_FADE_MS;
  return revealed ? Math.max(0, alpha - step) : Math.min(1, alpha + step);
}

/**
 * Moves a cover's opacity toward `revealedAlpha` (revealed) or `coveredAlpha` (covered): the roof fade over the span
 * between them, so a full fade takes `ROOF_FADE_MS` whatever the span and reverses the same way
 * mid-fade. A roof reveals to 0 (exactly `stepRoofAlpha`), a crown to `CANOPY_REVEALED_ALPHA`.
 */
export function stepCoverAlpha(alpha: number, revealed: boolean, dtMs: number, revealedAlpha = 0, coveredAlpha = 1): number {
  const span = coveredAlpha - revealedAlpha;
  if (!(span > 0)) return coveredAlpha;
  const share = Math.min(1, Math.max(0, (alpha - revealedAlpha) / span));
  return revealedAlpha + span * stepRoofAlpha(share, revealed, dtMs);
}

type OpeningBox = { x: number; y: number; w: number; h: number };
/**
 * Each building's doors and windows, so a frame can ask about every roof after one pass over the map.
 * Scanning every gate and obstacle for each roof grew with roofs times obstacles: about 14 ms a frame
 * at 36 x 18 (#549, 42.2). Nothing is kept between calls, because gates change with every state.
 */
export function buildingOpenings(map: Pick<GameMap, 'gates' | 'obstacles'>): Map<string, OpeningBox[]> {
  const openings = new Map<string, OpeningBox[]>();
  const add = (box: OpeningBox & { buildingId?: string | undefined }) => {
    if (box.buildingId) (openings.get(box.buildingId) ?? openings.set(box.buildingId, []).get(box.buildingId)!).push(box);
  };
  for (const g of map.gates) add(g);
  for (const o of map.obstacles) if (o.kind === 'window') add(o);
  return openings;
}

/** Nearest door, window or threshold cell of the group to a point, for the reveal; Infinity when it has none. */
export function openingDistance(map: Pick<GameMap, 'gates' | 'obstacles'> & { playableArea?: PlayableArea }, group: readonly (RoofBox | Roof)[], point: Vec2,
  openings: ReadonlyMap<string, readonly OpeningBox[]> = buildingOpenings(map)): number {
  const ids = new Set<string>();
  for (const item of group) {
    ids.add(item.id);
    if ('buildingId' in item && item.buildingId) ids.add(item.buildingId);
  }
  let best = Infinity;
  const consider = (box: { x: number; y: number; w: number; h: number }) => {
    const dx = Math.max(box.x - point.x, 0, point.x - box.x - box.w), dy = Math.max(box.y - point.y, 0, point.y - box.y - box.h);
    best = Math.min(best, hypot(dx, dy));
  };
  for (const item of group) {
    if ('thresholds' in item && item.thresholds?.length) {
      for (const t of item.thresholds) {
        consider({
          x: item.origin.x + t.x * item.cellSize,
          y: item.origin.y + t.y * item.cellSize,
          w: item.cellSize,
          h: item.cellSize,
        });
      }
    }
  }
  for (const id of ids) for (const box of openings.get(id) ?? []) consider(box);
  return best;
}
