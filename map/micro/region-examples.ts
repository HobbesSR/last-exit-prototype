import { SCALE } from '../../shared/config/scale.ts';
import { portalsOverlap } from './region-portal-placement.ts';
import { REGION_TYPES } from './region-types.ts';
import type { Cell, CoreElementKind, Portal, RegionBrief } from './types.ts';

/** Small, hand-authored briefs for the region explorer; never used by the map generator. */
export const REGION_SHAPES = [
  { id: 'rectangle', name: 'Rectangle' },
  { id: 'l', name: 'L shape' },
  { id: 'hole', name: 'Hole' },
  { id: 'neck', name: 'Neck' },
  { id: 'cross', name: 'Cross' },
  { id: 'stair', name: 'Stair' },
] as const;

export type RegionShape = typeof REGION_SHAPES[number]['id'];
export interface RegionExampleOptions {
  type?: string;
  seed?: number;
  shape?: RegionShape;
  width?: number;
  height?: number;
  tier?: number;
  northPortal?: boolean;
}

const third = (size: number) => Math.round(size / 3);

/** One number that defines a shape, beside its bounding width and height. */
export interface ShapeParameter {
  id: string;
  name: string;
  /** The value that reproduces the explorer's fixed-ratio footprint. */
  initial: (width: number, height: number) => number;
  /** Inclusive bounds; later parameters may depend on earlier ones. */
  range: (width: number, height: number, values: Record<string, number>) => [number, number];
}

const holeX0 = (width: number) => Math.round(width * 10 / 24);
const holeY0 = (height: number) => Math.round(height * 3 / 18);

/** Each shape's own parameters (#1732). Bounds keep the footprint one connected piece. */
export const SHAPE_PARAMETERS: Record<RegionShape, readonly ShapeParameter[]> = {
  rectangle: [],
  l: [
    { id: 'cutWidth', name: 'Notch width', initial: w => third(w), range: w => [1, w - 2] },
    { id: 'cutHeight', name: 'Notch height', initial: (_, h) => third(h), range: (_, h) => [1, h - 2] },
  ],
  hole: [
    // At 24 x 18 this is the hole x=10..13, y=3..5.
    { id: 'holeWidth', name: 'Hole width', initial: w => Math.max(1, Math.round(w * 14 / 24) - holeX0(w)), range: w => [1, w - 2] },
    { id: 'holeHeight', name: 'Hole height', initial: (_, h) => Math.max(1, Math.round(h * 6 / 18) - holeY0(h)), range: (_, h) => [1, h - 2] },
    { id: 'holeX', name: 'Hole left', initial: w => holeX0(w), range: (w, _, v) => [1, w - 1 - v.holeWidth!] },
    { id: 'holeY', name: 'Hole top', initial: (_, h) => holeY0(h), range: (_, h, v) => [1, h - 1 - v.holeHeight!] },
  ],
  neck: [
    { id: 'neckLength', name: 'Neck length', initial: w => w - 2 * third(w), range: w => [1, w - 2] },
    { id: 'neckWidth', name: 'Neck width', initial: (_, h) => h - 2 * third(h), range: (_, h) => [2, h - 1] },
  ],
  cross: [
    { id: 'armWidth', name: 'Vertical arm width', initial: w => w - 2 * third(w), range: w => [2, w - 1] },
    { id: 'armHeight', name: 'Horizontal arm height', initial: (_, h) => h - 2 * third(h), range: (_, h) => [2, h - 1] },
  ],
  stair: [
    { id: 'upperCut', name: 'Upper step cut', initial: w => third(w), range: w => [1, w - 2] },
    { id: 'middleCut', name: 'Middle step cut', initial: w => Math.max(2, Math.round(w / 6)), range: (_, __, v) => [1, v.upperCut!] },
    { id: 'upperRows', name: 'Upper step rows', initial: (_, h) => third(h), range: (_, h) => [1, h - 2] },
    { id: 'lowerRows', name: 'Lower step rows', initial: (_, h) => third(h), range: (_, h, v) => [1, h - 1 - v.upperRows!] },
  ],
};

export interface ResolvedShapeParameter { id: string; name: string; min: number; max: number; value: number }

/**
 * Each parameter's range and value, in order. An omitted value takes its initial value clamped to
 * the range the earlier values leave; a given value is kept as given (validate with shapeParameters)
 * unless `clamp` is set, as when the author resizes the footprint under values they typed.
 */
