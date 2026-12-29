import { coverAround, coverNear } from './cover.ts';
import { functionalCourt, stationPieces } from './functional-court.ts';
import { lamp } from '../mood.ts';
import {
  attestPortalConnectivity, createRegionMask, microMetrics, spreadPoints, portalStands, type BuiltRegion,
  type RegionBrief, builtRegion, placeExplicitLoot, standingRoom, type NearCover,
} from '../sdk.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';

export const TRANSIT_CIVIC_COVER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'oldAdvertBlue',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'storefrontTeal' },
});

export const TRANSIT_WARP_GUARD_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'oxidizedMetal',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'showtimeMagenta' },
});

/** Clear ground around a hunter transit station, measured in cells. */
const STANDING = 2;
const COVER_REACH = 2;

/** A transit region sites the warp promised by its set piece class. */
export function buildTransit(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, { clearance } = microMetrics({ cellSize: size, bodyProfile: 'cell' });
  const standing = brief.parameters?.standing ?? STANDING;
  if (typeof standing !== 'number' || !Number.isFinite(standing) || standing <= 0)
    throw new RangeError(`Region ${brief.id}: transit standing must be a positive number of cells.`);
  const mask = createRegionMask(brief), radius = clearance.hunter, count = brief.coreElements?.warp ?? 0;
  const root = portalStands(brief).find(portal => portal.points.length)?.points[0];

  // Region cells are 4-connected and a hunter fits one cell (map/kernel/scale.ts's guard), so the first portal
  // reaches every placement; no unreachable fallback is needed (#2004).
  const warps = spreadPoints(mask, { count, radius, seed: brief.seed }).points;

  const sites = warps.map(point => ({ ...point, radius: Math.max(standing * size, radius), reach: radius }));
  const firstWarp = warps[0];
  const transitPlatformAppearance = firstWarp && brief.parameters?.sceneLighting !== 'on' ? (piece: { x: number; y: number }): ElementAppearance => {
    const bounds = {
      x: Math.round(firstWarp.x - size * 1.5 - piece.x),
      y: Math.round(firstWarp.y - size * 1.5 - piece.y),
      w: size * 3,
      h: size * 3,
    };
    return {
      surfaces: [{
        id: `${brief.id}:transit-platform`,
        bounds,
        material: 'slatePaving',
        weathered: true,
        segmentSpan: 120,
      }],
      commercial: [{
        id: `${brief.id}:transit-stripes`,
        kind: 'parking-stripes',
        bounds,
        color: 'oldAdvertBlue',
        count: 3,
      }],
      scars: [{
        id: `${brief.id}:transit-warp-scorch`,
        kind: 'scorch-group',
        bounds,
      }],
      lighting: {
        fields: [{
          id: `${brief.id}:transit-warp-wash`,
          bounds,
          tint: 'cobaltBlue',
          intensity: 0.45,
        }],
      },
    };
  } : undefined;
  let cover: NearCover = coverAround(brief, sites, root, {
    pieces: stationPieces(brief),
    pieceAppearance: () => TRANSIT_CIVIC_COVER_APPEARANCE,
    ...(transitPlatformAppearance ? { firstElementAppearance: transitPlatformAppearance } : {}),
  });
  for (const site of sites) cover = coverNear(brief, cover, site, COVER_REACH * size, root, {
    guardAppearance: TRANSIT_WARP_GUARD_APPEARANCE,
    ...(!cover.elements.length && transitPlatformAppearance ? { guardElementAppearance: transitPlatformAppearance } : {}),
  });
  const { elements } = cover;
  const coreElements = warps.map(point => ({ kind: 'warp' as const, ...point }));
  const loot = brief.cells.length >= 36
    ? placeExplicitLoot(brief, elements, [
        // #1826 / 17.8: prefer weapons inside buildings; open transit carries low-tier consumables and loose ammo.
        { id: 'supply', table: 'starter', labels: ['consumable'], spots: ['alcove', 'cover'], count: 1 },
        { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'] },
      ], { coreElements, avoid: standingRoom(sites) })
    : [];

  const court = functionalCourt(brief, elements, ({ w, h }) => ({
    ground: {
      surfaces: [
        { id: `${brief.id}:civic-platform`, bounds: { x: w * 0.25, y: 1, w: w * 0.5, h: h - 2 }, material: 'slatePaving', weathered: true, alpha: 0.64, split: true },
        { id: `${brief.id}:platform-repair`, bounds: { x: w * 0.25, y: h * 0.65, w: w * 0.5, h: 1.5 }, material: 'coolConcrete', alpha: 0.22 },
        { id: `${brief.id}:platform-edge`, bounds: { x: w * 0.32, y: 1.5, w: 0.09, h: h * 0.33 }, material: 'fadedMint', alpha: 0.34 },
        { id: `${brief.id}:platform-return`, bounds: { x: w * 0.68, y: h * 0.6, w: 0.09, h: h * 0.27 }, material: 'fadedMint', alpha: 0.34 },
      ],
      wear: [
        { id: `${brief.id}:platform-paint`, kind: 'faded-panel', bounds: { x: w * 0.25 + 0.3, y: 1.5, w: w * 0.5 - 0.6, h: 0.6 }, color: 'oldAdvertBlue' },
        { id: `${brief.id}:platform-crack`, kind: 'pavement-crack', bounds: { x: w * 0.55, y: h - 3, w: 1.6, h: 1.5 } },
      ],
    },
    light: { shape: lamp(w - 1, h * 0.65, 'W', w - 2, h * 0.5), tint: 'ultraviolet', intensity: 0.42, brightness: 1.7 },
  }));
  return attestPortalConnectivity(
    builtRegion(brief, [...elements, ...court], loot, coreElements, cover.guardsSkipped ? { coverGuardsSkipped: cover.guardsSkipped } : {}),
  );
}
