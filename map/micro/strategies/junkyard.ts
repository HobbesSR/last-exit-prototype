import { hypot } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import { cellKey } from '../../kernel/cell.ts';
import { largestRectangle } from '../bays.ts';
import { SCATTER_CORD_BUDGET } from '../cord-witness.ts';
import { executeDelegation, flattenDelegationResult, type ExecutionContext, type ExecutionRegistry } from '../delegation-execute.ts';
import { capsule, createFillMask, elementShapes, findRegionRoute } from '../geometry.ts';
import { frontStarts, growFront, portalSetback } from '../growth.ts';
import { hintsOfStrength, type CellBox } from '../hints.ts';
import { rankParcelFits, type ParcelFit } from '../parcel-fit.ts';
import { expectPlaced, placedElements } from '../placeables/placeable.ts';
import { SALVAGE } from '../placeables/salvage.ts';
import { hunterClearance, portalStands } from '../portals.ts';
import { createProspectiveParcels, type ProspectiveParcels } from '../prospective-parcels.ts';
import { draw } from '../random.ts';
import { builtRegion } from '../result.ts';
import { createSketch, sketchBandShapes } from '../sketch.ts';
import { spareGround } from '../spare-ground.ts';
import type { BuiltRegion, Cell, RegionBrief } from '../types.ts';
import { latticeSlots } from './lattice.ts';
import { buildRefuse } from './refuse.ts';
import { placeSalvageLoot } from './salvage-loot.ts';
import { fraction, portalApproaches, unfilledRegion } from './scatter.ts';

const inside = (b: CellBox, c: Cell) =>
  c.x >= b.x && c.x < b.x + b.w && c.y >= b.y && c.y < b.y + b.h;

const NEIGHBORS: ParcelFit[] = [
  { type: 'refuse', minimum: [3, 4], preferred: [5, 8] },
  { type: 'junkyard', minimum: [7, 12], preferred: [12, 18] },
];

/** A two-cell service drive through the main sorting floor. On a deep lot
 * the two ends are offset so that banks on opposite sides can overlap. */
function drive(box: CellBox, alongX: boolean, size: number, flip: boolean) {
  const length = alongX ? box.w : box.h, depth = alongX ? box.h : box.w;
  const offset = depth < 7 ? 1 : Math.max(3, Math.floor(depth / 3));
  const near = flip ? depth - offset : offset, far = depth < 7 ? near : depth - near;
  const point = (u: number, v: number) => ({
    x: (box.x + (alongX ? u : v)) * size, y: (box.y + (alongX ? v : u)) * size,
  });
  const sketch = createSketch([{ kind: 'band', purpose: 'keep-clear', width: 2 * size,
    points: [point(1, near), point(length / 3, near), point(2 * length / 3, far), point(length - 1, far)] }]);
  return sketch.primitives.flatMap(p => p.kind === 'band' ? sketchBandShapes(p) : []);
}

/** One open sorting bay. As in Park's pocket, protect a hunter route into
 * the interior before growing the other fronts. The mouth faces the drive. */
