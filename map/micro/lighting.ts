import type { LightingFieldAppearance, Vec2 } from '../../shared/types.ts';
import type { ColourName } from '../../shared/appearance-names.ts';
import type { BuiltMap, RegionElement } from './types.ts';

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
