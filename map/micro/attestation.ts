import type { RegionBrief } from '../kernel/contract.ts';
import { sameDelegationJSON } from './delegation-json.ts';
import type { BuiltRegion } from './types.ts';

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

export interface BuilderInvocation {
  readonly builder: string;
  readonly briefId: string;
  readonly omitUndefined: boolean;
  currentBrief: RegionBrief;
  attested?: {
    result: BuiltRegion;
    brief: RegionBrief;
    snapshot: string;
  } | undefined;
}

const invocationStack: Array<BuilderInvocation | null> = [];

export function beginBuilderInvocation(
  builder: string,
  brief: RegionBrief,
  options: { omitUndefined?: boolean } = {},
): BuilderInvocation {
  const invocation: BuilderInvocation = {
    builder,
    briefId: brief.id,
    omitUndefined: options.omitUndefined ?? false,
    currentBrief: brief,
  };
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

export function attestInvocation(invocation: BuilderInvocation, result: BuiltRegion): BuiltRegion {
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
  if (!sameDelegationJSON(result.brief, invocation.currentBrief, { omitUndefined: invocation.omitUndefined })) {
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
  };
  return result;
}

/**
 * Explicit portal-connectivity attestation for the active builder invocation and final result.
 * Direct calls to a strategy outside a dispatcher are left unchanged; dispatchers enforce
 * that every invocation starts unattested and attests its final brief and geometry.
 */
export function attestPortalConnectivity(result: BuiltRegion): BuiltRegion {
  const active = invocationStack[invocationStack.length - 1];
  if (!active) return result;
  return attestInvocation(active, result);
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
  const attested = invocation.attested;
  if (!attested) {
    throw new BuilderContractError(
      invocation.builder,
      invocation.briefId,
      'missing portal-connectivity attestation for final result.',
    );
  }
  const compareOptions = { omitUndefined: invocation.omitUndefined };
  if (!sameDelegationJSON(result.brief, invocation.currentBrief, compareOptions)
    || !sameDelegationJSON(attested.brief, invocation.currentBrief, compareOptions)) {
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
  options: { omitUndefined?: boolean } = {},
): T {
  const invocation = beginBuilderInvocation(builder, brief, options);
  let result: T;
  try {
    result = run();
  } finally {
    endBuilderInvocation(invocation);
  }
  verifyBuilderInvocation(invocation, result);
  return result;
}
