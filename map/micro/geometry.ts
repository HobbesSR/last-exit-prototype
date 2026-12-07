import { hypot } from '../../shared/math.ts';
import { compareCells } from '../kernel/cell.ts';
import { bounds, circle, convex, polygon, rect, transform } from '../../shared/shape.ts';
import { overlaps, prepare, sharesArea, type Prepared } from '../../shared/shape-queries.ts';
import type { Shape } from '../../shared/shape.ts';
import type { Box, Vec2 } from '../../shared/types.ts';
import type { RegionElement, RegionMask } from './types.ts';
import type { RegionBrief } from '../kernel/contract.ts';
import { checkedMargins } from './limits.ts';
import type { MarginRegion } from '../kernel/margins.ts';

const EPS = 1e-7;
/** Geometry placement uses the reduced area; identity and portals retain original cells. */
export function createFillMask(brief: MarginRegion & Pick<RegionBrief, 'cellSize'>): RegionMask {
  return createRegionMask({ cells: checkedMargins(brief).fillCells, cellSize: brief.cellSize });
}
/** Only original ownership and explicitly cleared nearby cells are usable for access. */
export function createAccessMask(region: MarginRegion & Pick<RegionBrief, 'cellSize'>): RegionMask {
  const cells = new Map([...region.cells, ...checkedMargins(region).clearCells].map(c => [`${c.x},${c.y}`, c]));
  return createRegionMask({ cells: [...cells.values()], cellSize: region.cellSize });
}
export const boxesOverlap = (a: Box, b: Box): boolean => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
export const shapesOverlap = (a: Shape, b: Shape): boolean => boxesOverlap(bounds(a), bounds(b)) && overlaps(a, b);
/**
 * Collision includes contact; this does not. It requires positive penetration on the separating
 * axes, using the broad phase's tolerance. Authored areas (#404) and pieces of separate assemblies
 * (#489) use it.
 */
export function shapesShareArea(a: Shape, b: Shape): boolean {
  if (!boxesOverlap(bounds(a), bounds(b))) return false;
  return a.kind === 'rect' && b.kind === 'rect' || sharesArea(a, b, EPS);
}

export function validShape(shape: Shape): boolean {
  if (!shape || !Number.isFinite(shape.x) || !Number.isFinite(shape.y)) return false;
  if (shape.kind === 'rect') return Number.isFinite(shape.w) && Number.isFinite(shape.h) && shape.w > 0 && shape.h > 0;
  if (shape.kind === 'circle') return Number.isFinite(shape.r) && shape.r > 0;
  return shape.kind === 'polygon' && shape.points.length <= 64 && shape.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) && convex(shape.points);
}

