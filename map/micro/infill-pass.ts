import { compareCells } from '../kernel/cell.ts';
import { hypot } from '../../shared/math.ts';
import { expectPlaced, placedElements, type Placed, type Refusal } from './placeables/placeable.ts';
import { draw } from './random.ts';
import type { SitingCanvas } from './canvas.ts';
import type { AddressedArea } from './addressed.ts';
import type { Cell, RegionBrief, RegionElement } from './types.ts';

/**
 * The cells an infill pass visits. `rows` walks unaddressed cells in row order and takes each with
 * `chance`, drawn on `channel`. `seeded` walks them in the order `channel` draws, taking every one.
 */
export type InfillOrder =
  | { readonly kind: 'rows'; readonly chance: number; readonly channel: number }
  | { readonly kind: 'seeded'; readonly channel: number };

export interface InfillPassOptions {
  brief: RegionBrief;
  canvas: SitingCanvas & { readonly addressed: Pick<AddressedArea, 'addressed' | 'unaddressedComponents'> };
  order: InfillOrder;
  /** Elements are named `${label}-${n}`, counting committed pieces from 1. */
  label: string;
  /** The builder's piece, built at the origin. `at` is the cell its draws are keyed on. */
  piece: (at: Cell) => Placed<unknown> | Refusal;
  /** The most pieces to commit. */
  maxCount?: number;
  /** Cells kept between committed pieces' origins. */
  minSpacing?: number;
  site: (cell: Cell) => boolean;
  accept?: (element: RegionElement) => boolean;
  /** The cell draws are keyed on, when it is not the visited cell. */
  drawAt?: (cell: Cell) => Cell;
  /** With it, a refused commit is a broken siting invariant and throws; without it, the piece is passed over. */
  commitError?: (label: string) => string;
}

/**
 * One post-primary pass over a canvas's unaddressed cells, committing the builder's piece where it
 * sites (20.8). Siting and any route proof belong to the builder: the pass only visits, skips and
 * commits. A coordinator's live cord may refuse a commit (20.10). Returns the pieces committed.
 */
export function infillPass({ brief, canvas, order, label, piece, maxCount = Infinity, minSpacing = 0, site, accept,
  drawAt, commitError }: InfillPassOptions): number {
  let count = 0;
  const placed: Cell[] = [];
  // A coordinator's record is a snapshot, so it is read again after each commit.
  let ledger = canvas.addressed;
  const rows = ledger.unaddressedComponents().flat().sort(compareCells);
  const cells = order.kind === 'rows' ? rows : rows
    .map(cell => {
      const at = drawAt?.(cell) ?? cell;
      return { cell, order: draw(brief.seed, at.x, at.y, order.channel) };
    })
    .sort((a, b) => a.order - b.order || compareCells(a.cell, b.cell))
    .map(({ cell }) => cell);
  for (const cell of cells) {
    if (count >= maxCount) break;
    if (ledger.addressed(cell.x, cell.y)) continue;
    const at = drawAt?.(cell) ?? cell;
    if (order.kind === 'rows' && draw(brief.seed, at.x, at.y, order.channel) >= order.chance) continue;
    if (minSpacing > 0 && placed.some(p => hypot(cell.x - p.x, cell.y - p.y) < minSpacing)) continue;
    if (!site(cell)) continue;
    const name = `${label}-${count + 1}`;
    const [element] = placedElements(expectPlaced(piece(at)), name, cell.x, cell.y, brief.cellSize) as [RegionElement];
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
