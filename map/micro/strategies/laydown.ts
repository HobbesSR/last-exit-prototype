import { bounds, type Shape } from '../../../shared/shape.ts';
import { atan2, cos, sin } from '../../../shared/math.ts';
import { cellKey, compareCells, type Cell } from '../../kernel/cell.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  attestPortalConnectivity, builtRegion, createFillMask, elementShapes, expectPlaced, fraction, hintedCells, liveCord,
  portalMargin, rng, shapesShareArea, unfilledRegion, type BuiltRegion, type RegionBrief, type RegionElement, type RegionRandom, type SitingCanvas, type ProspectiveParcels,
} from '../sdk.ts';
import { posed } from '../pose.ts';
import { COVER_PIECE } from '../placeables/cover-piece.ts';
import { salvageAt } from '../placeables/salvage.ts';
import { WORKS_MACHINE } from '../placeables/works-machine.ts';
import { YARD_STOCK, type YardStockForm } from '../placeables/yard-stock.ts';
import { placeSalvageLoot } from './salvage-loot.ts';

/** Clear cells round every group: a doorway (52), so a hunter can always walk round one. */
const GAP = CELL_SCALE.doorway;
/** Cells between two pieces of one group. Too little for any body, so a group reads and plays as one obstacle. */
const TOUCH = 0.12;
/** The share of the ground that pieces cover by default. */
const DEFAULT_DENSITY = 0.2;
/** The same share where a depot or plant already stands. */
const SPARE_DENSITY = 0.12;
/** Most groups one pass places, and sites it tries for each it still wants. */
const MOST = 40, TRIES = 14;

/** Pieces a group starts with at most, where a longer one would be laid out the same again. */
const LONGEST: Partial<Record<Group, number>> = { forklift: 2, spare: 2, pipes: 4 };

const STOCKS = ['freight', 'works'] as const;
/** What is laid out: a depot's goods and its lifting gear, or a plant's pipe, cable and spare machinery. */
export type LaydownStock = typeof STOCKS[number];
type Group = 'pallets' | 'crates' | 'forklift' | 'pipes' | 'reels' | 'spare' | 'debris';
/** Each stock's groups by weight. `once` groups stand at most once a yard. */
const GROUPS: Readonly<Record<LaydownStock, readonly { group: Group; weight: number; once?: true }[]>> = {
  freight: [{ group: 'pallets', weight: 4 }, { group: 'crates', weight: 2 }, { group: 'forklift', weight: 3, once: true }, { group: 'debris', weight: 2 }],
  works: [{ group: 'pipes', weight: 4 }, { group: 'reels', weight: 3 }, { group: 'spare', weight: 1.5 }, { group: 'debris', weight: 2 }],
};

/** A piece in its group's own frame, in cells: `u` along the row and `v` across it, from the row's middle. */
interface Piece { u: number; v: number; place(centre: Cell, angle: number, label: string): RegionElement }

/** The group's pieces with `count` in its row. Rows sit a little out of true, as goods left for years do. */
function pieces(group: Group, count: number, size: number, random: RegionRandom): Piece[] {
  const stock = (form: YardStockForm, u: number, v: number, slew = 0.16): Piece => {
    const variant = random.int(0, 2), turn = (random.next() - 0.5) * slew;
    return { u, v, place: (centre, angle, label) => posed(expectPlaced(YARD_STOCK.build({ form, variant, direction: 'E' }, size)), label, centre, angle + turn) };
  };
  const heap = (u: number, v: number): Piece => {
    const variant = random.int(0, 2), turn = random.next() * Math.PI, scale = 0.7 + random.next() * 0.3;
    return { u, v, place: (centre, _, label) => salvageAt(label, 'heap', variant, centre, turn, scale * size) };
  };
  const row = (pitch: number, make: (u: number) => Piece) => Array.from({ length: count }, (_, i) => make((i - (count - 1) / 2) * pitch));
  const end = (pitch: number) => (count * pitch) / 2 + 0.55;
  // Something has spilled off the end of about half the rows.
  const spill = (pitch: number) => count > 1 && random.next() < 0.5 ? [heap(end(pitch), (random.next() - 0.5) * 0.5)] : [];
  switch (group) {
    case 'pallets': {
      const front = row(1 + TOUCH, u => stock('pallets', u, 0));
      // A second rank stands behind part of a long row, so a stack is not always one line.
      const behind = count > 2 ? front.slice(0, random.int(1, count - 1)).map(p => stock('pallets', p.u, 1 + TOUCH)) : [];
      return [...front, ...behind, ...spill(1 + TOUCH)];
    }
    case 'crates': return [...row(2 + TOUCH, u => {
      const turn = (random.next() - 0.5) * 0.1;
      return { u, v: 0, place: (centre, angle, label) => posed(expectPlaced(COVER_PIECE.build({ piece: 'container', turned: false, length: 1, offset: 0.5 }, size)), label, centre, angle + turn) };
    }), ...spill(2 + TOUCH)];
    // It died with its forks at the stack it was moving.
    case 'forklift': return [stock('forklift', -0.6, 0, 0.1), ...count > 1 ? [stock('pallets', 1.5, 0)] : []];
    case 'pipes': return [stock('pipes', 0, 0, 0.06), ...count > 1 ? [stock('pipes', random.next() - 0.5, 1 + TOUCH, 0.06)] : [], ...count > 3 ? [stock('pipes', random.next() - 0.5, 2 * (1 + TOUCH), 0.06)] : [], ...count > 2 ? [heap(2.6, 0.3)] : []];
    case 'reels': return row(1.75 + TOUCH, u => stock('reel', u, (random.next() - 0.5) * 0.4));
    case 'spare': {
      const form = random.next() < 0.5 ? 'press' : 'hall', w = Math.min(count, 2) + 1;
      return [{ u: 0, v: 0, place: (centre, angle, label) => posed(expectPlaced(WORKS_MACHINE.build({ w, h: 2, form,
        appearance: { material: 'oxidizedMetal', wear: 'weathered' }, bedAppearance: { material: 'slateShadow', wear: 'weathered' } }, size)), label, centre, angle) },
      heap(w / 2 + 0.55, (random.next() - 0.5) * 0.8)];
    }
    case 'debris': {
      // A pile, not a line: smaller heaps bunch against one side of a big one.
      const variant = random.int(0, 2), turn = random.next() * Math.PI, from = random.next() * Math.PI * 2;
      const core: Piece = { u: 0, v: 0, place: (centre, _, label) => count > 1 ? salvageAt(label, 'large-heap', variant, centre, turn, 0.85 * size)
        : salvageAt(label, 'heap', variant, centre, turn, size) };
      return [core, ...Array.from({ length: count - 1 }, (_, i) => {
        const bearing = from + i * 0.85 + (random.next() - 0.5) * 0.4, reach = 0.8 + random.next() * 0.45;
        return heap(cos(bearing) * reach, sin(bearing) * reach);
      })];
    }
  }
}