export function createRegionMask(spec: Pick<RegionBrief, 'cells' | 'cellSize'>): RegionMask {
  const cells = [...spec.cells].sort(compareCells);
  const size = spec.cellSize;
  // A loop, not spread arguments, which a macro-sized region's cells can outgrow.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cells) { minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y); }
  // Cells keyed by their row-major index in the bounds: a sweep reads this for every cell its
  // capsule's box touches, and building a string key per read was most of the mask's cost
  // (#868). Cells that aren't whole numbers keep string keys.
  const span = maxX - minX + 1, whole = cells.every(c => Number.isSafeInteger(c.x) && Number.isSafeInteger(c.y));
  const has: (x: number, y: number) => boolean = whole
    ? (indexed => (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY && Number.isInteger(x) && Number.isInteger(y)
      && indexed.has((y - minY) * span + (x - minX)))(new Set(cells.map(c => (c.y - minY) * span + (c.x - minX))))
    : (owned => (x: number, y: number) => owned.has(`${x},${y}`))(new Set(cells.map(c => `${c.x},${c.y}`)));
  const contains = (shape: Shape): boolean => {
    if (!validShape(shape)) return false;
    const b = bounds(shape);
    if (b.x < minX * size - EPS || b.y < minY * size - EPS || b.x + b.w > (maxX + 1) * size + EPS || b.y + b.h > (maxY + 1) * size + EPS) return false;
    for (let y = Math.floor((b.y + EPS) / size); y <= Math.floor((b.y + b.h - EPS) / size); y++) {
      for (let x = Math.floor((b.x + EPS) / size); x <= Math.floor((b.x + b.w - EPS) / size); x++) {
        if (!has(x, y) && shapesOverlap(shape, rect(x * size, y * size, size, size))) return false;
      }
    }
    return true;
  };
  return { cells, cellSize: size, bounds: cells.length ? { x: minX * size, y: minY * size, w: (maxX - minX + 1) * size, h: (maxY - minY + 1) * size } : { x: 0, y: 0, w: 0, h: 0 }, has, contains,
    rectangles(widthCells, heightCells) {
      const result: Box[] = [];
      for (const c of cells) {
        let fits = true;
        for (let y = 0; y < heightCells && fits; y++) for (let x = 0; x < widthCells; x++) if (!has(c.x + x, c.y + y)) { fits = false; break; }
        if (fits) result.push({ x: c.x * size, y: c.y * size, w: widthCells * size, h: heightCells * size });
      }
      return result;
    },
  };
}

/** Exact swept disc as two circles and a convex strip, using the game's shape algebra. */
export function capsule(a: Vec2, b: Vec2, radius: number): Shape[] {
  const length = hypot(b.x - a.x, b.y - a.y);
  if (length < EPS) return [circle(a.x, a.y, radius)];
  const nx = -(b.y - a.y) / length * radius, ny = (b.x - a.x) / length * radius;
  return [circle(a.x, a.y, radius), circle(b.x, b.y, radius), polygon(0, 0, [
    { x: a.x + nx, y: a.y + ny }, { x: a.x - nx, y: a.y - ny },
    { x: b.x - nx, y: b.y - ny }, { x: b.x + nx, y: b.y + ny },
  ])];
}
export function travelClear(mask: RegionMask, blockers: readonly Shape[], a: Vec2, b: Vec2, radius: number): boolean {
  return capsule(a, b, radius).every(s => mask.contains(s) && !blockers.some(o => shapesOverlap(s, o)));
}

/** A shape with its bounds and query form, made once for a caller that tests it many times. */
export interface Readied { readonly shape: Shape; readonly box: Box; readonly prepared: Prepared }
export const readied = (shape: Shape, box: Box = bounds(shape)): Readied => ({ shape, box, prepared: prepare(shape) });
/**
 * `travelClear` against readied blockers: the same test in the same order, reusing each blocker's
 * bounds and query form and each capsule piece's across the blockers, rather than remaking both
 * on every pair. The cord's sweeps meet the same blockers thousands of times (#1535).
 */
export function travelClearAmong(mask: RegionMask, blockers: readonly Readied[], a: Vec2, b: Vec2, radius: number): boolean {
  return capsule(a, b, radius).every(s => {
    if (!mask.contains(s)) return false;
    const box = bounds(s);
    let own: Prepared | undefined;
    return !blockers.some(o => boxesOverlap(box, o.box) && overlaps(s, o.shape, own ??= prepare(s), o.prepared));
  });
}

export function elementShapes(element: RegionElement, doors = false): Shape[] {
  return element.template.parts.flatMap(part => {
    if (part.part === 'obstacle') return [transform(part.shape, element.x, element.y)];
    if (part.part === 'gate' && doors) return [rect(element.x + part.x - part.w / 2, element.y + part.y - part.h / 2, part.w, part.h)];
    return [];
  });
}

export function routeStarts(step: number, box: Box, width: number, height: number, a: Vec2): number[] {
  const point = (i: number): Vec2 => ({ x: box.x + i % width * step, y: box.y + Math.floor(i / width) * step });
  const nearby: number[] = [];
  // Only this collar can be within three steps. Preserve the original row-major
  // candidate order and exact distance filter, including off-grid endpoints.
  const column = (a.x - box.x) / step, row = (a.y - box.y) / step;
  const x0 = Math.max(0, Math.floor(column) - 4), x1 = Math.min(width - 1, Math.ceil(column) + 4);
  const y0 = Math.max(0, Math.floor(row) - 4), y1 = Math.min(height - 1, Math.ceil(row) + 4);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * width + x;
    if (hypot(point(i).x - a.x, point(i).y - a.y) <= step * 3) nearby.push(i);
  }
  nearby.sort((i, j) => hypot(point(i).x - a.x, point(i).y - a.y) - hypot(point(j).x - a.x, point(j).y - a.y));
  return nearby;
}

