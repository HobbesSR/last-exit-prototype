import { cos, sin } from '../../../shared/math.ts';
import { rect } from '../../../shared/shape.ts';
import {
  capsule, elementShapes, findRegionRoute, shapesShareArea, hintStrength, ownedOf, stretchesOf,
  type CellBox, perimeterRuns, perimeterWalls, reachPerimeter, demandShapes, expectPlaced,
  placedElements, hunterClearance, portalStands, type ProspectiveParcels, draw, rng,
  type RegionBrief, type RegionRandom, type SitingCanvas, type AddressedArea, largestRectangle, portalApproaches,
} from '../sdk.ts';
import { CAR_FORMS, CAR_PAINTS, DERELICT_CAR } from '../placeables/derelict-car.ts';
import { salvageAt } from '../placeables/salvage.ts';

/** Portals are the designed gates. Leave a second way through a long
 * stretch of mesh with a short, displaced panel at the torn end. */
export function fenceYard(brief: RegionBrief, yard: ProspectiveParcels) {
  const size = brief.cellSize, owned = ownedOf(brief);
  const runs = perimeterRuns(brief, 'unguaranteed');
  const priority = (run: typeof runs[number]) => hintStrength(run) === 'strong' ? 1 : 0;
  runs.sort((a, b) => priority(b) - priority(a));
  const panels = [];
  for (const run of runs) {
    if (run.length < 8) {
      panels.push(run);
      continue;
    }
    const offset = 2 + Math.floor(draw(brief.seed, run.x, run.y, 112) * (run.length - 6));
    const horizontal = run.axis === 'h';
    const { cell, inward } = stretchesOf(run, owned)[offset + 1]!;
    const gap = rect((cell.x + Math.min(0, inward.x)) * size, (cell.y + Math.min(0, inward.y)) * size,
      2 * size, 2 * size);
    const from = (n: number, length: number) => ({ axis: run.axis, length,
      x: run.x + (horizontal ? n : 0), y: run.y + (horizontal ? 0 : n) });
    const torn = perimeterWalls(brief, { runs: [from(offset, 1)], kind: 'chain-link',
      thickness: .125, inset: .68, label: 'torn-panel' });
    const passage = rect(gap.x + .01, gap.y + .01, 2 * size - .02, 2 * size - .02);
    if (!yard.commit({ elements: torn.elements, areas: torn.shapes, extents: torn.shapes, access: [passage] })) {
      panels.push(run);
      continue;
    }
    panels.push(from(0, offset), from(offset + 3, run.length - offset - 3));
  }
  const avoid = [...portalApproaches(brief, 'Junkyard'), ...yard.elements.flatMap(e => elementShapes(e))];
  reachPerimeter(yard, brief, { runs: panels, kind: 'chain-link', thickness: .125, minLength: 2,
    label: 'yard-fence', avoid });
}

/** The rear of a stripped car still has to be approachable. Keep the
 * standing patch and its route clear of subsequent heaps and banks. */
export function siteCars(brief: RegionBrief, yard: ProspectiveParcels, arms: CellBox[]) {
  const size = brief.cellSize, radius = hunterClearance(size);
  const stands = portalStands(brief).flatMap(g => g.points);
  if (!stands.length) return;
  const random = rng(brief.seed, brief.id + ':cars');
  const sites = random.shuffle(yard.fill.cells.filter(c => arms.some(a =>
    c.x >= a.x && c.x < a.x + a.w - 1 && c.y >= a.y && c.y < a.y + a.h - 1)));
  const count = Math.min(4, Math.ceil(sites.length / 260));
  let kept = 0, attempts = 0;
  for (const { x, y } of sites.slice(0, 60)) {
    const direction = random.shuffle(['E', 'S', 'W', 'N'] as const)[0]!;
    const car = expectPlaced(DERELICT_CAR.build({ direction, table: 'common',
      form: random.shuffle(CAR_FORMS)[0]!, paint: random.int(0, CAR_PAINTS.length - 1) }, size));
    const [body, rear] = demandShapes(car.demand, x, y, size);
    if (!yard.fits(body!) || !yard.spaced(body!) || !yard.fill.contains(rear!) || !yard.spaced(rear!)) continue;
    const patch = car.demand.clear[0]!;
    // A hunter needs more than the half-cell at the centre of the standing patch.
    const target = {
      x: (x + patch.x + (direction === 'E' ? 0 : direction === 'W' ? 1 : patch.w / 2)) * size,
      y: (y + patch.y + (direction === 'S' ? 0 : direction === 'N' ? 1 : patch.h / 2)) * size,
    };
    const distanceSquared = (p: typeof target) => {
      const dx = p.x - target.x, dy = p.y - target.y;
      return dx * dx + dy * dy;
    };
    const start = stands.reduce((a, b) => distanceSquared(a) <= distanceSquared(b) ? a : b);
    if (++attempts > count * 3) break;
    const blockers = yard.elements.flatMap(e => elementShapes(e));
    const elements = placedElements(car, 'yard-car-' + kept, x, y, size);
    const path = findRegionRoute(yard.access, [...blockers, ...elements.flatMap(e => elementShapes(e))], start, target, radius);
    if (!path) continue;
    const access = path.slice(1).flatMap((p, i) => capsule(path[i]!, p, radius));
    access.push(rear!);
    if (yard.commit({ elements, access }) && ++kept >= count) break;
  }
}

