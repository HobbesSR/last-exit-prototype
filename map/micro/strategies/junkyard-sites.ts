import { hypot } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import { JUNKYARD_OFFICE_MARKS } from '../building/wear-geometry.ts';
import {
  capsule, elementShapes, findRegionRoute, type CellBox, demandShapes, expectPlaced, placedElements, rng,
  hunterClearance, portalStands, type Side, type ProspectiveParcels, type RegionBrief,
} from '../sdk.ts';
import { classAppearance } from '../building/appearance.ts';
import { FURNITURE_PIECES, FURNITURE_VARIANTS, furnitureAt } from '../placeables/furniture.ts';
import { HOUSE } from '../placeables/house.ts';
import { SCRAP_CRANE } from '../placeables/scrap-crane.ts';

/** Try the middle and ends with a seeded choice of inward-facing sides. */
function* sites(box: CellBox, w: number, h: number, sides: Side[]) {
  if (box.w < w || box.h < h) return;
  for (const side of sides) {
    const alongX = side === 'S' || side === 'N';
    const span = alongX ? box.w - w : box.h - h;
    for (const offset of new Set([Math.floor(span / 2), 0, span])) {
      yield {
        x: box.x + (alongX ? offset : side === 'E' ? 0 : box.w - w),
        y: box.y + (alongX ? side === 'S' ? 0 : box.h - h : offset),
        side,
      };
    }
  }
}

/** Prefer a gatehouse beside a wide portal, looking into its approach.
 * The side of a smaller working arm is a fallback when the gate is busy. */
export function siteOffice(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const size = brief.cellSize, radius = hunterClearance(size);
  const gates = portalStands(brief).filter(g => g.points.length).sort((a, b) => b.portal.length - a.portal.length);
  const stands = gates.flatMap(g => g.points);
  if (!stands.length) return;
  const seed = Math.floor(rng(brief.seed, `${brief.id}:yard-office-plan`).next() * 2 ** 31);
  const office = (door: Side) => expectPlaced(HOUSE.build({
    w: 4, h: 3, door, spaces: 1, seed,
    appearance: classAppearance(brief, 'office', JUNKYARD_OFFICE_MARKS),
  }, size));
  const blockers = yard.elements.flatMap(e => elementShapes(e));
  const plans = new Map<Side, ReturnType<typeof office>>();
  const sides = rng(brief.seed, 'yard-office').shuffle<Side>(['S', 'N', 'E', 'W']);
  const candidates = [];
  for (const { portal: p, inward } of gates) {
    for (const setback of [2, 3]) {
      if (p.axis === 'h') {
        const y = p.y + inward.y * setback - (inward.y < 0 ? 3 : 0);
        candidates.push({ x: p.x - 5, y, side: 'E' as const }, { x: p.x + p.length + 1, y, side: 'W' as const });
      } else {
        const x = p.x + inward.x * setback - (inward.x < 0 ? 4 : 0);
        candidates.push({ x, y: p.y - 4, side: 'S' as const }, { x, y: p.y + p.length + 1, side: 'N' as const });
      }
    }
  }
  const fallback = arms.flatMap(arm => [...sites(arm, 4, 3, sides)]);
  const distance = ({ x, y }: { x: number; y: number }) =>
    Math.min(...stands.map(p => hypot(p.x - (x + 2) * size, p.y - (y + 1.5) * size)));
  candidates.push(...fallback.sort((a, b) => distance(a) - distance(b)));
  let attempts = 0;
  for (const { x, y, side } of candidates) {
    const body = rect(x * size, y * size, 4 * size, 3 * size);
    if (!yard.fits(body) || !yard.spaced(body)) continue;
    if (!plans.has(side)) plans.set(side, office(side));
    const plan = plans.get(side)!;
    const step = plan.demand.clear[0]!;
    const target = { x: (x + step.x + step.w / 2) * size, y: (y + step.y + step.h / 2) * size };
    const front = rect((x + (side === 'E' ? 4 : side === 'W' ? -2 : 0)) * size,
      (y + (side === 'S' ? 3 : side === 'N' ? -2 : 0)) * size,
      (side === 'E' || side === 'W' ? 2 : 4) * size, (side === 'E' || side === 'W' ? 3 : 2) * size);
    if (!yard.access.contains(front)) continue;
    const toDoor = (p: typeof target) => hypot(p.x - target.x, p.y - target.y);
    const start = stands.reduce((a, b) => toDoor(a) <= toDoor(b) ? a : b);
    if (++attempts > 6) return;
    const route = findRegionRoute(yard.access, [...blockers, body], start, target, radius);
    if (!route) continue;
    const access = route.slice(1).flatMap((p, i) => capsule(route[i]!, p, radius));
    access.push(front);
    const elements = placedElements(plan, 'yard-office', x, y, size);
    if (brief.parameters?.regionYards === 'on') {
      // Set the weigh clerk's desk against the short wall farther from the door.
      // The full middle of the room stays clear for a hunter to turn in.
      const west = target.x >= (x + 2) * size;
      const { long, deep } = FURNITURE_PIECES.desk;
      const left = x + (west ? 0.4 : 4 - deep - 0.4);
      elements.push(furnitureAt('yard-desk', 'desk', seed % FURNITURE_VARIANTS, west ? 'E' : 'W',
        Math.round(left * size), Math.round((y + (3 - long) / 2) * size), size));
    }
    // The office already claims the desk's floor.
    if (yard.commit({ elements, areas: [body], access })) return;
  }
}

export function siteCrane(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const size = brief.cellSize, radius = hunterClearance(size);
  const stands = portalStands(brief).flatMap(s => s.points);
  if (!stands.length) return;
  const blockers = yard.elements.flatMap(e => elementShapes(e));
  let attempts = 0;
  const sides = rng(brief.seed, 'yard-crane').shuffle<Side>(['S', 'N', 'E', 'W']);
  for (const arm of arms) for (const { x, y, side } of sites(arm, 2, 2, sides)) {
    const crane = expectPlaced(SCRAP_CRANE.build({ direction: side }, size));
    const [base, ...access] = demandShapes(crane.demand, x, y, size);
    if (!yard.fits(base!) || !yard.spaced(base!) || !access.every(shape => yard.fill.contains(shape))) continue;
    const clear = crane.demand.clear[0]!;
    const target = { x: (x + clear.x + clear.w / 2) * size, y: (y + clear.y + clear.h / 2) * size };
    const distance = (p: typeof target) => hypot(p.x - target.x, p.y - target.y);
    const start = stands.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    if (++attempts > 6) return;
    const route = findRegionRoute(yard.access, [...blockers, base!], start, target, radius);
    if (!route) continue;
    access.push(...route.slice(1).flatMap((p, i) => capsule(route[i]!, p, radius)));
    const elements = placedElements(crane, 'yard-crane', x, y, size);
    if (yard.commit({ elements, access })) return;
  }
}
