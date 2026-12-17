import type { RegionBrief } from '../kernel/contract.ts';
import type { BuiltRegion } from './types.ts';

/** How a builder established portal connectivity for its current brief and final geometry. */
export type PortalAttestationBasis = 'construction' | 'builder-check' | 'sdk-witness' | 'trivial' | 'custom';

export interface PortalConnectivityAttestation {
  basis?: PortalAttestationBasis;
  note?: string;
}

/** Raised when a builder returns without a valid, current portal-connectivity attestation. */
export class BuilderContractError extends Error {
  readonly builder: string;
  readonly briefId: string;

  constructor(builder: string, briefId: string, reason: string) {
    super(`Builder contract error (${builder} for brief ${briefId}): ${reason}`);
    this.name = 'BuilderContractError';
    this.builder = builder;
    this.briefId = briefId;
  }
}

/**
 * Zero-allocation structural JSON equality that ignores object key order and explicit
 * `undefined` properties (matching JSON serialization semantics).
 */
function sameJSONValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJSONValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const oa = a as Record<string, unknown>;
  const ob = b as Record<string, unknown>;
  let countA = 0;
  for (const key in oa) {
    if (!Object.hasOwn(oa, key)) continue;
    const va = oa[key];
    if (va === undefined) continue;
    countA++;
    if (!Object.hasOwn(ob, key) || !sameJSONValue(va, ob[key])) return false;
  }
  let countB = 0;
  for (const key in ob) {
    if (Object.hasOwn(ob, key) && ob[key] !== undefined) countB++;
  }
  return countA === countB;
}

export interface BuilderInvocation {
  readonly builder: string;
  readonly briefId: string;
  currentBrief: RegionBrief;
  attested?: {
    result: BuiltRegion;
    brief: RegionBrief;
    snapshot: string;
    basis: PortalAttestationBasis;
    note?: string;
  } | undefined;
}

const invocationStack: Array<BuilderInvocation | null> = [];

export function beginBuilderInvocation(builder: string, brief: RegionBrief): BuilderInvocation {
  const invocation: BuilderInvocation = { builder, briefId: brief.id, currentBrief: brief };
  invocationStack.push(invocation);
  return invocation;
}

export function endBuilderInvocation(invocation: BuilderInvocation): void {
  const index = invocationStack.lastIndexOf(invocation);
  if (index >= 0) invocationStack.splice(index, 1);
}

/** Invalidate any earlier attestation when a split is attempted or accepted. */
export function invalidateBuilderInvocation(invocation: BuilderInvocation, nextBrief: RegionBrief = invocation.currentBrief): void {
  invocation.currentBrief = nextBrief;
  invocation.attested = undefined;
}

export function attestInvocation(
  invocation: BuilderInvocation,
  result: BuiltRegion,
  attestation: PortalConnectivityAttestation = {},
): BuiltRegion {
  if (invocationStack[invocationStack.length - 1] !== invocation) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'attestation must target the active builder invocation.',
    );
  }
  if (!result || result.version !== 'region-2' || !result.brief) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'attested result must be a region-2 BuiltRegion.',
    );
  }
  if (!sameJSONValue(result.brief, invocation.currentBrief)) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'portal-connectivity attestation brief does not match the current retained brief.',
    );
  }
  invocation.attested = {
    result,
    brief: invocation.currentBrief,
    snapshot: JSON.stringify(result),
    basis: attestation.basis ?? 'custom',
    ...(attestation.note ? { note: attestation.note } : {}),
  };
  return result;
}

/**
 * Explicit portal-connectivity attestation for the active builder invocation and final result.
 * Direct calls to a strategy outside a dispatcher are left unchanged; dispatchers enforce
 * that every invocation starts unattested and attests its final brief and geometry.
 */
export function attestPortalConnectivity(
  result: BuiltRegion,
  attestation: PortalConnectivityAttestation = {},
): BuiltRegion {
  const active = invocationStack[invocationStack.length - 1];
  if (!active) return result;
  return attestInvocation(active, result, attestation);
}

/** Suspend active builder attestation during speculative preparation (`receiving`). */
export function withSpeculativePreparation<T>(run: () => T): T {
  invocationStack.push(null);
  try {
    return run();
  } finally {
    invocationStack.pop();
  }
}

export function verifyBuilderInvocation(invocation: BuilderInvocation, result: BuiltRegion): void {
  if (!result || result.version !== 'region-2' || !result.brief) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'builder must return a region-2 BuiltRegion.',
    );
  }
  if (!sameJSONValue(result.brief, invocation.currentBrief)) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'portal-connectivity attestation is stale for the current retained brief.',
    );
  }
  const attested = invocation.attested;
  if (!attested) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'missing portal-connectivity attestation for final result.',
    );
  }
  if (!sameJSONValue(attested.brief, invocation.currentBrief)) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'portal-connectivity attestation is stale for the current retained brief.',
    );
  }
  if (attested.result !== result || JSON.stringify(result) !== attested.snapshot) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'portal-connectivity attestation does not match the final result.',
    );
  }
}

export function withBuilderInvocation<T extends BuiltRegion>(
  builder: string,
  brief: RegionBrief,
  run: () => T,
): T {
  const invocation = beginBuilderInvocation(builder, brief);
  let result: T;
  try {
    result = run();
  } finally {
    endBuilderInvocation(invocation);
  }
  verifyBuilderInvocation(invocation, result);
  return result;
}
