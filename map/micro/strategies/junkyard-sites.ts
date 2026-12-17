import { hypot } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import { capsule, elementShapes, findRegionRoute } from '../geometry.ts';
import type { CellBox } from '../hints.ts';
import { HOUSE } from '../placeables/house.ts';
import { demandShapes, expectPlaced, placedElements } from '../placeables/placeable.ts';
import { SCRAP_CRANE } from '../placeables/scrap-crane.ts';
import { rng } from '../random.ts';
import { hunterClearance, portalStands } from '../portals.ts';
import type { Side } from '../port-terms.ts';
import type { ProspectiveParcels } from '../prospective-parcels.ts';
import type { RegionBrief } from '../types.ts';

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

/** Protect the approach to the office as well as the public through route. */
export function siteOffice(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const size = brief.cellSize, radius = hunterClearance(size);
  const stands = portalStands(brief).flatMap(s => s.points);
  if (!stands.length) return;
  const office = (door: Side) => expectPlaced(HOUSE.build({
    w: 4, h: 3, door, spaces: 1, seed: brief.seed,
    appearance: {
      wallMaterial: 'oxidizedMetal', floorMaterial: 'concrete', roofPaint: 'oldAdvertBlue',
      roofRim: 'dirtyCream', interiorTrim: 'sodiumAmber',
      roofSign: { design: 'office', color: 'structuralVoid', backing: 'sodiumAmber',
        stripe: 'dirtyCream', dx: .5 * size, dy: .4 * size, w: 3 * size, h: .8 * size },
    },
  }, size));
  const plans = new Map<Side, ReturnType<typeof office>>();
  const blockers = yard.elements.flatMap(e => elementShapes(e));
  let attempts = 0;
  const sides = rng(brief.seed, 'yard-office').shuffle<Side>(['S', 'N', 'E', 'W']);
  for (const arm of arms) for (const { x, y, side } of sites(arm, 4, 3, sides)) {
    const body = rect(x * size, y * size, 4 * size, 3 * size);
    if (!yard.fits(body) || !yard.spaced(body)) continue;
    if (!plans.has(side)) plans.set(side, office(side));
    const plan = plans.get(side)!;
    const step = plan.demand.clear[0]!;
    const target = { x: (x + step.x + step.w / 2) * size, y: (y + step.y + step.h / 2) * size };
    const distance = (p: typeof target) => hypot(p.x - target.x, p.y - target.y);
    const start = stands.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    if (++attempts > 6) return;
    const route = findRegionRoute(yard.access, [...blockers, body], start, target, radius);
    if (!route) continue;
    const access = route.slice(1).flatMap((p, i) => capsule(route[i]!, p, radius));
    // Inset the landing at the wall to allow contact with its own jambs.
    const pad = size * .01;
    access.push(rect((x + step.x) * size + pad, (y + step.y) * size + pad,
      step.w * size - 2 * pad, step.h * size - 2 * pad));
    if (yard.commit({ elements: placedElements(plan, 'yard-office', x, y, size), access })) return;
  }
}

export function siteCrane(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const size = brief.cellSize;
  const sides = rng(brief.seed, 'yard-crane').shuffle<Side>(['S', 'N', 'E', 'W']);
  for (const arm of arms) for (const { x, y, side } of sites(arm, 2, 2, sides)) {
    const crane = expectPlaced(SCRAP_CRANE.build({ direction: side }, size));
    const [base, ...access] = demandShapes(crane.demand, x, y, size);
    if (!yard.fits(base!) || !yard.spaced(base!) || !access.every(shape => yard.fill.contains(shape))) continue;
    const elements = placedElements(crane, 'yard-crane', x, y, size);
    if (yard.commit({ elements, access })) return;
  }
}
