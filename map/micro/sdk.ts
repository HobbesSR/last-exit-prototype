/**
 * The builder-generation SDK (20.3, 20.9): the reusable utilities builders use during micro
 * generation. A name belongs here only if a builder could use it while building a region, as
 * mechanics rather than content. No catalogue (strategies and their appearance presets stay in
 * `strategies/`), no live game state, no runtime ID allocator, and no explorer or lab tooling
 * (`decomposition/` exports only what production allocation uses; labs import the rest there).
 */

// Masks, shapes and routes.
export { frontStarts, growFront, portalSetback } from './growth.ts';
export { spareGround, type SpareParcel } from './spare-ground.ts';
export { rankParcelFits, type ParcelFit } from './parcel-fit.ts';
export { largestRectangle, connectedBays } from './bays.ts';
export { createRegionMask, createFillMask, createAccessMask, boxesOverlap, capsule, elementShapes, createRegionRouteSearch, findRegionRoute, findRegionRoutes, shapesOverlap, shapesShareArea, travelClear, validShape } from './geometry.ts';
export { regionNotablePoints } from './notable-points.ts';
export type { RegionNotablePoint } from './notable-points.ts';
export { microMetrics, standingClearance } from './metrics.ts';
export type { Cell, Hint, HintStrength, RegionMask, RegionRandom, BuiltRegion, RegionElement, LootSite, Portal, RegionBrief } from './types.ts';

// Placement.
export { spreadPoints } from './placement.ts';
export type { SpreadPointOptions, SpreadPointResult } from './placement.ts';
export { areaLootCount, createLootField, placeExplicitLoot, LOOT_DENSITY } from './loot.ts';
export type { LootCandidate, LootField, LootFieldOptions, LootPlacementRequest, LootSpotKind } from './loot.ts';
export { siteStarterTools, starterToolCount, starterToolRoom } from './starter-tools.ts';
export type { StarterToolOptions } from './starter-tools.ts';

// Portals.
export { hunterClearance, portalApproaches, portalEntranceBlocks, portalStands, validatePortalReach } from './portals.ts';
export type { PortalReachInput, PortalReachOptions, PortalReachResult, PortalReachFailure, PortalJoin, PortalStands } from './portals.ts';
export { attestPortalConnectivity, BuilderContractError } from './attestation.ts';

// Hints and perimeter walls.
export { boundaryBoxFilter, boxesAgainstHints, clipHints, hintedCells, hintErrors, hintsOfStrength, hintStrength, ownedOf, stretchesOf, portalMargin } from './hints.ts';
export type { CellBox, HintedRegion } from './hints.ts';
export { perimeterRuns, perimeterWalls, commitPerimeterWalls, reachPerimeter } from './perimeter-reach.ts';
export type { PerimeterEdges, PerimeterReachOptions, PerimeterWalls } from './perimeter-reach.ts';

// Margins.
export { inheritBriefMargins, validateFillConstraints } from './margins.ts';

// Canvas and addressed intent.
export { createAddressedArea } from './addressed.ts';
export type { AddressedArea } from './addressed.ts';
export { createBuilderCanvas, commitEach, mergeAssemblies } from './canvas.ts';
export type { BuilderCanvas, CanvasAssembly, SitingCanvas } from './canvas.ts';
export { createSketch, sketchBandClear, sketchBandShapes } from './sketch.ts';
export type { Sketch, SketchBand, SketchPrimitive } from './sketch.ts';

// Cords and prospective parcels.
export { createProspectiveParcels } from './prospective-parcels.ts';
export type { ProspectiveParcels, ParcelHandle, ParcelProposal, ParcelOptions, HandoffProposal } from './prospective-parcels.ts';
export { parcelArea, parcelCells, areaContains } from './parcel-area.ts';
export { discoverCordWitness, SCATTER_CORD_BUDGET } from './cord-witness.ts';
export type { CordWitness, CordEdge, CordCounters, CordBudget, CordWitnessResult } from './cord-witness.ts';

// Delegation.
export { prepareDelegation, prepareInitialPartition, patchFootprintKey, validateBriefPartition } from './delegation.ts';
export type { PatchOffer, PreparedPatch, PatchRejection, BriefCrossing, PreparedDelegation, PatchPreparationPolicy } from './delegation.ts';

// Candidate allocation (the production subset of `decomposition/`).
export { canonicalCells, cellKey, connectedComponents } from './decomposition/analysis.ts';
export { ceilLog2, WorkBudget, WorkBudgetExceededError } from './decomposition/work-budget.ts';
export { createRegionContext, REGION_CELL_SIZE_LIMIT } from './decomposition/context.ts';
export { allocateCandidates } from './decomposition/allocation.ts';
export type { CandidatePiece, DecompositionPlan } from './decomposition/types.ts';

// Siting, infill and region assembly.
export { draw, rng } from './random.ts';
export { builtRegion } from './result.ts';
export { commonGroundLoot } from './common-ground.ts';
export { expectPlaced, placedElements, demandShapes, type Placed } from './placeables/placeable.ts';
export { fraction, liveCord, unfilledRegion, perimeterWallsIfAsked, withPerimeterWalls,
  sitePiecesPerCell, ROUTED_PORTAL_LIMIT } from './strategies/scatter.ts';
export { areaBarrelCount, infillCrates, placeExplosiveBarrels } from './strategies/infill.ts';
export { latticeSlots } from './strategies/lattice.ts';
export { lowPile, pileHull } from './strategies/pile.ts';
export { hunterBlockFits, floodHunterYard } from './yard.ts';
export { delegateYardCandidates, yardDiagnostics, yardExtentBoxes, type YardDiagnostics } from './yard-handoff.ts';
export type { Side } from './port-terms.ts';
export { dispatchDelegationPartition, flattenDelegationPartition, executeDelegation, flattenDelegationResult } from './delegation-execute.ts';
export type { ExecutionContext, ExecutionOptions, ExecutionRegistry, ExecutionBuilder } from './delegation-execute.ts';

// Buildings.
export { createTieredBuildingAppearance, type TieredAppearanceOptions } from './building/decay.ts';
export { classAppearance, classStyles, stylesOn, type BuildingClass } from './building/styles.ts';
export { emitWallRun } from './building/walls.ts';
export type { WallOpening, WallRunOptions } from './building/walls.ts';
export { OUTSIDE, validateBuildingDesign } from './building/design.ts';
export type { BuildingSpace, BuildingConnection, BuildingDesign, BuildingAllocation, BuildingSide, OpeningKind } from './building/design.ts';
export { deriveBuildingBoundaries } from './building/boundaries.ts';
export type { BuildingBoundary, BuildingSpan, SpanStep } from './building/boundaries.ts';
export { placeBuildingOpenings } from './building/openings.ts';
export type { PlacedBuildingOpening, MissedBuildingOpening, BuildingOpeningResult, BuildingOpeningOptions, BuildingRunLimits } from './building/openings.ts';
export { realizeBuilding } from './building/realize.ts';
export type { BuildingRealization, BuildingRealizationOptions } from './building/realize.ts';
export { splitBuilding } from './building/pieces.ts';
export type { BuildingPiece, BuildingPieceOptions } from './building/pieces.ts';
export { reachableRoofGroups } from './building/groups.ts';
export type { BuildingRoofGroups } from './building/groups.ts';
export type { BuildingObserver, BuildingTrace } from './building/trace.ts';
export { allocateBuilding } from './building/allocation.ts';
export type { BuildingAllocationOptions, BuildingAllocationResult, BuildingAllocationSearch, BuildingAllocationScores } from './building/allocation.ts';