/** The shapes that share no area with an earlier one: what a group claims, since a stack's goods lie on its pallet. */
const apart = (shapes: readonly Shape[]) => shapes.reduce<Shape[]>((kept, s) => kept.some(k => shapesShareArea(k, s)) ? kept : [...kept, s], []);

/**
 * Lay stock out over `canvas`'s open ground, in groups that keep `GAP` clear cells from each other and from whatever
 * already stands. Groups by an edge line up along it, hinted edges first, and the rest line up with the yard's own
 * run. A group too long for its place is tried shorter. The canvas proves the portal promise as it takes them.
 * Returns the groups it committed, by kind; on a staged canvas the cord may still refuse some.
 */
function layGroups(brief: RegionBrief, canvas: SitingCanvas, stock: LaydownStock, density: number,
  within: (cell: Cell) => boolean = () => true): Partial<Record<Group, number>> {
  const random = rng(brief.seed, `${brief.id}:laydown`), size = brief.cellSize;
  const cells = canvas.fill.cells.filter(within).sort(compareCells), placed: Partial<Record<Group, number>> = {};
  if (!cells.length || density <= 0) return placed;
  // A second pass over the same canvas numbers its groups after the first's highest, since the cord may have refused one
  // between, and counts the first's `once` groups.
  const before = canvas.elements.filter(e => e.label.startsWith('laydown-')).map(e => e.label.split('-'));
  const earlier = Math.max(0, ...before.map(([, , number]) => Number(number))), stood = new Set(before.map(([, group]) => group));
  const near = new Set(portalMargin(brief, 1).map(cellKey)), hinted = new Set(hintedCells(brief).map(cellKey));
  const inward = (c: Cell) => [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }].filter(d => !canvas.fill.has(c.x - d.x, c.y - d.y));
  const sites = random.shuffle(cells.filter(c => !near.has(cellKey(c)))).map(cell => ({ cell, edges: inward(cell) }));
  // Hinted edges first, then other edges and open ground as they were shuffled.
  sites.sort((a, b) => Number(hinted.has(cellKey(b.cell))) - Number(hinted.has(cellKey(a.cell))));
  const xs = cells.map(c => c.x), ys = cells.map(c => c.y);
  const run = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : Math.PI / 2;
  const target = density * cells.length * size * size, area = (element: RegionElement) => element.template.w * element.template.h;
  let covered = 0, groups = 0, tries = 0;
  // A short row alone in the open reads as litter, so a row there is whole, and one by an edge has company. Ground
  // that takes no such group gets a second look for a single piece.
  for (const single of [false, true]) for (const { cell, edges } of single && groups ? [] : sites) {
    if (covered >= target || groups >= MOST || tries >= TRIES * (groups + 6) * (single ? 2 : 1)) break;
    // A cheap test first: no group fits round a cell that is already within the gap of something.
    const middle = { kind: 'rect' as const, x: (cell.x + 0.4) * size, y: (cell.y + 0.4) * size, w: 0.2 * size, h: 0.2 * size };
    if (!canvas.fits(middle) || !canvas.spaced(middle, GAP * size)) continue;
    tries++;
    const choices = GROUPS[stock].filter(g => !g.once || !placed[g.group] && !stood.has(g.group));
    let roll = random.next() * choices.reduce((sum, g) => sum + g.weight, 0);
    const group = (choices.find(g => (roll -= g.weight) < 0) ?? choices[0]!).group;
    const edge = edges.length ? edges[random.int(0, edges.length - 1)]! : null;
    // Along the edge or the yard, a little out of true; now and then well askew, where something hit it.
    const angle = (edge ? atan2(edge.y, edge.x) - Math.PI / 2 : run) + (random.next() - 0.5) * (random.next() < 0.2 ? 0.9 : 0.14);
    // A forklift, a machine or a bundle of pipes is enough by itself.
    const least = single || group === 'forklift' || group === 'spare' || group === 'pipes' ? 1 : edge ? 2 : 3;
    for (let count = Math.min(random.int(3, 5), LONGEST[group] ?? 5); count >= least; count--) {
      const at = (p: Piece) => ({ x: (cell.x + 0.5 + p.u * cos(angle) - p.v * sin(angle)) * size, y: (cell.y + 0.5 + p.u * sin(angle) + p.v * cos(angle)) * size });
      const elements = pieces(group, count, size, random).map((p, i) => p.place(at(p), angle, `laydown-${group}-${earlier + groups + 1}-${i + 1}`));
      if (edge) {
        // Back the whole group onto the edge, whatever its lean.
        const boxes = elements.flatMap(e => elementShapes(e)).map(bounds);
        const back = edge.x ? edge.x > 0 ? cell.x * size - Math.min(...boxes.map(b => b.x)) : (cell.x + 1) * size - Math.max(...boxes.map(b => b.x + b.w))
          : edge.y > 0 ? cell.y * size - Math.min(...boxes.map(b => b.y)) : (cell.y + 1) * size - Math.max(...boxes.map(b => b.y + b.h));
        const shift = back + (edge.x + edge.y) * 0.08 * size;
        for (const element of elements) if (edge.x) element.x += shift; else element.y += shift;
      }
      const shapes = elements.flatMap(e => elementShapes(e));
      if (!shapes.every(shape => canvas.fits(shape) && canvas.spaced(shape, GAP * size))) continue;
      if (!canvas.commit({ elements, areas: apart(shapes), extents: shapes })) continue;
      covered += elements.reduce((sum, e) => sum + area(e), 0);
      groups++;
      placed[group] = (placed[group] ?? 0) + 1;
      break;
    }
  }
  return placed;
}

