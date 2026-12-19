/**
 * Checks (20.3, 19): proofs about a brief, a design or a built region. A name belongs here if it
 * verifies and places nothing. Builders may call them, as most do `attestPortalConnectivity` on
 * their result. Contract tests call the rest.
 */

export { attestPortalConnectivity, BuilderContractError } from '../attestation.ts';
export { validatePortalReach } from '../portals.ts';
export type { PortalReachInput, PortalReachOptions, PortalReachResult, PortalReachFailure } from '../portals.ts';
export { validateFillConstraints } from '../margins.ts';
export { hintErrors } from '../hints.ts';
export { validateBriefPartition } from '../delegation.ts';
export { validateBuildingDesign } from '../building/design.ts';
