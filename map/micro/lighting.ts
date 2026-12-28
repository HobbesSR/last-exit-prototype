import type { LightingFieldAppearance, Vec2 } from '../../shared/types.ts';
import type { ColourName } from '../../shared/appearance-names.ts';
import type { BuiltMap, RegionElement } from './types.ts';
import { rng } from './random.ts';

/** Versioned presentation recipe; no simulation stream, IDs or geometry are read or changed. */
export const REGIONAL_LIGHTING_VERSION = 'district-light-1';
const TINTS = ['cobaltBlue', 'showtimeMagenta', 'sodiumAmber', 'signalCyan'] as const;
const THEMES: Readonly<Record<string, number>> = {
  park: 3, junkyard: 3, refuse: 3, plant: 3, laydown: 3, rubble: 2, ruins: 2, checkpoint: 2, departure: 2,
  shipyard: 2, charging: 1, landmark: 1, compound: 0, hut: 0, depot: 0, transit: 0, arrival: 0,
};

/**
 * Broad districts, rather than one draw per tile: at most six rectangular washes cover the
 * occupied map. Regional cell counts choose each district's land-use treatment. A separate
 * named seed channel breaks ties and varies intensity, independent of traversal/camera order.
 * Bounds are world coordinates after `origin`, including maps with negative contract cells.
 */
export function regionalLightingFields(map: BuiltMap<RegionElement>, origin: Vec2): LightingFieldAppearance[] {
  const regions = [...map.regions].sort((a, b) => a.brief.id < b.brief.id ? -1 : a.brief.id > b.brief.id ? 1 : 0);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { brief } of regions) for (const c of brief.cells) {
    minX = Math.min(minX, c.x); minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x + 1); maxY = Math.max(maxY, c.y + 1);
  }
  if (!Number.isFinite(minX)) return [];
  const width = maxX - minX, height = maxY - minY;
  const cols = Math.min(width, width >= height ? 3 : 2), rows = Math.min(height, width >= height ? 2 : 3);
  const votes = Array.from({ length: cols * rows }, () => [0, 0, 0, 0]);
  const focal = new Set<number>();
  for (const { brief } of regions) for (const c of brief.cells) {
    const col = Math.min(cols - 1, Math.floor((c.x - minX) / width * cols));
    const row = Math.min(rows - 1, Math.floor((c.y - minY) / height * rows));
    const district = row * cols + col;
    votes[district]![THEMES[brief.type] ?? 0]!++;
    if (brief.type === 'landmark' || Object.values(brief.coreElements ?? {}).some(count => count > 0)) focal.add(district);
  }
  const identity = JSON.stringify(regions.map(({ brief }) => [brief.id, brief.seed]));
  const fields: LightingFieldAppearance[] = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const index = row * cols + col, counts = votes[index]!, largest = Math.max(...counts);
    if (!largest) continue;
    const random = rng(0, `${REGIONAL_LIGHTING_VERSION}:${identity}:${col}:${row}`);
    const ties = counts.flatMap((count, i) => count === largest ? [i] : []);
    const tint = TINTS[ties[random.int(0, ties.length - 1)]!]!;
    const size = map.cellSize;
    const bounds = { x: origin.x + (minX + col * width / cols) * size,
      y: origin.y + (minY + row * height / rows) * size, w: width / cols * size, h: height / rows * size };
    fields.push({ id: `${REGIONAL_LIGHTING_VERSION}:${col}:${row}`, bounds, tint,
      intensity: 0.24 + random.next() * 0.06, falloff: Math.min(bounds.w, bounds.h) * 0.25,
      ...(focal.has(index) ? { focalEdge: { color: 'sodiumAmber', x: bounds.x, y: bounds.y,
        w: bounds.w, h: Math.min(size * 0.2, bounds.h), alpha: 0.24 } } : {}) });
  }
  return fields;
}

/**
 * The light each region type gives its whole region unless the region draws its own (29.4.2, `--region-light=types`).
 * A test palette: types that often touch get different hues, so walking between them shows the light change.
 */
export const REGION_TYPE_LIGHTS: Readonly<Record<string, { tint: ColourName; intensity: number }>> = {
  open: { tint: 'deepStageBlue', intensity: 0.35 }, cover: { tint: 'electricTurquoise', intensity: 0.32 },
  rubble: { tint: 'sodiumAmber', intensity: 0.4 }, junkyard: { tint: 'showtimeMagenta', intensity: 0.32 },
  shipyard: { tint: 'cobaltBlue', intensity: 0.45 }, depot: { tint: 'hotOrange', intensity: 0.4 },
  plant: { tint: 'toxicLime', intensity: 0.35 }, compound: { tint: 'crimsonRose', intensity: 0.38 },
  block: { tint: 'ultraviolet', intensity: 0.45 }, hall: { tint: 'signalCyan', intensity: 0.4 },
  hut: { tint: 'prizeGold', intensity: 0.4 }, ruins: { tint: 'ultraviolet', intensity: 0.4 },
  park: { tint: 'extractionMint', intensity: 0.35 }, refuse: { tint: 'toxicLime', intensity: 0.4 },
  laydown: { tint: 'hotOrange', intensity: 0.35 }, checkpoint: { tint: 'crimsonRose', intensity: 0.35 },
  landmark: { tint: 'ultraviolet', intensity: 0.4 }, arrival: { tint: 'cobaltBlue', intensity: 0.35 },
  departure: { tint: 'hotPink', intensity: 0.35 }, charging: { tint: 'electricTurquoise', intensity: 0.4 },
  transit: { tint: 'cobaltBlue', intensity: 0.4 },
};
/** How far a region's light reaches past its edge, in cells. Two neighbours cross-fade over twice this. */
const REGION_LIGHT_FALLOFF_CELLS = 1.5;

/** One light per region of a listed type, covering exactly its cells. Its boxes share an id up to the `#`. */
export function regionTypeLightFields(map: BuiltMap<RegionElement>, origin: Vec2): LightingFieldAppearance[] {
  const size = map.cellSize, fields: LightingFieldAppearance[] = [];
  for (const { brief } of map.regions) {
    const light = REGION_TYPE_LIGHTS[brief.type];
    if (!light) continue;
    // Runs along each row, extended down while the next row has the same run.
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    for (const c of [...brief.cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const last = boxes.at(-1);
      if (last && last.y === c.y && last.x + last.w === c.x) last.w++;
      else boxes.push({ x: c.x, y: c.y, w: 1, h: 1 });
    }
    const merged: typeof boxes = [];
    for (const run of boxes) {
      const above = merged.find(b => b.x === run.x && b.w === run.w && b.y + b.h === run.y);
      if (above) above.h++; else merged.push(run);
    }
    for (const [i, b] of merged.entries()) fields.push({ id: `region-type-light:${brief.id}#${i}`, ...light, falloff: REGION_LIGHT_FALLOFF_CELLS * size,
      bounds: { x: origin.x + b.x * size, y: origin.y + b.y * size, w: b.w * size, h: b.h * size } });
  }
  return fields;
}
