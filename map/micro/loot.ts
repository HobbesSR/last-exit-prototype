import { hypot } from '../../shared/math.ts';
import { containerFootprint, type CoreElementSite, type LootContainerKind, type LootSite } from '../kernel/contract.ts';
import { bounds, circle, rect, transform } from '../../shared/shape.ts';
import type { Shape } from '../../shared/shape.ts';
import type { LootTableName } from '../../shared/simulation/loot-tables.ts';
import type { Vec2 } from '../../shared/types.ts';
import { createRegionMask, shapesOverlap } from './geometry.ts';
import { microMetrics } from './metrics.ts';
import { portalApproaches, portalStands } from './portals.ts';
import { draw } from './random.ts';
import type { RegionBrief, RegionElement, RegionMask } from './types.ts';

export type LootSpotKind = 'structure-centre' | 'alcove' | 'hallway-end' | 'cover';

export interface LootCandidate extends Vec2 {
  kind: LootSpotKind;
  portalDistance: number;
  enclosure: number;
  underRoof: boolean;
  /** World-space clearance score (higher means farther from walls/gates). */
  clearance: number;
  tie: number;
}

export interface LootPlacementRequest {
  /** Local tag within the region; combined with `brief.id` to form a globally unique ASCII site ID. */
  id: string;
  table: LootTableName;
  labels: readonly string[];
  container?: LootContainerKind;
  /** Spot preference order. Defaults to `['structure-centre', 'alcove', 'hallway-end', 'cover']`. */
  spots?: readonly LootSpotKind[];
  minPortalDistance?: number;
  minEnclosure?: number;
  /** Restrict admissible sites to the builder's intended part of the region. */
  accepts?: (candidate: LootCandidate) => boolean;
  /** Maximum sites to place for this request (default 1). */
  count?: number;
  /** Minimum world-unit spacing from already-placed loot sites in this field. */
  minSeparation?: number;
}

export interface LootFieldOptions {
  /** Use the live contestant for walkability in tight interiors. Site footprints stay conservative. */
  liveAccess?: boolean;
  coreElements?: readonly CoreElementSite[];
  avoid?: readonly Shape[];
  minSeparation?: number;
}

export interface LootField {
  readonly brief: RegionBrief;
  readonly candidates: readonly LootCandidate[];
  /** Admissible candidates of `kind` for `container` (or a naked item when omitted), in priority order. */
  spots(kind: LootSpotKind, container?: LootContainerKind): LootCandidate[];
  /** Place up to `request.count` (default 1) sites without violating spacing against earlier placements. */
  place(request: LootPlacementRequest): LootSite[];
  /** Place a sequence of requests in order, sharing separation state. */
  places(requests: readonly LootPlacementRequest[]): LootSite[];
  /** Currently committed sites in this field. */
  readonly placed: readonly LootSite[];
}

const LOOT_CHANNEL = 901;
const DIRS = [
  { dx: 0, dy: -1, bit: 1 },
  { dx: 1, dy: 0, bit: 2 },
  { dx: 0, dy: 1, bit: 4 },
  { dx: -1, dy: 0, bit: 8 },
] as const;

/**
 * How many times denser loot is than the area quotas builders state (#1468 slice 3, 17.8): Corey chose 4×
 * over slice 2's density, then about half of that after the 2026-12-03 playtest (#1531). A stand-in until a
 * region's accepted area sets its loot target (#1483).
 */
export const LOOT_DENSITY = 2;

/**
 * Temporary area-scaled quota helper (#1468): maps a region's cell area to a bounded site count
 * between `min` and `max` until per-region authorship defines dedicated densities. The quota a builder
 * states (one site per `cellsPerSite` cells, clamped to `min`–`max`) is scaled by {@link LOOT_DENSITY}.
 */
export function areaLootCount(cells: number, cellsPerSite: number, min = 0, max = Infinity): number {
  min *= LOOT_DENSITY; max *= LOOT_DENSITY; cellsPerSite /= LOOT_DENSITY;
  if (cellsPerSite <= 0 || cells <= 0) return Math.min(max, min);
  return Math.min(max, Math.max(min, Math.floor(cells / cellsPerSite)));
}

