import type { Box, BuildingAppearance } from '../../../shared/types.ts';
import {
  createRegionMask, draw, largestRectangle, rectangularBays, type BuiltRegion, type RegionBrief, type RegionElement, unfilledRegion,
} from '../sdk.ts';
import { createTieredBuildingAppearance, type TieredAppearanceOptions } from '../building/appearance.ts';
import { OPEN_PARCEL_MARKS } from '../building/wear-geometry.ts';

export function createOpenParcelAppearance(options: TieredAppearanceOptions = {}): BuildingAppearance {
  return createTieredBuildingAppearance(options, {
    buildingClass: 'storefront',
    marks: OPEN_PARCEL_MARKS,
    thresholds: [0.35, 0.7],
    tierChannel: 'open-parcel-tier',
    weatheredFloorStainChance: 0.7,
  });
}

/**
 * The `open` region type (54): the fill, and every decomposer's last resort (17 M24).
 * It builds no geometry, so every cell and inside segment stays passable (17 M25).
 * Open ground may carry common loose loot. A brief
 * that lists core elements gets none, and the shortfall is the report's to name (51 stage 8).
 */
export function buildOpen(brief: RegionBrief): BuiltRegion {
  if (brief.parameters?.regionYards !== 'on' || brief.cells.length < 60) return unfilledRegion(brief);
  const mask = createRegionMask(brief);
  const main = largestRectangle(mask, 5, 12);
  if (!main) return unfilledRegion(brief);
  return unfilledRegion(brief, rectangularBays(mask, main, 5, 12).map((box, i) => pavement(brief, box, i)));
}

/** Broad walks, including both arms of the approach to a winged hall. */
function pavement({ cellSize: size, id, seed }: RegionBrief, box: Box, i: number): RegionElement {
  const { x, y, w, h } = box, across = w > h;
  const strip = (u: number, v: number, length: number, depth: number): Box => across
    ? { x: u * size, y: v * size, w: length * size, h: depth * size }
    : { x: v * size, y: u * size, w: depth * size, h: length * size };
  const long = Math.max(w, h);
  const label = `open-walk-${i + 1}`;
  const repair = 2 + Math.floor(draw(seed, x, y, 66) * (long - 8));
  return {
    label, x: x * size, y: y * size,
    template: { w: w * size, h: h * size, parts: [], appearance: {
      surfaces: [{ bounds: strip(0, 0, long, Math.min(w, h)), material: 'slatePaving', alpha: 0.52, split: true }],
      wear: i === 0 ? [
        { id: `${id}:${label}-line`, kind: 'faded-panel', bounds: strip(repair - 1.5, 1.9, 2.1, 0.14), color: 'oxidizedMetal' },
        { id: `${id}:${label}-repair`, kind: 'patch-repair', bounds: strip(repair, 1.5, 3.2, 1.55), color: 'slatePaving', seamColor: 'slateShadow' },
        { id: `${id}:${label}-crack`, kind: 'pavement-crack', bounds: strip(long - 4.25, 2.25, 2.25, 2) },
      ] : [
        { id: `${id}:${label}-drain`, kind: 'drain-stain', bounds: strip(repair, 0.4, 2.8, 1.8) },
        { id: `${id}:${label}-weeds`, kind: 'vegetation-patch', bounds: strip(long - 3.5, 3.5, 2.25, 1.2) },
      ],
    } },
  };
}
