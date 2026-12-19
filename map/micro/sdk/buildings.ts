/**
 * Buildings (20.3, 56): allocating and realizing whole buildings. A name belongs here if it designs,
 * fits or builds a building's structure. How a building looks belongs to the appearance entry
 * point (`building/appearance.ts`), not here.
 *
 * Stages of `realizeBuilding` and `allocateBuilding`, for a builder that runs one step itself:
 * - `deriveBuildingBoundaries`, an allocation's boundaries with outside included, and
 *   `placeBuildingOpenings`, each requested opening centred on one straight run
 *   (`tests/micro-building-design.test.js`).
 * - `emitWallRun`, one straight boundary guide as walls and openings (`tests/micro-building.test.js`).
 */

export { allocateBuilding } from '../building/allocation.ts';
export type { BuildingAllocationOptions, BuildingAllocationResult, BuildingAllocationSearch,
  BuildingAllocationScores } from '../building/allocation.ts';
export { realizeBuilding } from '../building/realize.ts';
export type { BuildingRealization, BuildingRealizationOptions } from '../building/realize.ts';
export { splitBuilding } from '../building/pieces.ts';
export type { BuildingPiece, BuildingPieceOptions } from '../building/pieces.ts';
export { reachableRoofGroups } from '../building/groups.ts';
export type { BuildingRoofGroups } from '../building/groups.ts';
export { OUTSIDE } from '../building/design.ts';
export type { BuildingSpace, BuildingConnection, BuildingDesign, BuildingAllocation, BuildingSide,
  OpeningKind } from '../building/design.ts';
export type { BuildingObserver, BuildingTrace } from '../building/trace.ts';
export { deriveBuildingBoundaries } from '../building/boundaries.ts';
export type { BuildingBoundary, BuildingSpan, SpanStep } from '../building/boundaries.ts';
export { placeBuildingOpenings } from '../building/openings.ts';
export type { PlacedBuildingOpening, MissedBuildingOpening, BuildingOpeningResult, BuildingOpeningOptions,
  BuildingRunLimits } from '../building/openings.ts';
export { emitWallRun } from '../building/walls.ts';
export type { WallOpening, WallRunOptions } from '../building/walls.ts';
