import { circle } from '../../../shared/shape.ts';
import { coverAround } from './cover.ts';
import { functionalCourt, terminalPieces } from './functional-court.ts';
import { lamp } from '../mood.ts';
import {
  attestPortalConnectivity, createAccessMask, createRegionMask, microMetrics, spreadPoints, portalStands,
  standingClearance, type BuiltRegion, type RegionBrief, builtRegion, placeExplicitLoot,
} from '../sdk.ts';
import type { ElementAppearance, ObstacleAppearance } from '../../../shared/types.ts';

export const DEPARTURE_CIVIC_COVER_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'coolConcrete',
  weathered: true,
  focalRim: { side: 'N' as const, color: 'sodiumAmber' },
});

export const DEPARTURE_HUNTER_RIG_APPEARANCE: ObstacleAppearance = Object.freeze<ObstacleAppearance>({
  material: 'oxidizedMetal',
  weathered: true,
  focalRim: { side: 'S' as const, color: 'showtimeMagenta' },
});

/** Proposed (54): hunters start at least one tile, 6 cells, from every exit. */
const SET_BACK = 6;

function cellsParameter(brief: RegionBrief, name: string): number | undefined {
  const value = brief.parameters?.[name];
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0))
    throw new RangeError(`Region ${brief.id}: departure ${name} must be a positive number of cells.`);
  return value;
}

/**
 * The `departure` region type (54): where contestants extract and hunters start. It has no
 * decomposer yet, and takes its region whole.
 *
 * Exits are spread first, farthest-first, so they sit as far apart as the region allows;
 * `exitSpacing` (cells) is only a floor. They may share one corridor (17 M13). Then every
 * hunter's spawn is spread over what lies at least `setBack` cells from every exit, so the
 * hunt begins as a pursuit. Each site is reachable from the first portal. A region that can't
 * hold them all sites fewer, and the report names the shortfall (51 stage 8). Cover and loot
 * fill around them as in `arrival`.
 */
