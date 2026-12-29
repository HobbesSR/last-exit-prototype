import { coverAround, coverNear } from './cover.ts';
import { functionalCourt, stationPieces } from './functional-court.ts';
import { lamp } from '../mood.ts';
import {
  attestPortalConnectivity, createRegionMask, microMetrics, spreadPoints, portalStands, type BuiltRegion,
  type RegionBrief, builtRegion, placeExplicitLoot, standingRoom, type NearCover, draw,
} from '../sdk.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';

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
  const rigPadAppearance = firstCharger && brief.parameters?.sceneLighting !== 'on' ? (piece: { x: number; y: number }): ElementAppearance => {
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
    pieces: stationPieces(brief),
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
    draw(brief.seed, 0, 0, 720) < 0.35
      ? { id: 'battery', table: 'starter', labels: ['battery'], spots: ['alcove', 'cover'] }
      : { id: 'common', table: 'common', labels: ['common'], spots: ['alcove', 'cover'] },
  ], { coreElements, avoid: standingRoom(sites) });

  const court = functionalCourt(brief, elements, ({ w, h }) => ({
    ground: {
      surfaces: [
        { id: `${brief.id}:service-apron`, bounds: { x: 1, y: h * 0.25, w: w - 2, h: h * 0.5 }, material: 'coolConcrete', weathered: true, alpha: 0.42, split: true },
        { id: `${brief.id}:asphalt-inset`, bounds: { x: w * 0.65, y: h * 0.25, w: w * 0.2, h: h * 0.5 }, material: 'nightAsphalt', alpha: 0.6 },
        { id: `${brief.id}:service-stripe`, bounds: { x: w * 0.66, y: h * 0.39, w: w * 0.22, h: 0.08 }, material: 'awningsYellow', alpha: 0.48 },
        { id: `${brief.id}:service-stripe-end`, bounds: { x: w * 0.72, y: h * 0.61, w: w * 0.16, h: 0.08 }, material: 'awningsYellow', alpha: 0.36 },
      ],
      wear: [
        { id: `${brief.id}:service-repair`, kind: 'patch-repair', bounds: { x: 1.5, y: h * 0.55, w: 2.5, h: 1.4 }, color: 'nightAsphalt', seamColor: 'slateShadow' },
        { id: `${brief.id}:old-service-paint`, kind: 'faded-panel', bounds: { x: 1.3, y: h * 0.39, w: 2.1, h: 0.15 }, color: 'awningsYellow' },
        { id: `${brief.id}:cable-crack`, kind: 'pavement-crack', bounds: { x: w * 0.64, y: h * 0.5, w: 1.7, h: 1.6 } },
      ],
    },
    light: { shape: lamp(1, h * 0.5, 'E', w - 2, h * 0.72), tint: 'electricTurquoise', intensity: 0.32, brightness: 1.6 },
  }));
  return attestPortalConnectivity(
    builtRegion(brief, [...elements, ...court], loot, coreElements, cover.guardsSkipped ? { coverGuardsSkipped: cover.guardsSkipped } : {}),
  );
}
