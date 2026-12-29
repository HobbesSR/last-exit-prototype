import { circle } from '../../shared/shape.ts';
import type { Shape } from '../../shared/shape.ts';
import type { Vec2 } from '../../shared/types.ts';
import { findRegionRoute, shapesOverlap, validShape } from './geometry.ts';
import type { RegionMask } from './types.ts';

const EPS = 1e-7;
/** Half-cell points one call may weigh, four to a cell. A thin region's box can be far larger than the region, so the cells are counted, not the box. */
const MAX_CANDIDATES = 65_536;

export interface SpreadPointOptions {
  count: number;
  /** The disc each occupant holds clear inside the region. */
  radius: number;
  /** The body routed from `anchor` to each occupant; defaults to `radius`. A site may hold more ground than the body
   * that walks to it, such as a start held for the match's body but planned with the kernel's (#2004). */
  reach?: number;
  /** Minimum centre-to-centre distance; defaults to two occupant radii. */
  minimumSpacing?: number;
  /** Optional deterministic layout variation. It only resolves equally good candidates. */
  seed?: number;
  blockers?: Shape[];
  /** Passable ground that occupants must stay off but bodies may cross, such as loot pickups. */
  reservations?: Shape[];
  /** Reachability root. Only blockers can invalidate it; a passable reservation beside it cannot. */
  anchor?: Vec2;
  /** Known-clear access context; candidate occupants still belong to `mask`. */
  accessMask?: RegionMask;
}

export interface SpreadPointResult {
  points: Vec2[];
  requested: number;
  shortfall: number;
  minimumSpacing: number | null;
}

const finitePoint = (point: Vec2): boolean => Number.isFinite(point.x) && Number.isFinite(point.y);
const squaredDistance = (a: Vec2, b: Vec2): number => {
  const x = a.x - b.x, y = a.y - b.y;
  return x * x + y * y;
};
const hash = (value: string): number => {
  let state = 2166136261;
  for (const char of value) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  state ^= state >>> 16; state = Math.imul(state, 0x7feb352d) >>> 0;
  state ^= state >>> 15; state = Math.imul(state, 0x846ca68b) >>> 0;
  return (state ^ state >>> 16) >>> 0;
};

/**
 * Deterministically spreads bounded circular occupants through a region.  The half-cell lattice
 * caps the candidate set at the same scale as the local route search, while farthest-point
 * selection makes each additional occupant as distant from the existing set as the lattice allows.
 */
export function spreadPoints(mask: RegionMask, options: SpreadPointOptions): SpreadPointResult {
  const { count, radius } = options, reach = options.reach ?? radius;
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('placement count must be a nonnegative safe integer');
  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError('placement radius must be a positive finite number');
  if (!Number.isFinite(reach) || reach <= 0) throw new RangeError('placement reach must be a positive finite number');
  if (options.minimumSpacing !== undefined && (!Number.isFinite(options.minimumSpacing) || options.minimumSpacing < radius * 2))
    throw new RangeError('placement minimum spacing must be finite and at least two radii');
  if (options.seed !== undefined && !Number.isSafeInteger(options.seed)) throw new RangeError('placement seed must be a safe integer');
  if (!Number.isFinite(mask.cellSize) || mask.cellSize <= 0) throw new RangeError('region mask cellSize must be a positive finite number');

  const blockers = options.blockers || [], reservations = options.reservations || [];
  if (![...blockers, ...reservations].every(validShape)) throw new TypeError('placement blockers and reservations must be valid shapes');
  if (options.anchor && !finitePoint(options.anchor)) throw new TypeError('placement anchor must have finite coordinates');

  const step = mask.cellSize / 2;
  const width = Math.round(mask.bounds.w / step), height = Math.round(mask.bounds.h / step);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || mask.cells.length * 4 > MAX_CANDIDATES) throw new RangeError('region mask exceeds the bounded placement grid');

  const exclusions = [...blockers, ...reservations];
  if (options.anchor) {
    const anchorDisc = circle(options.anchor.x, options.anchor.y, reach);
    if (!(options.accessMask ?? mask).contains(anchorDisc) || blockers.some(shape => shapesOverlap(anchorDisc, shape))) throw new RangeError('placement anchor is not clear inside the region');
  }
  if (!count) return { points: [], requested: count, shortfall: 0, minimumSpacing: null };

  const candidates: Vec2[] = [];
  // Only owned cells are visited, so the work follows the region and not its box. Each row of cells is passed twice,
  // its upper half and then its lower, which keeps the lattice's row-major order.
  for (let from = 0, to = 0; from < mask.cells.length; from = to) {
    while (to < mask.cells.length && mask.cells[to]!.y === mask.cells[from]!.y) to++;
    for (const below of [.5, 1.5]) for (let i = from; i < to; i++) for (const right of [.5, 1.5]) {
      const cell = mask.cells[i]!, point = { x: cell.x * mask.cellSize + right * step, y: cell.y * mask.cellSize + below * step };
      const disc = circle(point.x, point.y, radius);
      if (mask.contains(disc) && !exclusions.some(shape => shapesOverlap(disc, shape))) candidates.push(point);
    }
  }

  const centre = options.anchor || mask.cells.reduce((sum, cell) => ({
    x: sum.x + (cell.x + .5) * mask.cellSize,
    y: sum.y + (cell.y + .5) * mask.cellSize,
  }), { x: 0, y: 0 });
  if (!options.anchor && mask.cells.length) { centre.x /= mask.cells.length; centre.y /= mask.cells.length; }

  const available = new Uint8Array(candidates.length).fill(1);
  const nearest = new Float64Array(candidates.length).fill(Infinity);
  // Candidate order remains canonical. A seed only chooses between positions that have
  // the same farthest-point score, so it cannot weaken spacing or reachability.
  const tieBreakers = options.seed === undefined ? undefined : candidates.map(point => hash(`${options.seed}:${point.x}:${point.y}`));
  const points: Vec2[] = [];
  const spacing = options.minimumSpacing ?? radius * 2, spacingSquared = spacing * spacing;

  while (points.length < count) {
    let chosen = -1, score = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      if (!available[i]) continue;
      const candidateScore = points.length ? nearest[i] : -squaredDistance(candidates[i], centre);
      if (candidateScore > score + EPS || Math.abs(candidateScore - score) <= EPS && chosen >= 0 && tieBreakers && (tieBreakers[i]! > tieBreakers[chosen]! || tieBreakers[i] === tieBreakers[chosen] && i < chosen)) {
        chosen = i; score = candidateScore;
      }
    }
    if (chosen < 0) break;

    const point = candidates[chosen];
    available[chosen] = 0;
    if (points.length && score + EPS < spacingSquared) break;
    // Route checks run only for the current best candidate.  Failed candidates are discarded,
    // preserving the deterministic ranking without paying for a route from every lattice point.
    if (options.anchor && !findRegionRoute(options.accessMask ?? mask, blockers, options.anchor, point, reach)) continue;

    points.push(point);
    for (let i = 0; i < candidates.length; i++) if (available[i]) nearest[i] = Math.min(nearest[i], squaredDistance(candidates[i], point));
  }

  let minimumSpacing: number | null = null;
  for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) {
    const distance = Math.sqrt(squaredDistance(points[i], points[j]));
    minimumSpacing = minimumSpacing === null ? distance : Math.min(minimumSpacing, distance);
  }
  return { points, requested: count, shortfall: count - points.length, minimumSpacing };
}