/** Give an opaque stack a skirt of individually shootable-over lobes.
 * Separate convex bodies also keep the tall silhouette honest in fog. */
export function siteMounds(brief: RegionBrief, yard: ProspectiveParcels) {
  const size = brief.cellSize, random = rng(brief.seed, brief.id + ':mounds');
  const count = Math.min(5, Math.ceil(yard.fill.cells.length / 220));
  let kept = 0;
  for (const { x, y } of random.shuffle(yard.fill.cells).slice(0, 90)) {
    const area = rect(x * size, y * size, 4.5 * size, 4.5 * size);
    if (!yard.fits(area) || !yard.spaced(area)) continue;
    const centre = { x: (x + 2.25) * size, y: (y + 2.25) * size };
    const stack = scrapStack(centre, size, random, 'mound-' + kept);
    if (stack.elements.length >= 4 && yard.commit(stack) && ++kept >= count) break;
  }
}

/** A broad gap between finished runs can take a stack and turning room.
 * Many portal paths can fan across an empty wing. Keep the drive clear,
 * then let flush prove a way around this last assembly as a whole. */
export function siteOffcuts(brief: RegionBrief, canvas: SitingCanvas & { addressed: AddressedArea }) {
  const { fill, addressed } = canvas, size = brief.cellSize;
  const box = largestRectangle({ cellSize: size, bounds: fill.bounds,
    has: (x, y) => fill.has(x, y) && !addressed.addressed(x, y) }, 9);
  if (!box) return;
  const random = rng(brief.seed, brief.id + ':offcuts');
  for (const v of [.5, .3, .7]) for (const u of [.5, .3, .7]) {
    const centre = { x: (box.x + box.w * u) * size, y: (box.y + box.h * v) * size };
    const stack = scrapStack(centre, size, random, 'offcuts');
    if (stack.elements.length < 4 || !stack.areas.every(shape => canvas.fits(shape))) continue;
    if (canvas.commit(stack)) return;
  }
}

function scrapStack(centre: { x: number; y: number }, size: number, random: RegionRandom, label: string) {
  const angle = random.next() * Math.PI;
  const elements = [salvageAt(label, 'tall', 2, centre, angle, 1.85 * size)];
  const areas = elementShapes(elements[0]!);
  // Approach from random bearings until the skirt hugs the stack.
  for (let i = 0; i < 14 && elements.length < 9; i++) {
    const a = angle + random.next() * Math.PI * 2;
    const span = (.58 + random.next() * .63) * size;
    const variant = random.int(0, 2);
    for (const d of [.9, 1.04, 1.18, 1.32, 1.46, 1.6]) {
      const at = { x: centre.x + cos(a) * d * size, y: centre.y + sin(a) * d * size };
      const heap = salvageAt(label + '-' + i, 'heap', variant, at, a, span);
      const shape = elementShapes(heap)[0]!;
      if (areas.some(p => shapesShareArea(p, shape))) continue;
      elements.push(heap);
      areas.push(shape);
      break;
    }
  }
  return { elements, areas, extents: areas };
}
