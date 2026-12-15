import { CELL_SCALE } from '../../kernel/scale.ts';
import { latticeSlots } from './lattice.ts';
import type { SitingCanvas } from '../canvas.ts';
import { polygon, rect, transform } from '../../../shared/shape.ts';
import { RUBBLE_DEBRIS } from '../placeables/rubble-debris.ts';
import { expectPlaced } from '../placeables/placeable.ts';
import { unfilledRegion, fraction, portalApproaches } from './scatter.ts';
import { draw, rng } from '../random.ts';
import { createFillMask, createRegionMask } from '../geometry.ts';
import { commitPerimeterWalls, perimeterWalls } from '../perimeter-reach.ts';
import { createProspectiveParcels } from '../prospective-parcels.ts';
import { SCATTER_CORD_BUDGET } from '../cord-witness.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { Box, ObstacleAppearance } from '../../../shared/types.ts';
import type { BuiltRegion, RegionBrief, RegionRandom } from '../types.ts';
import { builtRegion } from '../result.ts';
import { areaLootCount, placeExplicitLoot } from '../loot.ts';

/**
 * Authored minimal appearance descriptors for rubble debris fields (`rubble`, 11.1 §5.5, 54).
 * Uses high-value masonry swatches (`dirtyCream`, `dustyStucco`) so Tier 2 debris blocks
 * maintain `>= 1.50` contrast over dark asphalt, street, and floor surfaces across all palettes.
 */
export const RUBBLE_DEBRIS_INTACT: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
});

export const RUBBLE_DEBRIS_WEATHERED: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dustyStucco',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

export const RUBBLE_DEBRIS_DAMAGED: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'dirtyCream',
  weathered: true,
  focalRim: { side: 'S' as const, color: 'weatheredCoral' },
});

export function selectRubbleDebrisAppearance(roll: number): ObstacleAppearance {
  return roll < 0.4 ? RUBBLE_DEBRIS_INTACT : roll < 0.75 ? RUBBLE_DEBRIS_WEATHERED : RUBBLE_DEBRIS_DAMAGED;
}

const DEFAULT_DENSITY = 0.85;
const DEFAULT_SQUEEZE_SHARE = 0.8;

/**
 * Rubble has no children (54). Two-cell-spaced debris leaves selected 1.5-cell
 * gaps. Portal approaches stay clear. Nothing else is reserved between portals:
 * debris is sited on a draft, then committed only as far as a hunter cord still
 * joins every portal stand, so it bends the way through rather than leaving a
 * fixed route bare (20.10, #759). The cord is proved once for as much debris as
 * stands together (`commitEach`, #787). Plain walls then stand along every hinted
 * run where no debris or approach is (`perimeterWalls`), each wall passed over if the
 * cord refuses it.
 */
