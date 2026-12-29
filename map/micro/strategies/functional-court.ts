import type { Box, CommercialMarkAppearance, SurfaceAppearance, WearMarkAppearance } from '../../../shared/types.ts';
import { rect } from '../../../shared/shape.ts';
import {
  createRegionMask, expectPlaced, largestRectangle, liveCord, placedElements, rng, ROUTED_PORTAL_LIMIT,
  type RegionBrief, type RegionElement,
} from '../sdk.ts';
import { clearLamp, moodLights, type MoodLamp } from '../mood.ts';
import { furnitureAt } from '../placeables/furniture.ts';
import { YARD_STOCK } from '../placeables/yard-stock.ts';
import { obstacle, searchedVehicle } from './roadside.ts';

/** Authored courts fit the bundled set pieces. Leave custom shapes and density to the lattice. */
function fittedCourt(brief: RegionBrief, height: 12 | 18) {
  if (brief.parameters?.regionYards !== 'on' || brief.parameters.density !== undefined ||
      brief.cells.length !== 12 * height || brief.portals.length > ROUTED_PORTAL_LIMIT) return;
  const court = largestRectangle(createRegionMask(brief), 12, height);
  if (!court || court.w !== 12 || court.h !== height) return;
  const { x, y } = court, size = brief.cellSize;
  const canvas = liveCord(brief, 'Cover');
  const stop = (label: string, u: number, v: number, w: number, h: number) => {
    const box = { x: x + u, y: y + v, w, h };
    const divider = obstacle(label, box, size, 'concrete-barrier', { material: 'dirtyCream', weathered: true });
    canvas.commit({ elements: [divider] });
  };
  return { canvas, stop, x, y, size };
}

/**
 * A clear charging lane between wheel stops, or a platform with left luggage.
 * Stagger the tall pieces across the approach so each has a low, exposed way past.
 */
export function stationPieces(brief: RegionBrief): readonly RegionElement[] | undefined {
  const court = fittedCourt(brief, 12);
  if (!court) return;
  const { canvas, stop, x, y, size } = court;
  const random = rng(brief.seed, `${brief.id}:station`);
  const flip = random.next() < 0.5;
  if (brief.type === 'charging') {
    const reel = expectPlaced(YARD_STOCK.build({ form: 'reel', variant: random.int(0, 2), direction: 'E' }, size));
    canvas.commit({ elements: placedElements(reel, 'charging-reel', x + 1.5, y + (flip ? 7.75 : 2.25), size) });
    const cabinet = { x: x + 8.75, y: y + (flip ? 2 : 8), w: 1.5, h: 2 };
    canvas.commit({ elements: [obstacle('charging-cabinet', cabinet, size, 'container',
      { material: 'storefrontTeal', weathered: true, focalRim: { side: 'W', color: 'electricTurquoise' } })] });
    stop('charging-north', flip ? 3.75 : 5, 2.75, 3.25, 0.625);
    stop('charging-south', flip ? 5 : 3.75, 8.625, 3.25, 0.625);
  } else {
    for (const left of [true, false]) {
      const high = left === flip;
      const lockers = furnitureAt(left ? 'transit-west' : 'transit-east', 'lockers', random.int(0, 2),
        left ? 'E' : 'W', (x + (left ? 2.75 : 8.65)) * size, (y + (high ? 2 : 7.5)) * size, size);
      canvas.commit({ elements: [lockers] });
      stop(left ? 'transit-in' : 'transit-out', left ? 2.75 : 8.625, high ? 7 : 2, 0.625, 3);
    }
  }
  return canvas.elements;
}