function sortingBay(brief: RegionBrief, yard: ProspectiveParcels, box: CellBox, alongX: boolean) {
  const size = brief.cellSize, depth = alongX ? box.h : box.w, length = alongX ? box.w : box.h;
  if (depth < 11 || length < 14) return false;
  const stands = portalStands(brief).flatMap(s => s.points);
  if (!stands.length) return false;
  for (const offset of [2, length - 9]) for (const flip of [false, true]) {
    const cell = (u: number, v: number) => {
      const along = offset + u, across = flip ? depth - 1 - v : v;
      return { x: box.x + (alongX ? along : across), y: box.y + (alongX ? across : along) };
    };
    const start = cell(0, flip ? 4 : 0);
    const envelope = rect(start.x * size, start.y * size, (alongX ? 7 : 5) * size, (alongX ? 5 : 7) * size);
    if (!yard.fits(envelope)) continue;
    const row = (u: number, v: number) => {
      const c = cell(u, v);
      const corner = !v && (u === 0 || u === 6);
      const built = expectPlaced(SALVAGE.build({ piece: corner ? 'heap' : 'bank',
        variant: v ? 0 : 1, turned: v ? alongX : !alongX }, size));
      return placedElements(built, `bay-${u}-${v}`, c.x, c.y, size);
    };
    const elements = Array.from({ length: 7 }, (_, u) => row(u, 0)).flat();
    for (let v = 1; v < 5; v++) elements.push(...row(0, v), ...row(6, v));
    const centre = cell(3, 2);
    const target = { x: (centre.x + .5) * size, y: (centre.y + .5) * size };
    const distance = (p: Cell) => hypot(p.x - target.x, p.y - target.y);
    const root = stands.reduce((a, b) => distance(a) < distance(b) ? a : b);
    const radius = hunterClearance(size);
    const path = findRegionRoute(yard.access, elements.flatMap(e => elementShapes(e)), root, target, radius);
    if (!path) continue;
    const access = path.slice(1).flatMap((p, i) => capsule(path[i]!, p, radius));
    if (yard.commit({ elements, areas: [envelope], extents: [envelope], access })) return true;
  }
  return false;
}

/** Start at actual fill edges, with strong frontage first. Keep sorting
 * banks parallel and leave cross-cuts between their roots. */
function sortBanks(brief: RegionBrief, yard: ProspectiveParcels, box: CellBox, alongX: boolean) {
  const size = brief.cellSize, near = portalSetback(brief, 1);
  const depth = alongX ? box.h : box.w;
  const roots: Cell[] = [];
  const admit = (c: Cell) => inside(box, c) && !near.has(cellKey(c))
    && yard.fits(rect(c.x * size, c.y * size, size, size))
    && yard.spaced(rect(c.x * size, c.y * size, size, size));
  const starts = frontStarts(hintsOfStrength(brief, 'strong'), yard.fill)
    .filter(s => inside(box, s.cell) && (alongX ? s.inward.y : s.inward.x))
    .sort((a, b) => Number(b.hinted) - Number(a.hinted)
      || draw(brief.seed, a.cell.x, a.cell.y, 32) - draw(brief.seed, b.cell.x, b.cell.y, 32));
  for (const { cell, inward } of starts) {
    if (roots.some(r => Math.abs(alongX ? r.x - cell.x : r.y - cell.y) < 4)) continue;
    const wanted = Math.round(depth * (0.55 + draw(brief.seed, cell.x, cell.y, 33) * 0.3));
    if (growFront(yard, cell, inward, { admit, depth: wanted, attempts: 0 }).reach < 2) continue;
    const front = growFront(yard, cell, inward, { admit, depth: wanted });
    if (!front.handle) continue;
    const variant = Math.floor(draw(brief.seed, cell.x, cell.y, 34) * 3);
    const block = expectPlaced(SALVAGE.build({ piece: 'bank', variant, turned: alongX }, size));
    const elements = front.cells.flatMap((c, i) =>
      placedElements(block, `bank-${roots.length}-${i}`, c.x, c.y, size));
    const populated = yard.populate(front.handle, { elements });
    if (!populated.ok || !yard.settle(front.handle, 'populated').ok)
      throw new Error(`Junkyard ${brief.id} could not settle its sorting bank.`);
    roots.push(cell);
  }
  return roots.length;
}