export function resolveShapeParameters(shape: RegionShape, width: number, height: number,
  given: Record<string, number> = {}, { clamp = false } = {}): ResolvedShapeParameter[] {
  const values: Record<string, number> = {};
  return SHAPE_PARAMETERS[shape].map(({ id, name, initial, range }) => {
    const [min, max] = range(width, height, values);
    const stated = Object.hasOwn(given, id) && Number.isFinite(given[id]);
    const wanted = stated ? given[id]! : initial(width, height);
    const value = stated && !clamp ? wanted : Math.min(max, Math.max(min, Math.round(wanted)));
    values[id] = value;
    return { id, name, min, max, value };
  });
}

/** Resolve parameters (see resolveShapeParameters) and check every given value against its range. */
export function shapeParameters(shape: RegionShape, width: number, height: number,
  given: Record<string, number> = {}): Record<string, number> {
  const values: Record<string, number> = {};
  for (const { id, name, min, max, value } of resolveShapeParameters(shape, width, height, given)) {
    const raw = Object.hasOwn(given, id) ? given[id]! : value;
    if (!Number.isInteger(raw) || raw < min || raw > max)
      throw new RangeError(`${name} must be an integer from ${min} to ${max}.`);
    values[id] = value;
  }
  for (const id of Object.keys(given)) if (!Object.hasOwn(values, id))
    throw new RangeError(`Shape ${shape} has no parameter ${id}.`);
  return values;
}

function validateFootprint(type: string, shape: RegionShape, width: number, height: number): void {
  if (typeof type !== 'string' || !Object.hasOwn(REGION_TYPES, type))
    throw new RangeError(`Unknown explorer region type ${String(type)}.`);
  if (!REGION_SHAPES.some(entry => entry.id === shape)) throw new RangeError(`Unknown explorer shape ${String(shape)}.`);
  for (const [name, value] of [['width', width], ['height', height]] as const)
    if (!Number.isInteger(value) || value < 8 || value > 48) throw new RangeError(`${name} must be an integer from 8 to 48.`);
}

function keep(shape: RegionShape, x: number, y: number, width: number, height: number,
  p: Record<string, number>): boolean {
  switch (shape) {
    case 'rectangle': return true;
    case 'l': return x < width - p.cutWidth! || y >= p.cutHeight!;
    case 'hole': return x < p.holeX! || x >= p.holeX! + p.holeWidth! || y < p.holeY! || y >= p.holeY! + p.holeHeight!;
    case 'neck': {
      const left = Math.floor((width - p.neckLength!) / 2), top = Math.floor((height - p.neckWidth!) / 2);
      return x < left || x >= left + p.neckLength! || y >= top && y < top + p.neckWidth!;
    }
    case 'cross': {
      const left = Math.floor((width - p.armWidth!) / 2), top = Math.floor((height - p.armHeight!) / 2);
      return x >= left && x < left + p.armWidth! || y >= top && y < top + p.armHeight!;
    }
    case 'stair': return x < width - p.upperCut! || y >= p.upperRows!
      && (x < width - p.middleCut! || y >= height - p.lowerRows!);
  }
}

function footprint(shape: RegionShape, width: number, height: number, given?: Record<string, number>): Cell[] {
  const values = shapeParameters(shape, width, height, given);
  const cells: Cell[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    if (keep(shape, x, y, width, height, values)) cells.push({ x, y });
  return cells;
}

/**
 * An empty authoring brief, every two-segment portal run on its exterior (`portalRuns`, which
 * overlap one another), and a non-overlapping default choice among them (`portalCandidates`).
 */
export function newRegionLayout({ type, shape, width, height, parameters }: {
  type: string; shape: RegionShape; width: number; height: number; parameters?: Record<string, number>;
}): { brief: RegionBrief; portalCandidates: Portal[]; portalRuns: Portal[] } {
  validateFootprint(type, shape, width, height);
  const cells = footprint(shape, width, height, parameters);
  const owned = new Set(cells.map(({ x, y }) => `${x},${y}`));
  const exterior = new Set<string>(['-1,-1']);
  const queue: Cell[] = [{ x: -1, y: -1 }];
  for (let i = 0; i < queue.length; i++) {
    const { x, y } = queue[i]!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy, key = `${nx},${ny}`;
      if (nx < -1 || ny < -1 || nx > width || ny > height || owned.has(key) || exterior.has(key)) continue;
      exterior.add(key);
      queue.push({ x: nx, y: ny });
    }
  }

  // Each candidate has the same inward side along both segments. The exterior flood
  // excludes openings onto enclosed holes, even when their edges form straight runs.
  const candidates: Portal[] = [];
  for (const { x, y } of cells) {
    for (const [axis, dx, dy] of [['v', -1, 0], ['v', 1, 0], ['h', 0, -1], ['h', 0, 1]] as const) {
      const nextX = x + (axis === 'h' ? 1 : 0), nextY = y + (axis === 'v' ? 1 : 0);
      if (!owned.has(`${nextX},${nextY}`) || !exterior.has(`${x + dx},${y + dy}`)
        || !exterior.has(`${nextX + dx},${nextY + dy}`)) continue;
      const px = x + (dx === 1 ? 1 : 0), py = y + (dy === 1 ? 1 : 0);
      candidates.push({ id: `portal-${axis}-${px}-${py}`, axis, x: px, y: py, length: 2 });
    }
  }
  const rank = (portal: Portal) => portal.axis === 'v' && portal.x === 0 ? 0
    : portal.axis === 'v' && portal.x === width ? 1 : 2;
  candidates.sort((a, b) => rank(a) - rank(b)
    || (rank(a) < 2 ? Math.abs(a.y + 1 - height / 2) - Math.abs(b.y + 1 - height / 2) : 0)
    || a.axis.localeCompare(b.axis) || a.y - b.y || a.x - b.x);
  const east = candidates.findIndex(portal => rank(portal) === 1);
  if (east > 1) candidates.splice(1, 0, candidates.splice(east, 1)[0]!);
  const portalCandidates: Portal[] = [];
  for (const portal of candidates)
    if (!portalCandidates.some(chosen => portalsOverlap(chosen, portal))) portalCandidates.push(portal);
  const portalRuns = candidates.map(portal => ({ ...portal }))
    .sort((a, b) => a.axis.localeCompare(b.axis) || a.y - b.y || a.x - b.x);
  return { brief: { id: 'authored-region', seed: 4217, type, cellSize: SCALE.worldUnitsPerCell, cells,
    zones: [{ tier: 2, bonus: 0, cells: [...cells] }], portals: [] }, portalCandidates, portalRuns };
}

