import type { BuildingAppearance } from '../../../shared/types.ts';
import {
  type BuiltRegion, type RegionBrief, unfilledRegion,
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
  return unfilledRegion(brief);
}
