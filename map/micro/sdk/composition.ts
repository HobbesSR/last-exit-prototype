/**
 * Composition (20.3, 20.7): handing parts of a region to child builders. A name belongs here if it
 * shapes, offers or runs a child brief: delegation and its execution, inherited margins, spare
 * ground and parcel fits, the hunter yard handoff, and candidate allocation (the production subset
 * of `decomposition/`).
 *
 * Stages, which `executeDelegation` and its callers compose:
 * - `prepareDelegation`, which prepares a builder's patch offers, keeping infeasible cells with
 *   their reasons (`tests/micro-delegation.test.js`).
 * - `patchFootprintKey`, a footprint's full row-major cell encoding, its identity without
 *   collisions (`tests/micro-delegation.test.js`).
 */

export { prepareDelegation, prepareInitialPartition, patchFootprintKey } from '../delegation.ts';
export type { PatchOffer, PreparedPatch, PatchRejection, BriefCrossing, PreparedDelegation,
  PatchPreparationPolicy } from '../delegation.ts';
export { dispatchDelegationPartition, flattenDelegationPartition, executeDelegation,
  flattenDelegationResult } from '../delegation-execute.ts';
export type { ExecutionContext, ExecutionOptions, ExecutionRegistry, ExecutionBuilder } from '../delegation-execute.ts';
export { inheritBriefMargins } from '../margins.ts';
export { spareGround, type SpareParcel } from '../spare-ground.ts';
export { rankParcelFits, type ParcelFit } from '../parcel-fit.ts';
export { hunterBlockFits, floodHunterYard } from '../yard.ts';
export { delegateYardCandidates, yardDiagnostics, yardExtentBoxes, type YardDiagnostics } from '../yard-handoff.ts';
export { ceilLog2, WorkBudget, WorkBudgetExceededError } from '../decomposition/work-budget.ts';
export { createRegionContext, REGION_CELL_SIZE_LIMIT } from '../decomposition/context.ts';
export { allocateCandidates } from '../decomposition/allocation.ts';
export type { CandidatePiece, DecompositionPlan } from '../decomposition/types.ts';