/** Choose a two-segment outside-boundary run nearest the usual example position. */
function boundaryStart(cells: Set<string>, count: number, target: number, cellAt: (n: number) => string,
  ready: (n: number) => boolean = () => true): number {
  const starts = Array.from({ length: count - 1 }, (_, n) => n)
    .filter(n => cells.has(cellAt(n)) && cells.has(cellAt(n + 1)) && ready(n) && ready(n + 1));
  if (!starts.length) throw new Error('Example shape has no two-cell boundary for a portal.');
  return starts.reduce((best, n) => Math.abs(n - target) < Math.abs(best - target) ? n : best);
}

/** Make a bounded lab brief using real registered region types. */
export function regionExample({ type = 'cover', seed = 4217, shape = 'rectangle', width = 24,
  height = 18, tier = 2, northPortal = false }: RegionExampleOptions = {}): RegionBrief {
  validateFootprint(type, shape, width, height);
  if (!Number.isSafeInteger(seed)) throw new RangeError('seed must be a safe integer.');
  if (!Number.isInteger(tier) || tier < 1 || tier > 5) throw new RangeError('tier must be an integer from 1 to 5.');
  if (typeof northPortal !== 'boolean') throw new TypeError('northPortal must be a boolean.');

  const cells = footprint(shape, width, height);
  const owned = new Set(cells.map(({ x, y }) => `${x},${y}`));
  const sideY = Math.floor(height / 2) - 1;
  const westY = boundaryStart(owned, height, sideY, y => `0,${y}`);
  const eastY = boundaryStart(owned, height, sideY, y => `${width - 1},${y}`);
  const portals: Portal[] = [
    { id: 'hunter-west', axis: 'v', x: 0, y: westY, length: 2 },
    { id: 'hunter-east', axis: 'v', x: width, y: eastY, length: 2 },
  ];
  if (northPortal) {
    // A two-row approach lets the smallest holed mask's north entrance turn around its hole.
    const northX = boundaryStart(owned, width, Math.round(width * 10 / 24),
      x => `${x},0`, x => owned.has(`${x},1`));
    portals.push({ id: 'contestant-north', axis: 'h', x: northX, y: 0, length: 2 });
  }
  // Type/site pairings follow map/macro/content/common-primitives@8.json cellClasses.
  // Live arrival/departure counts resolve contestantCount/exitCount/hunterCount there;
  // 8/3/3 here are small lab presets (docs 20.5), not the live roster or recipe.
  // Keep new core-bearing types in sync without importing macro into micro.
  const core: Partial<Record<CoreElementKind, number>> = type === 'arrival' ? { spawn: 8 }
    : type === 'departure' ? { exit: 3, 'hunter-spawn': 3 }
      : type === 'charging' ? { charger: 1 }
        : type === 'transit' ? { warp: 1 } : {};
  return { id: 'micro-lab', seed, type, cellSize: SCALE.worldUnitsPerCell, cells,
    zones: [{ tier, bonus: 0, cells: [...cells] }],
    portals, ...(Object.keys(core).length ? { coreElements: core } : {}) };
}
