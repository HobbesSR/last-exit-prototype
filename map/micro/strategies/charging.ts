import { coverAround, coverNear } from './cover.ts';
import {
  attestPortalConnectivity, createRegionMask, microMetrics, spreadPoints, portalStands, type BuiltRegion,
  type RegionBrief, builtRegion, areaLootCount, placeExplicitLoot, standingRoom, type NearCover,
} from '../sdk.ts';
import { createTieredBuildingAppearance, type TieredAppearanceOptions } from '../building/appearance.ts';
import type { BuildingAppearance, ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';
import { CHARGING_RIG_MARKS } from '../building/wear-geometry.ts';

export const CHARGING_GUARD_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'oxidizedMetal',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'electricTurquoise' },
});

export const CHARGING_COVER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'oxidizedMetal',
  weathered: true,
  focalRim: { side: 'S' as const, color: 'sodiumAmber' },
});

export function createChargingRigAppearance(options: TieredAppearanceOptions = {}): BuildingAppearance {
  return createTieredBuildingAppearance(options, {
    buildingClass: 'shed',
    marks: CHARGING_RIG_MARKS,
    thresholds: [0.3, 0.65],
    tierChannel: 'charging-tier',
  });
}

/**
 * Proposed (54): cells around the charger kept clear of cover and loot. The live game
 * charges within 70 units, 1.75 cells at 40 units a cell (14).
 */
const STANDING = 2;
/** Proposed (54): some cover stands within this many cells of the standing room, a doorway's width. */
const COVER_REACH = 2;

/**
 * The `charging` region type (54): the power-cell charging station (F-03). It has no
 * decomposer yet, and takes its region whole.
 *
 * The charger stands as near the region's middle as a contestant fits and can walk to
 * from the first portal. Cover and loot keep off the ground within `standing` cells of it,
 * so contestants can stand round it. Then some cover stands within `COVER_REACH` cells of
 * that ground, if the region has room, so the five-second wait (14) is a choice rather than
 * a death. A region with no room for the charger sites none, and the report names the
 * shortfall (51 stage 8).
 */
export function buildCharging(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, { clearance } = microMetrics({ cellSize: size, bodyProfile: 'cell' });
  const standing = brief.parameters?.standing ?? STANDING;
  if (typeof standing !== 'number' || !Number.isFinite(standing) || standing <= 0)
    throw new RangeError(`Region ${brief.id}: charging standing must be a positive number of cells.`);
  const mask = createRegionMask(brief), radius = clearance.contestant, count = brief.coreElements?.charger ?? 0;
  const root = portalStands(brief).find(portal => portal.points.length)?.points[0];

  // The middle first. Region cells are 4-connected and a contestant fits one cell (map/kernel/scale.ts's guard),
  // so the first portal reaches every placement; no unreachable fallback is needed (#2004).
  const chargers = spreadPoints(mask, { count, radius, seed: brief.seed }).points;

  const sites = chargers.map(point => ({ ...point, radius: Math.max(standing * size, radius), reach: radius }));
  const firstCharger = chargers[0];
  const rigPadAppearance = firstCharger ? (piece: { x: number; y: number }): ElementAppearance => {
    const bounds = {
      x: Math.round(firstCharger.x - size * 1.5 - piece.x),
      y: Math.round(firstCharger.y - size * 1.5 - piece.y),
      w: size * 3,
      h: size * 3,
    };
    return {
      surfaces: [{
        id: `${brief.id}:charging-rig-pad`,
        bounds,
        material: 'coolConcrete',
        weathered: true,
        segmentSpan: 120,
      }],
      commercial: [{
        id: `${brief.id}:charging-rig-stripes`,
        kind: 'parking-stripes',
        bounds,
        color: 'sodiumAmber',
        count: 3,
      }],
      scars: [{
        id: `${brief.id}:charging-rig-scorch`,
        kind: 'scorch-group',
        bounds,
      }],
      lighting: {
        fields: [{
          id: `${brief.id}:charging-rig-wash`,
          bounds,
          tint: 'electricTurquoise',
          intensity: 0.5,
        }],
      },
    };
  } : undefined;
  let cover: NearCover = coverAround(brief, sites, root, {
    pieceAppearance: () => CHARGING_COVER_APPEARANCE,
    ...(rigPadAppearance ? { firstElementAppearance: rigPadAppearance } : {}),
  });
  for (const site of sites) cover = coverNear(brief, cover, site, COVER_REACH * size, root, {
    guardAppearance: CHARGING_GUARD_APPEARANCE,
    ...(!cover.elements.length && rigPadAppearance ? { guardElementAppearance: rigPadAppearance } : {}),
  });
  const { elements } = cover;
  const coreElements = chargers.map(point => ({ kind: 'charger' as const, ...point }));
  const loot = placeExplicitLoot(brief, elements, [
    { id: 'battery', table: 'general', labels: ['battery', 'consumable'], spots: ['alcove', 'cover'], count: areaLootCount(brief.cells.length, 144, 1, 3) },
  ], { coreElements, avoid: standingRoom(sites) });

  return attestPortalConnectivity(
    builtRegion(brief, elements, loot, coreElements, cover.guardsSkipped ? { coverGuardsSkipped: cover.guardsSkipped } : {}),
  );
}