/** A boarding bay and two broken queue lines, filtered later against starts, tools and walks to the exits. */
export function terminalPieces(brief: RegionBrief): readonly RegionElement[] | undefined {
  const court = fittedCourt(brief, 18);
  if (!court) return;
  const { canvas, stop, x, y, size } = court;
  const random = rng(brief.seed, `${brief.id}:terminal`);
  const arrival = brief.type === 'arrival', flip = random.next() < 0.5;
  const luggage = (label: string, u: number, v: number, w: number) => {
    const box = { x: x + u, y: y + v, w, h: 1 };
    const crate = obstacle(label, box, size, 'crate', { material: arrival ? 'storefrontTeal' : 'oxidizedMetal', weathered: true });
    canvas.commit({ elements: [crate] });
  };
  const park = (u: number, v: number) => {
    const { element, space } = searchedVehicle(`${brief.type}-vehicle`, x + u, y + v, size,
      arrival ? 'N' : 'W', arrival ? 'van' : 'pickup', random.int(0, 5));
    const [body, ...access] = space.map(b => rect(b.x * size, b.y * size, b.w * size, b.h * size));
    if (canvas.fits(body!)) canvas.commit({ elements: [element], access });
  };
  if (arrival) {
    park(flip ? 3.5 : 6.5, 1.5);
    luggage('arrival-baggage', flip ? 7.5 : 4, 4.5, 1.5);
    stop('arrival-kerb', 2.5, 7, 0.625, 3.5);
    stop('arrival-queue', 5, 9, 3.5, 0.625);
    stop('arrival-return', 8.5, 12, 0.625, 3);
    luggage('arrival-cases', 3, 13, 1.75);
    luggage('arrival-case', 4, 14, 1);
  } else {
    park(4, flip ? 3 : 12);
    stop('departure-in', 2.5, flip ? 5 : 9.5, 0.625, 3.5);
    stop('departure-out', 8.5, flip ? 9.5 : 5, 0.625, 3.5);
    stop('departure-island', 4.5, flip ? 13 : 4.375, 3, 0.625);
    luggage('departure-kit', 5, flip ? 12 : 5, 1.5);
    luggage('departure-case', 5.5, flip ? 7.5 : 9.5, 1);
  }
  return canvas.elements;
}

interface CourtGround {
  surfaces: SurfaceAppearance[];
  wear: WearMarkAppearance[];
  commercial?: CommercialMarkAppearance[];
}

/** Slide the flood along its side of the court if tall cover swallows the intended pool. */
function courtLight(brief: RegionBrief, standing: readonly RegionElement[], court: Box, light: MoodLamp): MoodLamp[] {
  const { shape } = light;
  let best: MoodLamp | undefined;
  for (const y of new Set([shape.y, court.h * 0.3, court.h * 0.7, court.h * 0.5])) {
    const [fit] = clearLamp(brief, standing, { ...light, shape: { ...shape, x: court.x + shape.x, y: court.y + y } });
    if (!fit) continue;
    if (!best || fit.shape.rx * fit.shape.ry > best.shape.rx * best.shape.ry) best = fit;
    if (best.shape.rx * best.shape.ry >= shape.rx * shape.ry * 0.7) break;
  }
  return best ? [best] : [];
}

/** Author flat ground and lamps in local cells, within one fully owned rectangle. */
export function functionalCourt(brief: RegionBrief, standing: readonly RegionElement[],
  author: (court: Box) => { ground: CourtGround; light: MoodLamp; accent?: MoodLamp }): RegionElement[] {
  if (brief.parameters?.sceneLighting !== 'on') return [];
  const court = largestRectangle(createRegionMask(brief), 6);
  if (!court) return [];
  const size = brief.cellSize;
  const { ground, light, accent } = author({ x: 0, y: 0, w: court.w, h: court.h });
  const local = (bounds: Box): Box => ({ x: bounds.x * size, y: bounds.y * size, w: bounds.w * size, h: bounds.h * size });
  const appearance: CourtGround = {
    surfaces: ground.surfaces.map(mark => ({ ...mark, bounds: local(mark.bounds) })),
    wear: ground.wear.map(mark => ({ ...mark, bounds: local(mark.bounds) })),
  };
  if (ground.commercial) appearance.commercial = ground.commercial.map(mark => ({ ...mark, bounds: local(mark.bounds) }));
  return [{
    label: `${brief.type}-court`, x: court.x * size, y: court.y * size,
    template: { w: court.w * size, h: court.h * size, parts: [], appearance },
  }, ...moodLights(brief, () => {
    const fields = courtLight(brief, standing, court, light);
    if (accent) fields.push(...clearLamp(brief, standing, {
      ...accent, shape: { ...accent.shape, x: court.x + accent.shape.x, y: court.y + accent.shape.y },
    }));
    return fields;
  })];
}
