import { moodLights, pool, type MoodLight } from '../mood.ts';
import { CELL_SCALE } from '../../kernel/scale.ts';
import {
  attestPortalConnectivity, hazardBeside, placeHazardSites,
  latticeSlots, boxesAgainstHints, ownedOf, stretchesOf, type SitingCanvas, lowPile, pileHull, skinPiles,
  unfilledRegion, fraction, portalApproaches, draw, rng, createFillMask, createRegionMask,
  commitPerimeterWalls, perimeterWalls, createProspectiveParcels, SCATTER_CORD_BUDGET,
  type BuiltRegion, type RegionBrief, type RegionRandom, builtRegion, 
  commonGroundLoot, 
} from '../sdk.ts';
import { bounds, rect, transform } from '../../../shared/shape.ts';
import type { Shape } from '../../../shared/shape.ts';
import type { Box, ObstacleAppearance } from '../../../shared/types.ts';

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

/**
 * Rubble has no children (54). Clusters and local infill leave two-cell aisles. Portal approaches stay clear. Nothing else is reserved between portals:
 * debris is sited on a draft, then committed only as far as a hunter cord still
 * joins every portal stand, so it bends the way through rather than leaving a
 * fixed route bare (20.10, #759). The cord is proved once for as much debris as
 * stands together (`commitEach`, #787). Plain walls then stand along every hinted
 * run where no debris or approach is (`perimeterWalls`), each wall passed over if the
 * cord refuses it.
 */
export function buildRubble(brief: RegionBrief): BuiltRegion {
  const density = fraction(brief, 'Rubble', 'density', DEFAULT_DENSITY);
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
  const sited = sitePiles(brief, staged.canvas, density);
  // A piece the cord refuses would leave a portal without a cord: it is passed over, and
  // per-cell draws keep the rest unchanged.
  const kept = staged.flush();
  const debris = sited.filter((_, i) => kept[i]);

  const walls = commitPerimeterWalls(canvas, perimeterWalls(brief, { label: 'hint-wall', kind: 'ruin-wall', avoid: [...approaches, ...debris], appearance: RUBBLE_DEBRIS_WEATHERED }), { passOver: true });
  const elements = [...canvas.elements];
  const loot = commonGroundLoot(brief, elements, { cellsPerSite: 180, requireApproach: true });
  const result = builtRegion(brief, [...skinPiles(elements, 'mixed'), ...moodLights(brief, () => embers(brief, debris))], loot, [], { rubblePiles: debris.length, hintWalls: walls.shapes.length });
  return attestPortalConnectivity(placeHazardSites(result, () => ({
    witness: canvas.witness,
    // A mine's trigger must stay on the region's own ground, which a narrow field seldom has room for; a spider's need not.
    anchors: elements.slice(0, debris.length).flatMap(e => (['mine', 'spider'] as const).map(kind => hazardBeside(e, brief.cellSize, kind))),
  })));
}

/** Something still burns in some larger rubble fields: one glow on its heaviest pile. The rest are the dark between lit places. */
function embers(brief: RegionBrief, debris: readonly Shape[]): MoodLight[] {
  if (brief.cells.length < 60 || !debris.length || rng(brief.seed, `${brief.id}:embers`).next() > 0.35) return [];
  const area = (s: Shape) => { const { w, h } = bounds(s); return w * h; }, { x, y, w, h } = bounds(debris.reduce((a, b) => area(b) > area(a) ? b : a)), size = brief.cellSize;
  return [{ shape: pool((x + w / 2) / size, (y + h / 2) / size, 1), tint: 'hotOrange', intensity: 0.45, brightness: 1.9, edge: 3 }];
}

