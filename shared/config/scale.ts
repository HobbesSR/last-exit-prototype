/**
 * The game's scale (52 "Units and scale", #1982): how many world units a cell is, and body radii and
 * passage widths in cells. `scale.json` holds them and is read at run time. The JSON holds the values; this module
 * checks them once and freezes them. It imports nothing but its own JSON, so the map kernel may read it
 * too (50).
 */
import data from './scale.json' with { type: 'json' };

export interface CellScale {
  readonly contestantRadius: number;
  readonly hunterRadius: number;
  readonly doorway: number;
  readonly squeeze: number;
  /** Room a body keeps from geometry, beyond its radius. */
  readonly clearanceMargin: number;
}

export interface Scale {
  /** World units in one cell of a live map. */
  readonly worldUnitsPerCell: number;
  readonly tile: number;
  readonly wallThickness: number;
  /** Minimum space reserved at hunter starts in the shipped map recipe, in world units. */
  readonly hunterStartClearance: number;
  readonly worldUnitsPerMetre: number;
  readonly discoveryCellsPerSide: number;
  readonly cells: CellScale;
}

const CELL_KEYS = ['contestantRadius', 'hunterRadius', 'doorway', 'squeeze', 'clearanceMargin'] as const;

/** `raw` as a `Scale`, or a thrown error naming every value that is missing or out of order. */
export function readScale(raw: unknown): Scale {
  const problems: string[] = [];
  const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (!object(raw)) throw new Error('scale: expected an object');
  const exact = (o: Record<string, unknown>, keys: readonly string[], at: string) => {
    for (const key of Object.keys(o)) if (!keys.includes(key)) problems.push(`${at}${key} is not a scale value`);
  };
  const distances = ['tile', 'wallThickness', 'hunterStartClearance', 'worldUnitsPerMetre'] as const;
  exact(raw, ['worldUnitsPerCell', 'discoveryCellsPerSide', ...distances, 'cells'], '');
  for (const key of distances) if (!positive(raw[key])) problems.push(`${key} must be a positive number`);
  const side = raw.discoveryCellsPerSide;
  if (!(typeof side === 'number' && Number.isSafeInteger(side) && side > 0))
    problems.push('discoveryCellsPerSide must be a positive whole number');
  const unit = raw.worldUnitsPerCell;
  if (!(typeof unit === 'number' && Number.isSafeInteger(unit) && unit > 0)) problems.push('worldUnitsPerCell must be a positive whole number');
  const cells = raw.cells;
  if (!object(cells)) problems.push('cells must be an object');
  else {
    exact(cells, CELL_KEYS, 'cells.');
    for (const key of CELL_KEYS) if (!positive(cells[key])) problems.push(`cells.${key} must be a positive number`);
    if (problems.length === 0) {
      const c = cells as unknown as CellScale;
      // 52: a squeeze admits a contestant and not a hunter, and a doorway admits a hunter.
      if (!(2 * c.contestantRadius < c.squeeze && c.squeeze < 2 * c.hunterRadius && 2 * c.hunterRadius < c.doorway))
        problems.push('cells must order contestant diameter < squeeze < hunter diameter < doorway');
    }
  }
  if (problems.length) throw new Error(`scale: ${problems.join('; ')}`);
  const c = cells as unknown as CellScale;
  return Object.freeze({
    worldUnitsPerCell: unit as number,
    tile: raw.tile as number,
    wallThickness: raw.wallThickness as number,
    hunterStartClearance: raw.hunterStartClearance as number,
    worldUnitsPerMetre: raw.worldUnitsPerMetre as number,
    discoveryCellsPerSide: side as number,
    cells: Object.freeze({ contestantRadius: c.contestantRadius, hunterRadius: c.hunterRadius, doorway: c.doorway, squeeze: c.squeeze, clearanceMargin: c.clearanceMargin }),
  });
}

/** The scale every level reads. */
export const SCALE: Scale = readScale(data);
