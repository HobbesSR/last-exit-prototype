import { rect } from '../../../shared/shape.ts';
import { cellKey, compareCells } from '../../kernel/cell.ts';
import { createFillMask } from '../geometry.ts';
import { regionNotablePoints } from '../notable-points.ts';
import { SALVAGE } from '../placeables/salvage.ts';
import { expectPlaced, placedElements } from '../placeables/placeable.ts';
import { rng } from '../random.ts';
import { builtRegion } from '../result.ts';
import type { BuiltRegion, Cell, RegionBrief } from '../types.ts';
import { fraction, liveCord, sitePiecesPerCell, unfilledRegion } from './scatter.ts';
import { placeSalvageLoot } from './salvage-loot.ts';

/** Accumulations grow from scattered roots, with an aisle between separate piles. */
export function buildRefuse(brief: RegionBrief): BuiltRegion {
  if (!createFillMask(brief).cells.length) return unfilledRegion(brief);
  const canvas = liveCord(brief, 'Refuse');
  const random = rng(brief.seed, `${brief.id}:refuse`);
  const size = brief.cellSize;
  const cells = [...canvas.fill.cells].sort(compareCells);
  const owned = new Set(cells.map(cellKey));
  const corners = regionNotablePoints(brief).filter(mark => mark.kind === 'convex-corner' || mark.kind === 'reflex-corner');
  const nearCorner = new Set<string>();
  for (const corner of corners) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++)
    nearCorner.add(`${corner.point.x / size + x},${corner.point.y / size + y}`);
  const candidates = random.shuffle(cells);
  // A few roots close to corners make accumulation against boundaries more likely.
  const preferred = new Set(candidates.filter(c => nearCorner.has(cellKey(c)) && random.next() < 0.16));
  candidates.sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)));
  const occupied: { cell: Cell; group: number }[] = [];
  const density = fraction(brief, 'Refuse', 'density', 0.75);
  const target = Math.ceil(cells.length * density / 32);
  let groups = 0, piles = 0, tall = 0;
  for (const root of candidates) {
    if (groups >= target) break;
    if (occupied.some(o => Math.max(Math.abs(o.cell.x - root.x), Math.abs(o.cell.y - root.y)) < 4)) continue;
    const frontier: Cell[] = [root];
    const seen = new Set<string>();
    const wanted = random.int(3, 8);
    let placed = 0;
    while (frontier.length && placed < wanted) {
      const index = random.int(0, frontier.length - 1);
      const cell = frontier.splice(index, 1)[0]!;
      const key = cellKey(cell);
      if (seen.has(key) || !owned.has(key)) continue;
      seen.add(key);
      if (occupied.some(o => o.group !== groups && Math.max(Math.abs(o.cell.x - cell.x), Math.abs(o.cell.y - cell.y)) < 3)) continue;
      const isTall = random.next() < 0.1;
      const large = !isTall && random.next() < 0.2;
      const span = large ? 2 : 1;
      const footprint = Array.from({ length: span * span }, (_, n) => ({ x: cell.x + n % span, y: cell.y + Math.floor(n / span) }));
      if (footprint.some(c => !owned.has(cellKey(c)) || occupied.some(o => o.group !== groups
        && Math.max(Math.abs(o.cell.x - c.x), Math.abs(o.cell.y - c.y)) < 3))) continue;
      const box = rect(cell.x * size, cell.y * size, span * size, span * size);
      if (!canvas.fits(box) || !canvas.spaced(box)) continue;
      const piece = isTall ? 'tall' : large ? 'large-heap' : 'heap';
      const built = expectPlaced(SALVAGE.build({ piece, variant: random.int(0, 2), turned: random.next() < 0.5 }, size));
      const elements = placedElements(built, `refuse-${piece}-${piles + 1}`, cell.x, cell.y, size);
      if (!canvas.commit({ elements })) continue;
      occupied.push(...footprint.map(c => ({ cell: c, group: groups })));
      piles++; placed++; if (isTall) tall++;
      for (const c of footprint) frontier.push({ x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y },
        { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 });
    }
    if (placed) groups++;
  }
  if (!piles && target) {
    piles = sitePiecesPerCell(canvas, random, 1, 2, 'refuse', roll => {
      const variant = roll.int(0, 2);
      return [{ name: 'heap', place: () => expectPlaced(SALVAGE.build({ piece: 'heap', variant, turned: false }, size)) }];
    });
    groups = piles;
  }
  const elements = [...canvas.elements];
  return builtRegion(brief, elements, placeSalvageLoot(brief, elements), [], { piles, groups, tall });
}
