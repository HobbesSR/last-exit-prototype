import { compareCells } from '../../kernel/cell.ts';
import { hypot } from '../../../shared/math.ts';
import { COVER_PIECE } from '../placeables/cover-piece.ts';
import { EXPLOSIVE_BARREL } from '../placeables/explosive-barrel.ts';
import { expectPlaced, placedElements } from '../placeables/placeable.ts';
import { draw } from '../random.ts';
import type { SitingCanvas } from '../canvas.ts';
import type { AddressedArea } from '../addressed.ts';
import type { Cell, RegionBrief, RegionElement } from '../types.ts';

/** Opt-in brief parameter enabling experimental explosive barrel placement (20.8, 31.3, #1847). */
export const EXPLOSIVE_BARRELS_PARAMETER = 'explosiveBarrels';

/** Whether the brief opts into experimental explosive barrel placement; off by default. */
export function wantsExplosiveBarrels(brief: RegionBrief): boolean {
  const value = brief.parameters?.[EXPLOSIVE_BARRELS_PARAMETER];
  if (value === undefined || value === false) return false;
  if (value === true) return true;
  throw new TypeError(`Region ${brief.id}: ${EXPLOSIVE_BARRELS_PARAMETER} must be true or false.`);
}

/** Area-scaled barrel quota bounded to `[min, max]`, independent of `LOOT_DENSITY`. */
export function areaBarrelCount(cells: number, perBarrel: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(cells / perBarrel)));
}

type Channels = { infill: number; infillLength: number; infillOffset: number };

/**
 * A canonical post-primary crate pass. Siting and any route proof belong to the builder. With
 * `commitError`, a refused commit is a broken siting invariant and throws; without it, the crate
 * is passed over, as on a prospective-parcels coordinator whose live cord refuses it (20.10).
 */
export function infillCrates({ brief, canvas, chance, channels, label, site, accept, drawAt, commitError }: {
  brief: RegionBrief;
  canvas: SitingCanvas & { readonly addressed: Pick<AddressedArea, 'addressed' | 'unaddressedComponents'> };
  chance: number;
  channels: Channels;
  label: string;
  site: (cell: Cell) => boolean;
  accept?: (element: RegionElement) => boolean;
  drawAt?: (cell: Cell) => Cell;
  commitError?: (label: string) => string;
}): number {
  let count = 0;
  if (chance <= 0) return count;
  // A coordinator's record is a snapshot, so it is read again after each commit.
  let ledger = canvas.addressed;
  for (const cell of ledger.unaddressedComponents().flat().sort(compareCells)) {
    if (ledger.addressed(cell.x, cell.y)) continue;
    const at = drawAt?.(cell) ?? cell;
    if (draw(brief.seed, at.x, at.y, channels.infill) >= chance || !site(cell)) continue;
    const name = `${label}-${count + 1}`;
    const [element] = placedElements(expectPlaced(COVER_PIECE.build({
      piece: 'crate', turned: false,
      length: draw(brief.seed, at.x, at.y, channels.infillLength),
      offset: draw(brief.seed, at.x, at.y, channels.infillOffset),
    }, brief.cellSize)), name, cell.x, cell.y, brief.cellSize) as [RegionElement];
    if (accept && !accept(element)) continue;
    if (!canvas.commit({ elements: [element] })) {
      if (commitError) throw new Error(commitError(name));
      continue;
    }
    ledger = canvas.addressed;
    count++;
  }
  return count;
}

/**
 * Opt-in post-infill explosive barrel pass (#1847, 31.3). Does nothing when `explosiveBarrels` is
 * absent or false, preserving default region output byte-for-byte.
 */
export function placeExplosiveBarrels({
  brief,
  canvas,
  channel,
  label,
  maxCount,
  minSpacing = 4,
  site,
  accept,
  drawAt,
  commitError,
}: {
  brief: RegionBrief;
  canvas: SitingCanvas & { readonly addressed: Pick<AddressedArea, 'addressed' | 'unaddressedComponents'> };
  channel: number;
  label: string;
  maxCount: number;
  minSpacing?: number;
  site: (cell: Cell) => boolean;
  accept?: (element: RegionElement) => boolean;
  drawAt?: (cell: Cell) => Cell;
  commitError?: (label: string) => string;
}): number {
  if (!wantsExplosiveBarrels(brief) || maxCount <= 0) return 0;
  let count = 0;
  const placed: Cell[] = [];
  let ledger = canvas.addressed;
  const candidates = ledger
    .unaddressedComponents()
    .flat()
    .sort(compareCells)
    .map(cell => {
      const at = drawAt?.(cell) ?? cell;
      return { cell, order: draw(brief.seed, at.x, at.y, channel) };
    })
    .sort((a, b) => a.order - b.order || compareCells(a.cell, b.cell));
  for (const { cell } of candidates) {
    if (count >= maxCount) break;
    if (ledger.addressed(cell.x, cell.y)) continue;
    if (placed.some(p => hypot(cell.x - p.x, cell.y - p.y) < minSpacing)) continue;
    if (!site(cell)) continue;
    const name = `${label}-${count + 1}`;
    const [element] = placedElements(
      expectPlaced(EXPLOSIVE_BARREL.build({}, brief.cellSize)),
      name,
      cell.x,
      cell.y,
      brief.cellSize,
    ) as [RegionElement];
    if (accept && !accept(element)) continue;
    if (!canvas.commit({ elements: [element] })) {
      if (commitError) throw new Error(commitError(name));
      continue;
    }
    ledger = canvas.addressed;
    placed.push(cell);
    count++;
  }
  return count;
}