/**
 * Stock on the ground a depot or plant leaves open, or the part of it `within` takes, proved once against its live
 * cord. Returns the groups that stood.
 */
export function stockSpareGround(brief: RegionBrief, cord: ProspectiveParcels, stock: LaydownStock,
  { within, density = SPARE_DENSITY }: { within?: (cell: Cell) => boolean; density?: number } = {}): number {
  const stage = cord.stage();
  layGroups(brief, stage.canvas, stock, density, within);
  return stage.flush().filter(Boolean).length;
}

/** Whether a depot's or plant's brief asks for laydown stock on the ground its own layout leaves. */
export function asksForLaydown(brief: RegionBrief): boolean {
  const value = brief.parameters?.spareGround;
  if (value !== undefined && value !== 'laydown') throw new Error(`spareGround must be laydown when given, not ${JSON.stringify(value)}.`);
  return value === 'laydown';
}

/**
 * The `laydown` region type (54.2): the yard a depot or a plant spreads its stock over. It suits ground too small or
 * too awkward for either, down to a few cells. Little is worth finding there. `stock` says whose yard it is.
 */
export function buildLaydown(brief: RegionBrief): BuiltRegion {
  const stock = brief.parameters?.stock ?? 'freight';
  if (!STOCKS.includes(stock as LaydownStock)) throw new Error(`Laydown stock must be ${STOCKS.join(' or ')}, not ${JSON.stringify(stock)}.`);
  return layWhole(brief, stock as LaydownStock, fraction(brief, 'Laydown', 'density', DEFAULT_DENSITY));
}

/** What a depot or plant makes of a lot its own layout can't use: a laydown yard where asked for, or nothing. */
export function unusedLot(brief: RegionBrief, stock: LaydownStock): BuiltRegion {
  // The brief's `density` is the parent's own, so it says nothing about the stock.
  return asksForLaydown(brief) ? layLot(brief, stock) : unfilledRegion(brief);
}

/** A whole lot of stock at the usual density. */
export const layLot = (brief: RegionBrief, stock: LaydownStock): BuiltRegion => layWhole(brief, stock, DEFAULT_DENSITY);

function layWhole(brief: RegionBrief, stock: LaydownStock, density: number): BuiltRegion {
  if (!createFillMask(brief).cells.length) return unfilledRegion(brief);
  const canvas = liveCord(brief, 'Laydown'), groups = layGroups(brief, canvas, stock, density);
  const elements = [...canvas.elements];
  if (!elements.length) return unfilledRegion(brief);
  return attestPortalConnectivity(builtRegion(brief, elements, placeSalvageLoot(brief, elements), [], groups));
}