/**
 * Conservative half-cell search, every edge checked as a swept body, not just endpoints. Samples
 * lie on whole and half cells from the bounds' corner, so a gap whose edges lie on whole cells is
 * centred on a sample line, and a 2-cell doorway reads as passable to a hunter (52).
 */
export function findRegionRoute(mask: RegionMask, blockers: readonly Shape[], a: Vec2, b: Vec2, radius: number): Vec2[] | null {
  return createRegionRouteSearch(mask, blockers, a, radius)(b);
}

/**
 * Routes from `a` to each of `targets`, in order: each is the path `findRegionRoute` would
 * return for that target alone (or `null`), sharing one lazily expanded search between them.
 */
export function findRegionRoutes(mask: RegionMask, blockers: readonly Shape[], a: Vec2, targets: readonly Vec2[], radius: number): (Vec2[] | null)[] {
  const route = createRegionRouteSearch(mask, blockers, a, radius);
  return targets.map(route);
}

/**
 * Reuse one origin's grid expansion and walkability across targets. The mask, blockers, origin
 * and radius must remain unchanged while this search is used. Each target still checks its own
 * direct path and earliest BFS connector, so target order cannot alter a returned route.
 * A supplied clearance callback must prove the same mask, blockers, radius and door policy;
 * it substitutes only the swept test, never the search's ordering or predecessor state.
 */
export function createRegionRouteSearch(mask: RegionMask, blockers: readonly Shape[], a: Vec2, radius: number,
  clear: (a: Vec2, b: Vec2) => boolean = (from, to) => travelClear(mask, blockers, from, to, radius)): (b: Vec2) => Vec2[] | null {
  const step = mask.cellSize / 2, box = mask.bounds;
  const width = Math.round(box.w / step) + 1, height = Math.round(box.h / step) + 1;
  const point = (i: number): Vec2 => ({ x: box.x + i % width * step, y: box.y + Math.floor(i / width) * step });
  const walkable = new Map<number, boolean>();
  const free = (i: number): boolean => {
    if (!walkable.has(i)) { const p = point(i); walkable.set(i, clear(p, p)); }
    return walkable.get(i)!;
  };
  const queue: number[] = [], previous = new Map<number, number>();
  let initialized = false, expanded = 0;
  return (b: Vec2): Vec2[] | null => {
    if (clear(a, b)) return [a, b];
    if (!initialized) {
      for (const i of routeStarts(step, box, width, height, a)) if (free(i) && clear(a, point(i))) { queue.push(i); previous.set(i, -1); }
      initialized = true;
    }
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head], p = point(i);
      if (hypot(p.x - b.x, p.y - b.y) <= step * 3 && clear(p, b)) {
        const path = [b]; let cursor = i;
        while (cursor !== -1) { path.push(point(cursor)); cursor = previous.get(cursor)!; }
        path.push(a); path.reverse();
        // Collapse only straight runs. Corners retain their swept clearance.
        return path.filter((p, j) => !j || j === path.length - 1 || Math.abs((p.x - path[j - 1].x) * (path[j + 1].y - p.y) - (p.y - path[j - 1].y) * (path[j + 1].x - p.x)) > EPS);
      }
      // A previous target may have returned at this node before expanding it. Keep that node
      // pending, and inspect the entire earlier prefix for every target before resuming expansion.
      if (head < expanded) continue;
      const x = i % width, y = Math.floor(i / width);
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height) continue;
        const next = i + dx + dy * width;
        if (previous.has(next) || !free(next) || !clear(p, point(next))) continue;
        previous.set(next, i); queue.push(next);
      }
      expanded++;
    }
    return null;
  };
}