// Use the same mass range as cover's crates and two-cell containers. A cluster
// can be tight internally, but its neighbours leave a full doorway between them.
function sitePiles(brief: RegionBrief, canvas: SitingCanvas, density: number) {
  const size = brief.cellSize, band = 3;
  const period = band + CELL_SCALE.doorway;
  const slots = latticeSlots(brief, canvas.fill, period, { x: 801, y: 802 });
  const sited: Shape[] = [];
  const owned = ownedOf(brief);
  const edges = (brief.hints ?? []).flatMap(hint => stretchesOf(hint, owned));
  const candidates = new Map<string, ReturnType<typeof boxesAgainstHints>>();
  for (const slot of slots) {
    const random = rng(brief.seed, `${brief.id}:piles:${slot.x}:${slot.y}`);
    if (random.next() >= density) continue;
    const count = random.int(3, 5);
    for (let i = 0; i < count; i++) {
      const long = random.int(7, 15) / 8, short = random.int(5, 7) / 8;
      const [w, h] = random.next() < 0.5 ? [long, short] : [short, long];
      let x = (slot.x + random.int(0, (band - w) * 8) / 8) * size;
      let y = (slot.y + random.int(0, (band - h) * 8) / 8) * size;
      if (i === 0 && edges.length) {
        const key = Math.ceil(w) + 'x' + Math.ceil(h);
        if (!candidates.has(key)) candidates.set(key, boxesAgainstHints(brief, Math.ceil(w), Math.ceil(h)));
        const box = candidates.get(key)!.find(box =>
          box.x >= slot.x && box.y >= slot.y && box.x + box.w <= slot.x + band && box.y + box.h <= slot.y + band);
        if (box) {
          const edge = edges.find(({ cell }) =>
            cell.x >= box.x && cell.x < box.x + box.w && cell.y >= box.y && cell.y < box.y + box.h);
          x = (box.x + (edge?.inward.x === -1 ? box.w - w : 0)) * size;
          y = (box.y + (edge?.inward.y === -1 ? box.h - h : 0)) * size;
        }
      }
      const label = `rubble-pile-${slot.x}-${slot.y}-${i}`;
      const shape = tryPile(canvas, random, label, { x, y, w: w * size, h: h * size },
        draw(brief.seed, slot.x, slot.y, 810 + i) < .65);
      if (shape) sited.push(shape);
    }
  }

  // Work locally so a full cluster cannot spend a distant arm's allowance.
  // Leave room to turn beside notches and stagger pieces across the lane.
  if (!density) return sited;
  const infill = rng(brief.seed, `${brief.id}:pile-infill`);
  const { fill } = canvas;
  for (const { x, y } of infill.shuffle(fill.cells)) {
    if (!fill.has(x - 1, y) || !fill.has(x + 1, y) || !fill.has(x, y - 1) || !fill.has(x, y + 1)) continue;
    const random = rng(brief.seed, `${brief.id}:pile-infill:${x}:${y}`);
    if (random.next() >= density) continue;
    const short = random.int(5, 7) / 8, long = random.int(7, 8) / 8;
    const [w, h] = random.next() < 0.5 ? [long, short] : [short, long];
    const box = { x: (x + random.next() * (1 - w)) * size, y: (y + random.next() * (1 - h)) * size,
      w: w * size, h: h * size };
    const shape = tryPile(canvas, random, `rubble-pile-infill-${x}-${y}`, box, true, CELL_SCALE.doorway * size);
    if (shape) sited.push(shape);
  }
  return sited;
}

function tryPile(canvas: SitingCanvas, random: RegionRandom, label: string, box: Box, low: boolean, clearance = 0): Shape | null {
  const { x, y, w, h } = box;
  // Infill has its own per-cell stream. Reject its full box before cutting corners.
  if (clearance && !canvas.spaced(rect(x, y, w, h), clearance)) return null;
  const local = pileHull(random, w, h);
  const shape = transform(local, x, y);
  // Consume the swatch even for low or rejected cluster pieces so later attempts keep their seed sequence.
  const appearance = selectRubbleDebrisAppearance(random.next());
  if (!clearance && !canvas.spaced(shape)) return null;
  const element = low ? lowPile(label, box, local) : {
    label, x, y, template: { w, h, parts: [{ part: 'obstacle' as const, shape: local, kind: 'ruin-wall' as const, appearance }] },
  };
  return canvas.commit({ elements: [element] }) ? shape : null;
}