function safeSiteId(raw: string): string {
  return raw.replace(/[^\x20\x21\x23-\x5b\x5d-\x7e]/g, '_');
}

function indexShapes(shapes: readonly Shape[], size: number): Map<string, Shape[]> {
  const index = new Map<string, Shape[]>();
  for (const shape of shapes) {
    const b = bounds(shape);
    const x0 = Math.floor(b.x / size), y0 = Math.floor(b.y / size);
    const x1 = Math.floor((b.x + b.w) / size), y1 = Math.floor((b.y + b.h) / size);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const key = `${x},${y}`;
        const list = index.get(key);
        if (list) list.push(shape);
        else index.set(key, [shape]);
      }
    }
  }
  return index;
}

function overlapsIndexed(index: ReadonlyMap<string, Shape[]>, shape: Shape, size: number, pad = 0): boolean {
  const b = bounds(shape);
  const x0 = Math.floor((b.x - pad) / size), y0 = Math.floor((b.y - pad) / size);
  const x1 = Math.floor((b.x + b.w + pad) / size), y1 = Math.floor((b.y + b.h + pad) / size);
  const tested = new Set<Shape>();
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const list = index.get(`${x},${y}`);
      if (!list) continue;
      for (const candidate of list) {
        if (tested.has(candidate)) continue;
        tested.add(candidate);
        if (shapesOverlap(shape, candidate)) return true;
      }
    }
  }
  return false;
}

function padRect(shape: Shape, pad: number): Shape {
  const b = bounds(shape);
  return rect(b.x - pad, b.y - pad, b.w + 2 * pad, b.h + 2 * pad);
}

function roofCellSet(elements: readonly RegionElement[], size: number): Set<string> {
  const roofed = new Set<string>();
  for (const element of elements) {
    const roofs = element.template.roofs;
    if (roofs?.length) {
      for (const roof of roofs) {
        const cs = roof.cellSize ?? size;
        const ox = element.x + (roof.origin?.x ?? 0);
        const oy = element.y + (roof.origin?.y ?? 0);
        for (const c of roof.cells) {
          const wx = Math.floor((ox + (c.x + 0.5) * cs) / size);
          const wy = Math.floor((oy + (c.y + 0.5) * cs) / size);
          roofed.add(`${wx},${wy}`);
        }
      }
    } else if (element.template.encloses) {
      const x0 = Math.floor((element.x + 1e-4) / size);
      const y0 = Math.floor((element.y + 1e-4) / size);
      const x1 = Math.floor((element.x + element.template.w - 1e-4) / size);
      const y1 = Math.floor((element.y + element.template.h - 1e-4) / size);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) roofed.add(`${x},${y}`);
      }
    }
  }
  return roofed;
}

function singlePortalApproaches(brief: RegionBrief): Shape[] {
  if (brief.portals.length !== 1) return [];
  const size = brief.cellSize;
  const stands = portalStands(brief);
  const kept: Shape[] = [];
  for (const { portal, inward } of stands) {
    if (portal.axis === 'h') {
      const y = inward.y > 0 ? portal.y * size : (portal.y - 1) * size;
      kept.push(rect(portal.x * size, y, portal.length * size, size));
    } else {
      const x = inward.x > 0 ? portal.x * size : (portal.x - 1) * size;
      kept.push(rect(x, portal.y * size, size, portal.length * size));
    }
  }
  return kept;
}

function siteFootprint(x: number, y: number, container: LootContainerKind | undefined, lootRadius: number): Shape {
  if (!container) return circle(x, y, lootRadius);
  const { hx, hy } = containerFootprint(container);
  return rect(x - hx, y - hy, 2 * hx, 2 * hy);
}

/**
 * Analyse a built region's geometry once and expose longer-path loot spot queries and
 * constraint-pruned placement for containers and naked spawn points (#1468).
 */