export function buildRubble(brief: RegionBrief): BuiltRegion {
  const piles = brief.parameters?.rubblePiles ?? false;
  if (typeof piles !== 'boolean') throw new TypeError('rubblePiles must be true or false.');
  const density = fraction(brief, 'Rubble', 'density', DEFAULT_DENSITY);
  const squeezeShare = fraction(brief, 'Rubble', 'squeezeShare', DEFAULT_SQUEEZE_SHARE);
  const mask = createFillMask(brief);
  const ownedMask = createRegionMask(brief);
  const spanX = ownedMask.bounds.w / brief.cellSize, spanY = ownedMask.bounds.h / brief.cellSize;
  // The catalogue's shape need is proposed; open is the last resort (17 M24).
  if (!mask.cells.length || brief.cells.length < 12 || Math.min(spanX, spanY) < 3) return unfilledRegion(brief);

  // Portal approaches are the fixed anchors; the coordinator keeps a live cord witness to
  // every stand and refuses a commit that would leave none (20.10).
  const approaches = portalApproaches(brief, 'Rubble');
  const parcels = createProspectiveParcels(brief, { fixedAccess: approaches, budget: SCATTER_CORD_BUDGET });
  if (!parcels.ok) throw new Error(`Rubble region ${brief.id} cannot join its portals in its empty shape (${parcels.reason}).`);
  const canvas = parcels.coordinator;
  // Debris is sited on a draft and the cord proved once for as much as stands together (#787).
  const staged = canvas.stage();
  const sited = piles ? sitePiles(brief, staged.canvas, density) : siteDebris(brief, staged.canvas, density, squeezeShare);
  // A piece the cord refuses would leave a portal without a cord: it is passed over, and
  // per-cell draws keep the rest unchanged.
  const kept = staged.flush();
  const debris = sited.filter((_, i) => kept[i]).map(s => s.shape);
  const squeezeDebris = sited.filter((s, i) => kept[i] && s.squeeze).length;

  const walls = commitPerimeterWalls(canvas, perimeterWalls(brief, { label: 'hint-wall', kind: 'ruin-wall', avoid: [...approaches, ...debris], appearance: RUBBLE_DEBRIS_WEATHERED }), { passOver: true });
  const elements = [...canvas.elements];
  const loot = brief.cells.length >= 144 || (brief.cells.length >= 30 && draw(brief.seed, 0, 0, 3) < 0.45)
    ? placeExplicitLoot(brief, elements, [{ id: 'supply', table: 'general', labels: ['weapon', 'consumable'], spots: ['alcove'], minEnclosure: 2, count: areaLootCount(brief.cells.length, 160, 1, 3) },
      { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove'], minEnclosure: 2 }])
    : [];
  const counts: Record<string, number> = piles ? { rubblePiles: debris.length } : { squeezeDebris };
  return builtRegion(brief, elements, loot, [], { ...counts, hintWalls: walls.shapes.length });
}

function siteDebris(brief: RegionBrief, canvas: SitingCanvas, density: number, squeezeShare: number) {
  const sited: { shape: Shape; squeeze: boolean }[] = [];
  // A half-cell square at every other cell leaves exactly 1.5 cells between
  // neighbors. The narrow variant leaves 1.9 cells, above hunter clearance.
  for (const cell of canvas.fill.cells) {
    if ((cell.x & 1) || (cell.y & 1) || draw(brief.seed, cell.x, cell.y, 1) >= density) continue;
    const squeeze = draw(brief.seed, cell.x, cell.y, 2) < squeezeShare;
    const debrisApp = selectRubbleDebrisAppearance(rng(brief.seed, `${brief.id}:rubble:${cell.x}:${cell.y}`).next());
    const built = expectPlaced(RUBBLE_DEBRIS.build({ squeeze, appearance: debrisApp }, brief.cellSize));
    const local = (built.elements[0]!.template.parts[0] as { shape: Shape }).shape;
    if (local.kind !== 'rect') throw new Error('Rubble debris must be a rectangle.');
    // Preserve the centre-first arithmetic of the legacy absolute-shape record.
    const shape = rect((cell.x + .5) * brief.cellSize - local.w / 2,
      (cell.y + .5) * brief.cellSize - local.h / 2, local.w, local.h);
    if (!canvas.fits(shape)) continue;
    const label = `rubble-${cell.x}-${cell.y}`;
    // A legacy world-absolute record: its template box is not its intent, so the debris is.
    if (!canvas.commit({ elements: [{ label, x: 0, y: 0, template: { w: canvas.fill.bounds.w, h: canvas.fill.bounds.h,
      parts: [{ part: 'obstacle', shape, kind: 'ruin-wall', appearance: debrisApp }] } }], areas: [shape], extents: [shape] })) continue;
    sited.push({ shape, squeeze });
  }
  return sited;
}

// Trial the same mass range as cover's crates and two-cell containers. A cluster
// can be tight internally, but its neighbours leave a full doorway between them.
function sitePiles(brief: RegionBrief, canvas: SitingCanvas, density: number) {
  const size = brief.cellSize, band = 3;
  const period = band + CELL_SCALE.doorway;
  const slots = latticeSlots(brief, canvas.fill, period, { x: 801, y: 802 });
  const sited: { shape: Shape; squeeze: boolean }[] = [];
  for (const slot of slots) {
    const random = rng(brief.seed, `${brief.id}:piles:${slot.x}:${slot.y}`);
    if (random.next() >= density) continue;
    const count = random.int(1, 3);
    for (let i = 0; i < count; i++) {
      const long = random.int(7, 15) / 8, short = random.int(5, 7) / 8;
      const [w, h] = random.next() < 0.5 ? [long, short] : [short, long];
      const x = (slot.x + random.int(0, (band - w) * 8) / 8) * size;
      const y = (slot.y + random.int(0, (band - h) * 8) / 8) * size;
      const label = `rubble-pile-${slot.x}-${slot.y}-${i}`;
      const shape = tryPile(canvas, random, label, { x, y, w: w * size, h: h * size }, 0);
      if (shape) sited.push({ shape, squeeze: false });
    }
  }

  // Thin strips can lie entirely between bands. Give sparse fields one
  // compact piece per missing slot, without filling every missed cluster.
  const infill = rng(brief.seed, `${brief.id}:pile-infill`);
  const { fill } = canvas;
  const slotsByArea = Math.ceil(fill.cells.length / (period * period));
  const target = Math.floor(slotsByArea * density + infill.next());
  if (sited.length >= target) return sited;
  for (const { x, y } of infill.shuffle(fill.cells)) {
    // Leave a cell to turn around the pile on every side, including at joins.
    if (!fill.has(x - 1, y) || !fill.has(x + 1, y) || !fill.has(x, y - 1) || !fill.has(x, y + 1)) continue;
    const random = rng(brief.seed, `${brief.id}:pile-infill:${x}:${y}`);
    const short = random.int(5, 7) / 8, long = 7 / 8;
    const [w, h] = random.next() < 0.5 ? [long, short] : [short, long];
    const box = { x: (x + (1 - w) / 2) * size, y: (y + (1 - h) / 2) * size, w: w * size, h: h * size };
    const shape = tryPile(canvas, random, `rubble-pile-infill-${x}-${y}`, box, CELL_SCALE.doorway * size);
    if (shape) sited.push({ shape, squeeze: false });
    if (sited.length >= target) break;
  }
  return sited;
}

function tryPile(canvas: SitingCanvas, random: RegionRandom, label: string, box: Box, clearance: number): Shape | null {
  const { x, y, w, h } = box;
  // Clip two opposite corners deeply and the others lightly. The cuts
  // sum to less than an edge, keeping a single convex sight and collision hull.
  const deep = () => random.int(3, 5) / 8;
  const shallow = () => random.int(1, 2) / 8;
  const [a, b] = random.next() < 0.5 ? [deep, shallow] : [shallow, deep];
  const point = (u: number, v: number) => ({ x: u * w, y: v * h });
  const local = polygon(0, 0, [point(a(), 0), point(1 - b(), 0), point(1, b()), point(1, 1 - a()),
    point(1 - a(), 1), point(b(), 1), point(0, 1 - b()), point(0, a())]);
  const appearance = selectRubbleDebrisAppearance(random.next());
  const shape = transform(local, x, y);
  if (!canvas.spaced(shape, clearance)) return null;
  const template = { w, h, parts: [{ part: 'obstacle' as const, shape: local, kind: 'ruin-wall' as const, appearance }] };
  return canvas.commit({ elements: [{ label, x, y, template }] }) ? shape : null;
}
