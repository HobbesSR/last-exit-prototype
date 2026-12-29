/**
 * Placement passes (20.3): siting pieces or loot that the builder supplies. A name belongs here if
 * it decides where things go without choosing what they are: the builder passes its piece, table,
 * density or filter, and any exception of its region type stays in its builder. Ambient geometry
 * such as low piles belongs here too; its theme is the obstacle's (#2065).
 */

export { spreadPoints } from '../placement.ts';
export type { SpreadPointOptions, SpreadPointResult } from '../placement.ts';
export { areaLootCount, createLootField, placeExplicitLoot, LOOT_DENSITY } from '../loot.ts';
export type { LootCandidate, LootField, LootFieldOptions, LootPlacementRequest, LootSpotKind } from '../loot.ts';
export { hazardBeside, placeHazardSites } from '../hazards.ts';
export type { HazardAnchor } from '../hazards.ts';
export { commonGroundLoot, OPEN_GROUND_CELLS_PER_SITE, type CommonGroundOptions } from '../common-ground.ts';
export { siteStarterTools, starterToolCount, starterToolRoom } from '../starter-tools.ts';
export type { StarterToolOptions } from '../starter-tools.ts';
export { infillPass, type InfillOrder, type InfillPassOptions } from '../infill-pass.ts';
export { latticeSlots } from '../strategies/lattice.ts';
export { lowPile, pileHull, skinPiles } from '../strategies/pile.ts';
export { keepSitesClear, guardNear, standingRoom } from '../site-clearance.ts';
export type { ClearSite, NearCover, GuardOptions } from '../site-clearance.ts';
export { unfilledRegion, sitePiecesPerCell, perimeterWallsIfAsked, withPerimeterWalls,
  type FallbackPiece } from '../strategies/scatter.ts';
export { perimeterRuns, perimeterWalls, commitPerimeterWalls, reachPerimeter } from '../perimeter-reach.ts';
export type { PerimeterEdges, PerimeterReachOptions, PerimeterWalls } from '../perimeter-reach.ts';
