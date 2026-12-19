/**
 * Construction (20.3): holding and committing a builder's work in progress. A name belongs here
 * if it keeps what a builder has placed so far, or commits to it: canvases and addressed area,
 * sketches, prospective parcels and the live cord (20.10), fronts that grow from a seed, and the
 * finished region and its placeable elements.
 *
 * Stages, which the tools here compose and a builder seldom calls itself:
 * - `createAddressedArea`, the cell record a canvas keeps (`tests/micro-addressed.test.js`).
 * - `parcelArea`, a parcel's convex envelope pieces, and `areaContains`, footprint containment
 *   in them, which prospective parcels route and populate by (`tests/micro-parcel-area.test.js`).
 * - `discoverCordWitness`, the hunter-cord search behind the live cord
 *   (`tests/micro-cord-witness.test.js`).
 */

export { createBuilderCanvas, commitEach, mergeAssemblies } from '../canvas.ts';
export type { BuilderCanvas, CanvasAssembly, SitingCanvas } from '../canvas.ts';
export { createAddressedArea, type AddressedArea } from '../addressed.ts';
export { createSketch, sketchBandClear, sketchBandShapes } from '../sketch.ts';
export type { Sketch, SketchBand, SketchPrimitive } from '../sketch.ts';
export { createProspectiveParcels } from '../prospective-parcels.ts';
export type { ProspectiveParcels, ParcelHandle, ParcelProposal, ParcelOptions, HandoffProposal } from '../prospective-parcels.ts';
export { liveCord, ROUTED_PORTAL_LIMIT } from '../strategies/scatter.ts';
export { parcelArea, parcelCells, areaContains } from '../parcel-area.ts';
export { discoverCordWitness, SCATTER_CORD_BUDGET } from '../cord-witness.ts';
export type { CordWitness, CordEdge, CordCounters, CordBudget, CordWitnessResult } from '../cord-witness.ts';
export { frontStarts, growFront, portalSetback } from '../growth.ts';
export { builtRegion } from '../result.ts';
export { expectPlaced, placedElements, demandShapes, type Placed } from '../placeables/placeable.ts';