function stageScrap(brief: RegionBrief, yard: ProspectiveParcels) {
  const size = brief.cellSize, density = fraction(brief, 'Junkyard', 'density', 0.8);
  const slots = latticeSlots(brief, yard.fill, 5, { x: 35, y: 36 });
  for (const { x, y } of slots) {
    if (draw(brief.seed, x, y, 37) >= density) continue;
    const tall = draw(brief.seed, x, y, 38) < 0.3;
    const piece = tall ? 'tall' : 'large-heap';
    const block = expectPlaced(SALVAGE.build({ piece, variant: Math.floor(draw(brief.seed, x, y, 39) * 3),
      turned: draw(brief.seed, x, y, 40) < 0.5 }, size));
    const span = block.demand.body.w;
    for (const c of [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }]) {
      const footprint = rect(c.x * size, c.y * size, span * size, span * size);
      if (!yard.fits(footprint) || !yard.spaced(footprint)) continue;
      const elements = placedElements(block, `sorted-${piece}-${x}-${y}`, c.x, c.y, size);
      if (yard.commit({ elements })) break;
    }
  }
}

/** Split off side lobes only after the service lane and sorting banks are
 * established. Reuse the same live cord for the retained and new portals. */
function handOffLobes(brief: RegionBrief, yard: ProspectiveParcels, box: CellBox) {
  const reserved = portalSetback(brief, 1);
  for (const c of yard.fill.cells) if (inside(box, c)) reserved.add(cellKey(c));
  let accepted = 0, probes = 0;
  for (const parcel of spareGround(yard.fill.cells, reserved, 3)) {
    const [choice] = rankParcelFits(parcel.box, NEIGHBORS);
    if (!choice) continue;
    const { x, y, w, h } = parcel.box;
    const offer = { type: choice.type, key: `side-${x}-${y}-${w}-${h}`,
      cells: parcel.cells.filter(c => inside(parcel.box, c)) };
    const tried = yard.probeHandoff([offer], { externalPortals: 'retained' });
    if (tried.ok && yard.acceptHandoff(tried.proposal).ok) accepted++;
    if (++probes === 4) break;
  }
  // Also dress ground left over when a side lot has no safe handoff.
  stageScrap(brief, yard);
  if (accepted && !yard.executeHandoffs().ok) throw new Error(`Junkyard ${brief.id} lost its verified handoff.`);
}

function buildSortingFloor(brief: RegionBrief, context: ExecutionContext): BuiltRegion {
  const mask = createFillMask(brief);
  if (!mask.cells.length) return unfilledRegion(brief);
  const box = largestRectangle(mask, 4, 9);
  // Wholesale routing stays in this owner. No synthetic crossing or depth
  // charge for handing the unchanged brief to the terminal Refuse strategy.
  if (!box) return buildRefuse(brief);
  const alongX = box.w > box.h || (box.w === box.h && draw(brief.seed, box.x, box.y, 30) < 0.5);
  const lane = drive(box, alongX, brief.cellSize, draw(brief.seed, box.x, box.y, 31) < 0.5);
  const created = createProspectiveParcels(brief, { handoff: context, budget: SCATTER_CORD_BUDGET,
    fixedAccess: [...portalApproaches(brief, 'Junkyard'), ...lane] });
  if (!created.ok) throw new Error(`Junkyard ${brief.id} cannot reserve its service lane (${created.reason}).`);
  const yard = created.coordinator;
  const bay = sortingBay(brief, yard, box, alongX);
  if (!sortBanks(brief, yard, box, alongX) && !bay) return buildRefuse(brief);
  handOffLobes(brief, yard, box);
  const retained = context.brief, elements = [...yard.elements];
  return builtRegion(retained, elements, placeSalvageLoot(retained, elements));
}

export const JUNKYARD_REGISTRY: ExecutionRegistry = Object.freeze({
  junkyard: { version: 'sorting-floor-1', build: buildSortingFloor },
  refuse: { version: 'refuse-1', build: buildRefuse },
});

export function buildJunkyard(brief: RegionBrief): BuiltRegion {
  // Chain saves reconstruct the supplied layout brief, before canonicalization.
  const result = flattenDelegationResult(executeDelegation(brief, JUNKYARD_REGISTRY));
  return { ...result, brief };
}
