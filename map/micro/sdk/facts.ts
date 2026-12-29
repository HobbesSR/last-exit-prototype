/**
 * Region facts (20.3): what a brief and its geometry say. A name belongs here if it reads a brief,
 * a mask or shapes and places nothing: masks, shapes and routes, metrics, portal stands and
 * approaches, hints, notable points, bays and seeded draws.
 *
 * Stage: `canonicalCells` is the sorted, de-duplicated cell list that candidate allocation and
 * building allocation key on (`tests/micro-analysis.test.js` uses it directly).
 */

export { createRegionMask, createFillMask, createAccessMask, boxesOverlap, capsule, elementShapes, createRegionRouteSearch,
  findRegionRoute, findRegionRoutes, shapesOverlap, shapesShareArea, travelClear, validShape } from '../geometry.ts';
export { microMetrics, standingClearance } from '../metrics.ts';
export { regionNotablePoints, type RegionNotablePoint } from '../notable-points.ts';
export { largestRectangle, connectedBays, rectangularBays, vacantGround } from '../bays.ts';
export { hunterClearance, portalApproaches, portalEntranceBlocks, portalStands } from '../portals.ts';
export type { PortalJoin, PortalStands } from '../portals.ts';
export { boundaryBoxFilter, boxesAgainstHints, clipHints, hintedCells, hintsOfStrength, hintStrength, ownedOf, stretchesOf,
  portalMargin } from '../hints.ts';
export type { CellBox, HintedRegion } from '../hints.ts';
export { canonicalCells, cellKey, connectedComponents } from '../decomposition/analysis.ts';
export { fraction } from '../strategies/scatter.ts';
export { draw, rng } from '../random.ts';
export type { Side } from '../port-terms.ts';
export type { Cell, Hint, HintStrength, RegionMask, RegionRandom, BuiltRegion, RegionElement, LootSite, Portal,
  RegionBrief } from '../types.ts';