export function buildDeparture(brief: RegionBrief): BuiltRegion {
  const size = brief.cellSize, { clearance } = microMetrics({ cellSize: size, bodyProfile: 'cell' });
  const exitSpacing = cellsParameter(brief, 'exitSpacing') ?? 0, setBack = (cellsParameter(brief, 'setBack') ?? SET_BACK) * size;
  const mask = createRegionMask(brief);
  const accessMask = createAccessMask(brief);
  const root = portalStands(brief).find(portal => portal.points.length)?.points[0];
  const anchor = root ? { anchor: root } : {};
  // Starts hold the ground the live map checks (map/live.ts): a hunter spawn the hunter's, an exit either role's, since
  // either may stand on it. They are still reached with the planning bodies (#2004).
  const standing = standingClearance(size, brief.bodies);
  const exitRadius = Math.max(standing.contestant, standing.hunter);

  const exits = spreadPoints(mask, { count: brief.coreElements?.exit ?? 0, radius: exitRadius, reach: clearance.contestant, seed: brief.seed, accessMask,
    minimumSpacing: Math.max(exitRadius * 2, exitSpacing * size), ...anchor }).points;
  // A hunter's disc touching this ring's disc has its centre exactly `setBack` from the exit.
  // The ring never shrinks below the exit's own disc, so no hunter stands on an exit.
  const ring = Math.max(setBack - standing.hunter, exitRadius);
  const hunters = spreadPoints(mask, { count: brief.coreElements?.['hunter-spawn'] ?? 0, radius: standing.hunter, reach: clearance.hunter, seed: brief.seed, accessMask,
    reservations: exits.map(exit => circle(exit.x, exit.y, ring)), ...anchor }).points;

  const coreElements = [
    ...exits.map(point => ({ kind: 'exit' as const, ...point })),
    ...hunters.map(point => ({ kind: 'hunter-spawn' as const, ...point })),
  ];
  const firstExit = exits[0];
  const firstHunter = hunters[0];
  const firstElementAppearance = (firstExit || firstHunter) && brief.parameters?.sceneLighting !== 'on' ? (piece: { x: number; y: number }): ElementAppearance => {
    const exitBounds = firstExit ? {
      x: Math.round(firstExit.x - size * 1.5 - piece.x),
      y: Math.round(firstExit.y - size * 1.5 - piece.y),
      w: size * 3,
      h: size * 3,
    } : undefined;
    const hunterBounds = firstHunter ? {
      x: Math.round(firstHunter.x - size - piece.x),
      y: Math.round(firstHunter.y - size - piece.y),
      w: size * 2,
      h: size * 2,
    } : undefined;
    return {
      ...(exitBounds ? {
        surfaces: [{
          id: `${brief.id}:departure-threshold`,
          bounds: exitBounds,
          material: 'coolConcrete',
          weathered: true,
          segmentSpan: 120,
        }],
        commercial: [{
          id: `${brief.id}:departure-stripes`,
          kind: 'parking-stripes',
          bounds: exitBounds,
          color: 'sodiumAmber',
          count: 3,
        }],
      } : {}),
      ...(hunterBounds ? {
        scars: [{
          id: `${brief.id}:hunter-launch-scorch`,
          kind: 'scorch-group',
          bounds: hunterBounds,
        }],
        lighting: {
          fields: [{
            id: `${brief.id}:hunter-launch-wash`,
            bounds: hunterBounds,
            tint: 'showtimeMagenta',
            intensity: 0.45,
          }],
        },
      } : {}),
    };
  } : undefined;
  const { elements } = coverAround(brief, [
    ...exits.map(point => ({ ...point, radius: exitRadius, reach: clearance.contestant })),
    ...hunters.map(point => ({ ...point, radius: standing.hunter, reach: clearance.hunter })),
  ], root, {
    pieces: terminalPieces(brief),
    pieceAppearance: (_piece, index) => index % 2 === 0 ? DEPARTURE_CIVIC_COVER_APPEARANCE : DEPARTURE_HUNTER_RIG_APPEARANCE,
    ...(firstElementAppearance ? { firstElementAppearance } : {}),
  });
  const loot = placeExplicitLoot(brief, elements, [
    { id: 'supply', table: 'starter', labels: ['consumable'], spots: ['alcove', 'cover'] },
    { id: 'loose-ammo', table: 'starter', labels: ['ammo'], spots: ['alcove', 'cover'] },
  ], { coreElements });

  const court = functionalCourt(brief, elements, ({ w, h }) => ({
    ground: {
      surfaces: [
        { id: `${brief.id}:exit-concourse`, bounds: { x: w * 0.6, y: 1, w: w * 0.4 - 0.5, h: h - 2 }, material: 'coolConcrete', weathered: true, alpha: 0.34, split: true },
        { id: `${brief.id}:launch-apron`, bounds: { x: 0.5, y: h * 0.55, w: w * 0.6 - 0.5, h: h * 0.4 }, material: 'slatePaving', alpha: 0.4 },
        { id: `${brief.id}:apron-edge`, bounds: { x: 1.5, y: h * 0.55, w: w * 0.18, h: 0.09 }, material: 'dirtyCream', alpha: 0.2 },
        { id: `${brief.id}:apron-remnant`, bounds: { x: 1.5 + w * 0.26, y: h * 0.55, w: w * 0.08, h: 0.09 }, material: 'dirtyCream', alpha: 0.16 },
      ],
      wear: [
        { id: `${brief.id}:concourse-drain`, kind: 'drain-stain', bounds: { x: w - 1.8, y: h * 0.4, w: 1.1, h: 2.2 } },
        { id: `${brief.id}:launch-repair`, kind: 'patch-repair', bounds: { x: 1.5, y: h * 0.7, w: 2.5, h: 1.4 }, color: 'nightAsphalt', seamColor: 'slateShadow' },
        { id: `${brief.id}:concourse-crack`, kind: 'pavement-crack', bounds: { x: w * 0.58, y: h * 0.23, w: 1.7, h: 2.3 } },
      ],
    },
    light: { shape: lamp(w - 1, h * 0.7, 'W', w - 2, Math.min(8, h * 0.5)), tint: 'sodiumAmber', intensity: 0.4, brightness: 1.7 },
    accent: { shape: lamp(0.75, h * 0.33, -0.28, w * 0.56, 5), tint: 'cobaltBlue', intensity: 0.56, brightness: 1.65 },
  }));
  return attestPortalConnectivity(builtRegion(brief, [...elements, ...court], loot, coreElements));
}