export function createLootField(
  brief: RegionBrief,
  elements: readonly RegionElement[],
  options: LootFieldOptions = {},
): LootField {
  const size = brief.cellSize;
  const mask: RegionMask = createRegionMask(brief);
  const metrics = microMetrics({ cellSize: size, bodyProfile: 'cell' });
  const contestantRadius = options.liveAccess
    ? microMetrics({ cellSize: size, bodyProfile: 'live', bodies: brief.bodies }).clearance.contestant
    : metrics.body.contestant;
  const lootRadius = metrics.lootRadius;
  const defaultSeparation = options.minSeparation ?? Math.max(size * 1.8, lootRadius * 3);

  const obstacles: Shape[] = [];
  const gateShapes: Shape[] = [];
  for (const element of elements) {
    for (const part of element.template.parts) {
      if (part.part === 'obstacle') obstacles.push(transform(part.shape, element.x, element.y));
      else if (part.part === 'gate') gateShapes.push(rect(element.x + part.x - part.w / 2, element.y + part.y - part.h / 2, part.w, part.h));
    }
  }

  const obstacleIndex = indexShapes(obstacles, size);
  const gateIndex = indexShapes(gateShapes, size);
  // Containers and naked items must stay clear of doorway swing/threshold areas so gates still close;
  // containers also stay clear of doorway aprons so they do not seal narrow aisles behind a door.
  const gateClearIndex = indexShapes(gateShapes.map(g => padRect(g, size * 0.45)), size);
  const containerGateClearIndex = indexShapes(gateShapes.map(g => padRect(g, size * 0.95)), size);
  const approaches = brief.portals.length >= 2 ? portalApproaches(brief, brief.type) : singlePortalApproaches(brief);
  const approachIndex = indexShapes(approaches, size);
  const avoidShapes: Shape[] = [
    ...(options.avoid ?? []),
    ...(options.coreElements ?? []).map(ce => circle(ce.x, ce.y, size * 0.9)),
  ];
  const avoidIndex = indexShapes(avoidShapes, size);
  const roofedCells = roofCellSet(elements, size);

  // Walkable cell graph (obstacles block, gates are passable).
  const walkable = new Set<string>();
  const cellCenter = (x: number, y: number): Vec2 => ({ x: (x + 0.5) * size, y: (y + 0.5) * size });
  for (const cell of mask.cells) {
    const c = cellCenter(cell.x, cell.y);
    const body = circle(c.x, c.y, contestantRadius);
    if (!overlapsIndexed(obstacleIndex, body, size)) walkable.add(`${cell.x},${cell.y}`);
  }

  const canStep = (ax: number, ay: number, bx: number, by: number, allowGates: boolean): boolean => {
    const keyB = `${bx},${by}`;
    if (!walkable.has(keyB)) return false;
    const mid = { x: ((ax + bx + 1) * 0.5) * size, y: ((ay + by + 1) * 0.5) * size };
    const stepDisc = circle(mid.x, mid.y, contestantRadius);
    if (overlapsIndexed(obstacleIndex, stepDisc, size)) return false;
    if (!allowGates && overlapsIndexed(gateIndex, stepDisc, size)) return false;
    return true;
  };

  // Multi-source BFS from portal entrance cells (or boundary walkable cells when 0 portals).
  const portalDistance = new Map<string, number>();
  const queue: { x: number; y: number; key: string }[] = [];
  for (const portal of brief.portals) {
    for (let i = 0; i < portal.length; i++) {
      const candidates = portal.axis === 'h'
        ? [{ x: portal.x + i, y: portal.y }, { x: portal.x + i, y: portal.y - 1 }]
        : [{ x: portal.x, y: portal.y + i }, { x: portal.x - 1, y: portal.y + i }];
      for (const c of candidates) {
        const key = `${c.x},${c.y}`;
        if (walkable.has(key) && !portalDistance.has(key)) {
          portalDistance.set(key, 0);
          queue.push({ ...c, key });
        }
      }
    }
  }
  if (!queue.length) {
    for (const cell of mask.cells) {
      const key = `${cell.x},${cell.y}`;
      if (!walkable.has(key)) continue;
      if (DIRS.some(d => !mask.has(cell.x + d.dx, cell.y + d.dy))) {
        portalDistance.set(key, 0);
        queue.push({ x: cell.x, y: cell.y, key });
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const dist = portalDistance.get(cur.key)!;
    for (const d of DIRS) {
      const nx = cur.x + d.dx, ny = cur.y + d.dy, nKey = `${nx},${ny}`;
      if (portalDistance.has(nKey) || !canStep(cur.x, cur.y, nx, ny, true)) continue;
      portalDistance.set(nKey, dist + 1);
      queue.push({ x: nx, y: ny, key: nKey });
    }
  }

  // Per-cell cardinal blockage & enclosure metrics.
  const cellMeta = new Map<string, { x: number; y: number; dist: number; blockedMask: number; enclosure: number; underRoof: boolean }>();
  for (const cell of mask.cells) {
    const key = `${cell.x},${cell.y}`;
    const dist = portalDistance.get(key);
    if (dist === undefined) continue;
    let blockedMask = 0, enclosure = 0;
    for (const d of DIRS) {
      if (!canStep(cell.x, cell.y, cell.x + d.dx, cell.y + d.dy, true)) {
        blockedMask |= d.bit;
        enclosure++;
      }
    }
    cellMeta.set(key, { x: cell.x, y: cell.y, dist, blockedMask, enclosure, underRoof: roofedCells.has(key) });
  }

  // Partition under-roof reachable cells into rooms (stopping at gates) to find structure centres.
  const visitedRoom = new Set<string>();
  const structureCentres: LootCandidate[] = [];
  for (const cell of mask.cells) {
    const startKey = `${cell.x},${cell.y}`;
    const startMeta = cellMeta.get(startKey);
    if (!startMeta?.underRoof || visitedRoom.has(startKey)) continue;
    const room: typeof startMeta[] = [];
    const rQueue = [startMeta];
    visitedRoom.add(startKey);
    for (let head = 0; head < rQueue.length; head++) {
      const cur = rQueue[head]!;
      room.push(cur);
      for (const d of DIRS) {
        const nx = cur.x + d.dx, ny = cur.y + d.dy, nKey = `${nx},${ny}`;
        if (visitedRoom.has(nKey)) continue;
        const nMeta = cellMeta.get(nKey);
        if (!nMeta?.underRoof || !canStep(cur.x, cur.y, nx, ny, false)) continue;
        visitedRoom.add(nKey);
        rQueue.push(nMeta);
      }
    }
    if (!room.length) continue;
    const cx = room.reduce((s, m) => s + (m.x + 0.5) * size, 0) / room.length;
    const cy = room.reduce((s, m) => s + (m.y + 0.5) * size, 0) / room.length;
    const roomMaxDist = Math.max(...room.map(m => m.dist));
    // Include cell centres plus 2-cell horizontal/vertical midpoints inside the room so wider containers fit cleanly.
    const pointMap = new Map<string, { x: number; y: number; meta: typeof startMeta }>();
    const addPoint = (px: number, py: number, meta: typeof startMeta) => {
      const pk = `${px.toFixed(2)},${py.toFixed(2)}`;
      if (!pointMap.has(pk)) pointMap.set(pk, { x: px, y: py, meta });
    };
    const roomKeys = new Set(room.map(m => `${m.x},${m.y}`));
    for (const m of room) {
      addPoint((m.x + 0.5) * size, (m.y + 0.5) * size, m);
      if (roomKeys.has(`${m.x + 1},${m.y}`) && canStep(m.x, m.y, m.x + 1, m.y, false))
        addPoint((m.x + 1) * size, (m.y + 0.5) * size, m);
      if (roomKeys.has(`${m.x},${m.y + 1}`) && canStep(m.x, m.y, m.x, m.y + 1, false))
        addPoint((m.x + 0.5) * size, (m.y + 1) * size, m);
    }
    const roomPoints = [...pointMap.values()].map(({ x, y, meta }) => {
      const dCentre = hypot(x - cx, y - cy);
      return {
        x, y,
        kind: 'structure-centre' as const,
        portalDistance: roomMaxDist,
        enclosure: meta.enclosure,
        underRoof: true,
        clearance: Math.max(0, size * 2 - dCentre),
        tie: draw(brief.seed, Math.round(x * 2 / size), Math.round(y * 2 / size), LOOT_CHANNEL),
      };
    });
    roomPoints.sort((a, b) =>
      b.portalDistance - a.portalDistance || b.clearance - a.clearance || a.tie - b.tie || a.y - b.y || a.x - b.x);
    structureCentres.push(...roomPoints);
  }

  // Classify alcoves, hallway ends, and cover pockets across all reachable cells.
  const alcoves: LootCandidate[] = [];
  const hallwayEnds: LootCandidate[] = [];
  const coverSpots: LootCandidate[] = [];
  const isCorridor = (m: { blockedMask: number }) => (m.blockedMask & 5) === 5 || (m.blockedMask & 10) === 10;

  for (const cell of mask.cells) {
    const key = `${cell.x},${cell.y}`;
    const meta = cellMeta.get(key);
    if (!meta) continue;
    const { dist, blockedMask, enclosure, underRoof } = meta;
    const nsBlocked = (blockedMask & 5) === 5;
    const ewBlocked = (blockedMask & 10) === 10;
    const adjacentBlocked = (blockedMask & 5) !== 0 && (blockedMask & 10) !== 0;
    const tie = draw(brief.seed, cell.x, cell.y, LOOT_CHANNEL);

    const openNeighbors = DIRS.filter(d => canStep(cell.x, cell.y, cell.x + d.dx, cell.y + d.dy, true));
    const maxNeighborDist = openNeighbors.reduce((best, d) =>
      Math.max(best, cellMeta.get(`${cell.x + d.dx},${cell.y + d.dy}`)?.dist ?? -1), -1);
    const hasCorridorNeighbor = openNeighbors.some(d => {
      const nb = cellMeta.get(`${cell.x + d.dx},${cell.y + d.dy}`);
      return nb !== undefined && isCorridor(nb);
    });

    // Generate cell centre plus safe adjacent midpoints for wider containers (like starred-case).
    const candidatesAtCell: Vec2[] = [{ x: (cell.x + 0.5) * size, y: (cell.y + 0.5) * size }];
    if (canStep(cell.x, cell.y, cell.x + 1, cell.y, false))
      candidatesAtCell.push({ x: (cell.x + 1) * size, y: (cell.y + 0.5) * size });
    if (canStep(cell.x, cell.y, cell.x, cell.y + 1, false))
      candidatesAtCell.push({ x: (cell.x + 0.5) * size, y: (cell.y + 1) * size });

    const pushTo = (target: LootCandidate[], kind: LootSpotKind, clearance: number) => {
      for (const p of candidatesAtCell) {
        target.push({ x: p.x, y: p.y, kind, portalDistance: dist, enclosure, underRoof, clearance, tie });
      }
    };

    if (enclosure >= 3 || (enclosure === 2 && adjacentBlocked)) {
      pushTo(alcoves, 'alcove', enclosure * size);
    }
    if ((nsBlocked || ewBlocked || (enclosure >= 2 && hasCorridorNeighbor)) && dist >= maxNeighborDist && dist > 0) {
      pushTo(hallwayEnds, 'hallway-end', (enclosure + 1) * size);
    }
    if (enclosure >= 1 || dist > 0) {
      pushTo(coverSpots, 'cover', (4 - enclosure) * size * 0.25);
    }
  }

  structureCentres.sort((a, b) =>
    b.portalDistance - a.portalDistance || b.clearance - a.clearance || a.tie - b.tie || a.y - b.y || a.x - b.x);
  alcoves.sort((a, b) =>
    b.enclosure - a.enclosure || b.portalDistance - a.portalDistance || Number(b.underRoof) - Number(a.underRoof) || a.tie - b.tie || a.y - b.y || a.x - b.x);
  hallwayEnds.sort((a, b) =>
    b.portalDistance - a.portalDistance || b.enclosure - a.enclosure || Number(b.underRoof) - Number(a.underRoof) || a.tie - b.tie || a.y - b.y || a.x - b.x);
  coverSpots.sort((a, b) =>
    b.enclosure - a.enclosure || b.portalDistance - a.portalDistance || Number(b.underRoof) - Number(a.underRoof) || a.tie - b.tie || a.y - b.y || a.x - b.x);

  const byKind: Record<LootSpotKind, LootCandidate[]> = {
    'structure-centre': structureCentres,
    alcove: alcoves,
    'hallway-end': hallwayEnds,
    cover: coverSpots,
  };

  const canFit = (x: number, y: number, container?: LootContainerKind): boolean => {
    const shape = siteFootprint(x, y, container, lootRadius);
    if (!mask.contains(shape)) return false;
    if (overlapsIndexed(obstacleIndex, shape, size)) return false;
    if (overlapsIndexed(container ? containerGateClearIndex : gateClearIndex, shape, size)) return false;
    if (overlapsIndexed(approachIndex, shape, size)) return false;
    if (overlapsIndexed(avoidIndex, shape, size)) return false;
    return true;
  };

  const admissibleCache = new Map<string, LootCandidate[]>();
  const spots = (kind: LootSpotKind, container?: LootContainerKind): LootCandidate[] => {
    const key = `${kind}:${container ?? 'item'}`;
    let cached = admissibleCache.get(key);
    if (!cached) {
      cached = byKind[kind].filter(c => canFit(c.x, c.y, container));
      admissibleCache.set(key, cached);
    }
    return cached;
  };

  const placed: LootSite[] = [];
  const tagCounts = new Map<string, number>();

  const place = (request: LootPlacementRequest): LootSite[] => {
    const wanted = request.count ?? 1;
    if (wanted <= 0) return [];
    const order = request.spots ?? ['structure-centre', 'alcove', 'hallway-end', 'cover'];
    const sep = request.minSeparation ?? defaultSeparation;
    const minDist = request.minPortalDistance ?? 0;
    const minEnc = request.minEnclosure ?? 0;
    const added: LootSite[] = [];
    for (const kind of order) {
      for (const candidate of spots(kind, request.container)) {
        if (added.length >= wanted) break;
        if (candidate.portalDistance < minDist || candidate.enclosure < minEnc) continue;
        if (request.accepts && !request.accepts(candidate)) continue;
        if (placed.some(p => hypot(p.x - candidate.x, p.y - candidate.y) < sep)) continue;
        const serial = (tagCounts.get(request.id) ?? 0) + 1;
        tagCounts.set(request.id, serial);
        const site: LootSite = {
          x: candidate.x,
          y: candidate.y,
          id: safeSiteId(`${brief.id}:${request.id}-${serial}`),
          table: request.table,
          labels: [...request.labels],
          ...(request.container ? { kind: request.container } : {}),
        };
        placed.push(site);
        added.push(site);
      }
      if (added.length >= wanted) break;
    }
    return added;
  };

  const places = (requests: readonly LootPlacementRequest[]): LootSite[] => {
    const added: LootSite[] = [];
    for (const req of requests) added.push(...place(req));
    return added;
  };

  return {
    brief,
    candidates: [...structureCentres, ...alcoves, ...hallwayEnds, ...coverSpots],
    spots,
    place,
    places,
    placed,
  };
}

/** Shared helper for finding structure-centre candidates in a built region. */
export function findStructureCentres(field: LootField, container?: LootContainerKind): LootCandidate[] {
  return field.spots('structure-centre', container);
}

/** Shared helper for finding alcove candidates in a built region. */
export function findAlcoveSpots(field: LootField, container?: LootContainerKind): LootCandidate[] {
  return field.spots('alcove', container);
}

/** Shared helper for finding hallway-end candidates in a built region. */
export function findHallwayEndSpots(field: LootField, container?: LootContainerKind): LootCandidate[] {
  return field.spots('hallway-end', container);
}

/** Convenience one-shot placement of explicit loot requests for a region. */
export function placeExplicitLoot(
  brief: RegionBrief,
  elements: readonly RegionElement[],
  requests: readonly LootPlacementRequest[],
  options?: LootFieldOptions,
): LootSite[] {
  return createLootField(brief, elements, options).places(requests);
}
